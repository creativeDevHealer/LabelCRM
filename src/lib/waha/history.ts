/**
 * Backfill the conversations that already exist on a newly-connected phone.
 *
 * WAHA only pushes messages that arrive AFTER pairing — it never replays
 * history to the webhook. So without this, connecting a number that has years
 * of conversations showed an empty inbox until someone happened to message in.
 *
 * Design notes:
 *
 *   · IDEMPOTENT. Every message upserts on (workspace_user_id, external_id) —
 *     the same key the webhook uses — so re-running imports nothing twice, and
 *     a message that arrives on the webhook mid-import is not duplicated.
 *
 *   · NOT a webhook replay. History must not bump unread counts (a two-year-old
 *     conversation is not 400 unread messages) and must not raise the
 *     `whatsapp_message_sent` analytics event (those measure the workspace
 *     USING the product, not messages that predate the connection). This is
 *     why it writes its own rows instead of calling `storeWhatsAppMessage`.
 *
 *   · BOUNDED. See the two limits below. An unbounded walk over a busy phone
 *     would pull tens of thousands of messages through the WAHA server on the
 *     click of a connect button.
 *
 * Server-only.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import {
  fetchWahaChatMessages,
  isLidChatId,
  listWahaChats,
  normaliseWahaMessage,
  resolveLidPhone,
} from "@/lib/waha/client";
import {
  fillMissingMedia,
  phoneFromChatId,
  pushNameFrom,
} from "@/lib/waha/messages";
import { repairChatIdentities } from "@/lib/waha/chat-identity";
import {
  isMissingMediaColumnError,
  messagePreviewText,
} from "@/lib/whatsapp/media";

/**
 * How much to bring over.
 *
 * Chosen to make a newly-connected inbox immediately useful without turning
 * connect into a multi-minute job: the most recent 100 conversations, and
 * enough of each thread to give context when you open it. Ongoing traffic
 * arrives via the webhook, so this only ever has to cover the gap before
 * pairing.
 */
const MAX_CHATS = 100;
const MESSAGES_PER_CHAT = 50;

export type HistoryImportResult = {
  chats: number;
  messages: number;
  /** True when the WAHA engine does not expose a chats endpoint at all. */
  unsupported: boolean;
  error?: string;
};

function toIso(timestamp?: number): string {
  if (!timestamp) return new Date().toISOString();
  const ms = timestamp > 1e12 ? timestamp : timestamp * 1000;
  return new Date(ms).toISOString();
}

export async function importWhatsAppHistory(opts: {
  session: string;
  workspaceUserId: string;
  teamId: string | null;
  maxChats?: number;
  messagesPerChat?: number;
}): Promise<HistoryImportResult> {
  const admin = tryCreateAdminClient();
  if (!admin) {
    return { chats: 0, messages: 0, unsupported: false, error: "unavailable" };
  }

  const maxChats = opts.maxChats ?? MAX_CHATS;
  const perChat = opts.messagesPerChat ?? MESSAGES_PER_CHAT;

  // Conversations already in the inbox from before LID addressing was handled
  // still show a blank or fake number. Repair them here so the button the user
  // already has ("ייבוא היסטוריה") fixes the inbox they are looking at, rather
  // than only helping conversations that happen to receive a new message.
  // Best-effort: a repair failure must not stop the import.
  try {
    const repaired = await repairChatIdentities({
      session: opts.session,
      workspaceUserId: opts.workspaceUserId,
    });
    if (repaired.numbersResolved || repaired.bogusCleared) {
      console.info("[waha-history] identities repaired", repaired);
    }
  } catch (err) {
    console.error("[waha-history] identity repair failed", err);
  }

  let chats: Awaited<ReturnType<typeof listWahaChats>>;
  try {
    chats = await listWahaChats(opts.session, maxChats);
  } catch (err) {
    console.error("[waha-history] chat list failed", err);
    return {
      chats: 0,
      messages: 0,
      unsupported: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  // An engine without the chats endpoint returns nothing rather than failing;
  // report it so the UI can say "history isn't available" instead of "0 found".
  if (chats.length === 0) {
    return { chats: 0, messages: 0, unsupported: true };
  }

  let importedChats = 0;
  let importedMessages = 0;

  for (const chat of chats) {
    // QA 31/08 §14 — groups are imported now rather than skipped. Marked as
    // groups and left without a phone number, for the same reason as the
    // webhook path: a group id parses into a plausible number belonging to
    // whoever created it, and §19 would then match the whole thread onto that
    // person's CRM contact.
    const isGroup = chat.chatId.endsWith("@g.us");

    let raw: Record<string, unknown>[];
    try {
      raw = await fetchWahaChatMessages(opts.session, chat.chatId, perChat);
    } catch (err) {
      // One unreadable conversation must not abort the whole import.
      console.error("[waha-history] messages failed", chat.chatId, err);
      continue;
    }

    // Spec 8 §13.2 — the type is now derived from the engine data (see
    // lib/whatsapp/media), so a voice note arrives as "ptt" rather than as a
    // bodiless "chat". The old filter (`body !== null || type !== "chat"`)
    // dropped those outright, or kept them as empty text when GOWS sent "".
    // An empty text message is protocol noise and is still skipped.
    const messages = raw
      .map(normaliseWahaMessage)
      .filter((m) => m.id && (m.body || m.type !== "chat"));
    if (messages.length === 0) continue;

    // Same LID problem as the live webhook path: a `@lid` conversation carries
    // no number in its id, so it has to be resolved or the imported chat lands
    // with a blank phone and no title.
    const phone = isGroup
      ? null
      : (phoneFromChatId(chat.chatId) ??
        (isLidChatId(chat.chatId)
          ? await resolveLidPhone(opts.session, chat.chatId)
          : null));

    // WAHA's chat list often has no name for a LID conversation, but the
    // messages it just returned carry the sender's push name.
    //
    // Read from `raw`, NOT from `messages`: `normaliseWahaMessage` keeps only
    // the fields the inbox renders and drops `_data`, so looking for the name
    // on the normalised shape would silently always find nothing.
    // The chat listing carries a group's SUBJECT, which is the only place it
    // is available — a group message payload only names the individual sender.
    // So for a group the listing name is the whole answer and the push-name
    // fallback is skipped; using it would title the group after a member.
    const name = isGroup
      ? chat.name?.trim() || null
      : chat.name?.trim() ||
        raw
          .filter((m) => (m as { fromMe?: boolean }).fromMe !== true)
          .map((m) =>
            pushNameFrom(m as { notifyName?: unknown; _data?: unknown }),
          )
          .find(Boolean) ||
        null;
    const newest = messages.reduce<number | undefined>(
      (max, m) =>
        m.timestamp && (!max || m.timestamp > max) ? m.timestamp : max,
      undefined,
    );

    const { data: chatRow, error: chatErr } = await admin
      .from("whatsapp_chats")
      .upsert(
        {
          workspace_user_id: opts.workspaceUserId,
          team_id: opts.teamId,
          chat_id: chat.chatId,
          is_group: isGroup,
          ...(phone ? { phone } : {}),
          ...(name ? { display_name: name } : {}),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "workspace_user_id,chat_id" },
      )
      .select("id")
      .single<{ id: string }>();
    if (chatErr || !chatRow) {
      console.error("[waha-history] chat upsert failed", chatErr?.message);
      continue;
    }
    importedChats++;

    const rows = messages.map((m) => ({
      workspace_user_id: opts.workspaceUserId,
      team_id: opts.teamId,
      chat_row_id: chatRow.id,
      external_id: m.id,
      chat_id: chat.chatId,
      direction: m.fromMe ? "out" : "in",
      body: m.body || null,
      message_type: m.type,
      // Spec 8 §13.2 — WAHA's file address when there is one. With
      // `downloadMedia=false` there usually is not; the media proxy asks WAHA
      // for the file the first time someone opens the message, then keeps a
      // copy of its own.
      media_url: m.mediaUrl,
      // Group threads need per-line attribution; a 1:1 thread does not, and
      // storing the counterparty's name on every row would be noise.
      sender_name: isGroup && !m.fromMe ? m.senderName : null,
      sent_at: toIso(m.timestamp),
      raw: m as unknown as Record<string, unknown>,
    }));
    const rowsWithMedia = rows.map((r, i) => ({
      ...r,
      media_mimetype: messages[i].mediaMimetype,
      media_filename: messages[i].mediaFilename,
    }));

    // One statement per chat, ignoring anything already present. The webhook
    // may have stored some of these already; those rows win and are untouched.
    const upsertOpts = {
      onConflict: "workspace_user_id,external_id",
      ignoreDuplicates: true,
    };
    let result = await admin
      .from("whatsapp_messages")
      .upsert(rowsWithMedia, upsertOpts)
      .select("id");
    if (result.error && isMissingMediaColumnError(result.error)) {
      // §13.2 migration not applied yet — import without the new columns.
      result = await admin
        .from("whatsapp_messages")
        .upsert(rows, upsertOpts)
        .select("id");
    }
    const { data: inserted, error: msgErr } = result;
    if (msgErr) {
      console.error("[waha-history] message upsert failed", msgErr.message);
      continue;
    }
    importedMessages += inserted?.length ?? 0;

    // "Untouched" with one exception — Spec 8 §13.2. A voice note an earlier
    // build stored as text gets its real type and media fields filled in, so
    // re-syncing repairs an inbox imported before the fix. Only when some
    // rows already existed: a first import has nothing to repair.
    if ((inserted?.length ?? 0) < rows.length) {
      await fillMissingMedia(
        admin,
        opts.workspaceUserId,
        messages.map((m) => ({
          externalId: m.id,
          messageType: m.type,
          mediaUrl: m.mediaUrl,
          mimetype: m.mediaMimetype,
          filename: m.mediaFilename,
        })),
      );
    }

    // Advance the conversation preview only if history is genuinely newer than
    // whatever the webhook already recorded — importing an old thread must not
    // drag a live conversation backwards in the list.
    const newestIso = toIso(newest);
    const last = messages.find((m) => m.timestamp === newest);
    await admin
      .from("whatsapp_chats")
      .update({
        last_message_at: newestIso,
        last_message_text: last ? messagePreviewText(last.type, last.body) : null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", chatRow.id)
      .or(`last_message_at.is.null,last_message_at.lt.${newestIso}`);
  }

  return {
    chats: importedChats,
    messages: importedMessages,
    unsupported: false,
  };
}
