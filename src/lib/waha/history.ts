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
  listWahaChats,
  normaliseWahaMessage,
} from "@/lib/waha/client";
import { phoneFromChatId } from "@/lib/waha/messages";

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
    // Groups are out of scope for the same reason as the webhook path: the CRM
    // maps a conversation to one counterparty.
    if (chat.chatId.endsWith("@g.us")) continue;

    let raw: Record<string, unknown>[];
    try {
      raw = await fetchWahaChatMessages(opts.session, chat.chatId, perChat);
    } catch (err) {
      // One unreadable conversation must not abort the whole import.
      console.error("[waha-history] messages failed", chat.chatId, err);
      continue;
    }

    const messages = raw
      .map(normaliseWahaMessage)
      .filter((m) => m.id && (m.body !== null || m.type !== "chat"));
    if (messages.length === 0) continue;

    const phone = phoneFromChatId(chat.chatId);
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
          ...(phone ? { phone } : {}),
          ...(chat.name ? { display_name: chat.name } : {}),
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
      body: m.body,
      message_type: m.type,
      sent_at: toIso(m.timestamp),
      raw: m as unknown as Record<string, unknown>,
    }));

    // One statement per chat, ignoring anything already present. The webhook
    // may have stored some of these already; those rows win and are untouched.
    const { data: inserted, error: msgErr } = await admin
      .from("whatsapp_messages")
      .upsert(rows, {
        onConflict: "workspace_user_id,external_id",
        ignoreDuplicates: true,
      })
      .select("id");
    if (msgErr) {
      console.error("[waha-history] message upsert failed", msgErr.message);
      continue;
    }
    importedMessages += inserted?.length ?? 0;

    // Advance the conversation preview only if history is genuinely newer than
    // whatever the webhook already recorded — importing an old thread must not
    // drag a live conversation backwards in the list.
    const newestIso = toIso(newest);
    const last = messages.find((m) => m.timestamp === newest);
    await admin
      .from("whatsapp_chats")
      .update({
        last_message_at: newestIso,
        last_message_text: last?.body ?? null,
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
