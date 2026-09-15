/**
 * Persistence for WhatsApp messages arriving on the WAHA webhook.
 *
 * Service-role only — the webhook carries no session cookie, and the RLS
 * policies on these tables grant SELECT to the app but no INSERT to anyone.
 *
 * Idempotency matters here: WAHA retries a failed webhook up to 5 times, so
 * every write is keyed on the WhatsApp message id and upserted rather than
 * inserted. A redelivery must not duplicate a conversation line.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { trackEvent } from "@/lib/analytics/events";
import {
  isLidChatId,
  pushNameFrom,
  resolveLidPhone,
  sessionNameFor,
} from "@/lib/waha/client";
import {
  deriveMessageType,
  isMediaType,
  isMissingMediaColumnError,
  mediaFilenameFrom,
  mediaMimetypeFrom,
  mediaPatch,
  messagePreviewText,
  type IncomingMediaFields,
  type StoredMediaFields,
} from "@/lib/whatsapp/media";
import { runAfterResponse, saveMediaToStorage } from "@/lib/waha/media-store";

type Admin = NonNullable<ReturnType<typeof tryCreateAdminClient>>;

/** The `message` / `message.any` event payload fields we actually use. */
export type WahaMessagePayload = {
  id?: string;
  from?: string;
  to?: string;
  body?: string;
  fromMe?: boolean;
  /** `message.any` only: "app" (sent from the phone) or "api" (sent by us). */
  source?: string;
  timestamp?: number;
  type?: string;
  hasMedia?: boolean;
  media?: {
    url?: string | null;
    mimetype?: string | null;
    filename?: string | null;
    error?: unknown;
  } | null;
  notifyName?: string;
  _data?: Record<string, unknown>;
};

/**
 * The phone number behind a chat id, when there is one.
 *
 * WhatsApp addresses a conversation two different ways:
 *
 *   972501234567@c.us   — a real phone number
 *   69570450690085@lid  — a "linked id", an opaque per-account identifier
 *                         introduced for privacy. It is NOT a phone number.
 *
 * This used to return the digits from ANY suffix, so a LID was stored and
 * displayed as the contact's phone — hence conversations showing
 * "69570450690085" as the number. Worse, the send path rebuilt that as
 * `69570450690085@c.us`, which WhatsApp rejects with
 * "no LID found for …@s.whatsapp.net" — the 500 on reply.
 *
 * A LID now yields null: we have no phone for that contact, and saying so is
 * better than inventing one.
 */
export function phoneFromChatId(chatId: string): string | null {
  const [num, domain = ""] = chatId.split("@");
  if (domain !== "c.us" && domain !== "s.whatsapp.net") return null;
  return /^\d{6,}$/.test(num) ? num : null;
}

/**
 * Re-exported from the WAHA client, where it now lives.
 *
 * It moved because `normaliseWahaMessage` needs it too, and this module
 * already imports from the client — pulling it the other way would have made
 * the two files import each other. Kept exported here so the history importer
 * and the webhook, which both read it from this module, are unaffected.
 */
export { pushNameFrom };

function toIso(timestamp?: number): string {
  // WAHA sends seconds; guard against a provider that switches to millis.
  if (!timestamp) return new Date().toISOString();
  const ms = timestamp > 1e12 ? timestamp : timestamp * 1000;
  return new Date(ms).toISOString();
}

/**
 * Store one inbound/outbound message and keep its chat row current.
 * Returns false when the write was skipped (no admin client, unusable payload).
 */
export async function storeWhatsAppMessage(
  workspaceUserId: string,
  payload: WahaMessagePayload,
): Promise<boolean> {
  const admin = tryCreateAdminClient();
  if (!admin) return false;

  const externalId = payload.id?.trim();
  const outgoing = payload.fromMe === true;
  // For an inbound message the counterparty is `from`; for one we sent it's `to`.
  const chatId = (outgoing ? payload.to : payload.from)?.trim();
  if (!externalId || !chatId) return false;

  // QA 31/08 §14 — group chats used to be dropped here ("the CRM maps
  // conversations to contacts, and a group has no single counterparty"). They
  // are stored now and marked as groups, so the inbox can offer the
  // All | Private | Groups filter the client asked for. The "no single
  // counterparty" observation is still true, which is why a group row carries
  // no phone and is never matched to a CRM contact.
  const isGroup = chatId.endsWith("@g.us");

  // Spec 8 §13.2 — `message.any` also reports what WE send. A reply from the
  // inbox already has its row (recordOutboundMessage); a broadcast does not,
  // and storing it would open a conversation for every recipient of a
  // campaign. So an API-sent message only lands in a conversation that already
  // exists. What the user sends from the phone itself ("app") always does —
  // including the voice notes that used to never reach the inbox at all.
  if (outgoing && payload.source === "api") {
    const { data: known } = await admin
      .from("whatsapp_chats")
      .select("id")
      .eq("workspace_user_id", workspaceUserId)
      .eq("chat_id", chatId)
      .maybeSingle<{ id: string }>();
    if (!known) return false;
  }

  const sentAt = toIso(payload.timestamp);
  // A media message's caption is its body. GOWS sends "" for "no caption";
  // null says so honestly, and is what the preview and the bubble test for.
  const body = payload.body ? payload.body : null;

  // Spec 8 §13.2 — GOWS sends a voice note with no top-level `type`, so
  // `payload.type ?? "chat"` stored every one as an empty text message. See
  // lib/whatsapp/media for where the real type is read from.
  const messageType = deriveMessageType(payload);
  const hasMedia = isMediaType(messageType);
  // Null when WAHA was told not to download this mimetype, or the download
  // failed (`media.error`). The type still says "attachment", and the proxy
  // asks WAHA for a fresh download when someone opens it.
  const mediaUrl =
    typeof payload.media?.url === "string" && payload.media.url
      ? payload.media.url
      : null;
  const mediaMimetype = hasMedia
    ? mediaMimetypeFrom(payload, messageType)
    : null;
  const mediaFilename = hasMedia ? mediaFilenameFrom(payload) : null;

  // `@c.us` carries the number in the id itself; `@lid` does not, and has to be
  // resolved against the engine's mapping or the conversation shows up with no
  // number at all. One lookup per new chat, cached thereafter.
  //
  // Skipped entirely for a group: "972501234567-1699999999@g.us" would parse
  // into a plausible-looking number that belongs to whoever created the group,
  // and §19 would then match a whole group thread onto that person's contact.
  const phone = isGroup
    ? null
    : (phoneFromChatId(chatId) ??
      (isLidChatId(chatId)
        ? await resolveLidPhone(sessionNameFor(workspaceUserId), chatId)
        : null));

  // The counterparty's name. `notifyName` is the documented field, but GOWS
  // only populates it on some events — the same name is always present deeper
  // in the raw payload as `Info.PushName`, so fall back to that rather than
  // leaving the row nameless. Never taken from our OWN outgoing messages,
  // where the push name is the account holder's, not the contact's.
  const pushName = outgoing ? null : pushNameFrom(payload);

  // In a group the push name is the INDIVIDUAL who spoke, not the
  // conversation. Using it as the chat's display name would rename the group
  // to whoever posted last. It goes on the message instead, so the thread can
  // attribute each line; the group's own subject comes from history import,
  // which reads it from the chat listing.
  const chatDisplayName = isGroup ? null : pushName;
  const senderName = isGroup ? pushName : null;

  // Identity only. The conversation preview is written separately below,
  // because this upsert runs before the message-level dedupe and would
  // otherwise let a redelivered or late-arriving OLD message overwrite the
  // thread's last-message text with stale content.
  const { data: chat, error: chatErr } = await admin
    .from("whatsapp_chats")
    .upsert(
      {
        workspace_user_id: workspaceUserId,
        chat_id: chatId,
        is_group: isGroup,
        ...(phone ? { phone } : {}),
        ...(chatDisplayName ? { display_name: chatDisplayName } : {}),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "workspace_user_id,chat_id" },
    )
    .select("id")
    .single<{ id: string }>();

  if (chatErr || !chat) {
    console.error("[waha] chat upsert failed", chatErr?.message);
    return false;
  }

  // Advance the preview only when this message is genuinely newer. Expressed
  // as a filter on the UPDATE rather than a read-then-write so two concurrent
  // deliveries can't race and land the older one last.
  const { error: previewErr } = await admin
    .from("whatsapp_chats")
    .update({
      last_message_at: sentAt,
      // Spec 8 §13.2 — a voice note has no body, so this used to be blank.
      last_message_text: messagePreviewText(messageType, body),
      updated_at: new Date().toISOString(),
    })
    .eq("id", chat.id)
    .or(`last_message_at.is.null,last_message_at.lt.${sentAt}`);
  if (previewErr) {
    console.error("[waha] chat preview update failed", previewErr.message);
  }

  // Our own send may already have a row for this message under a different
  // key. Re-key it first, so the upsert below lands on it instead of
  // duplicating the line.
  if (outgoing) {
    await adoptOutboundEcho(admin, {
      workspaceUserId,
      chatRowId: chat.id,
      externalId,
      body,
      messageType,
      sentAt,
    });
  }

  // ignoreDuplicates so a redelivery is a no-op that returns no rows — that
  // empty result is exactly how we tell "new message" from "WAHA retried".
  const row = {
    workspace_user_id: workspaceUserId,
    chat_row_id: chat.id,
    external_id: externalId,
    chat_id: chatId,
    direction: outgoing ? "out" : "in",
    body,
    message_type: messageType,
    media_url: mediaUrl,
    sender_name: senderName,
    sent_at: sentAt,
    raw: payload as unknown as Record<string, unknown>,
  };
  const upsertOpts = {
    onConflict: "workspace_user_id,external_id",
    ignoreDuplicates: true,
  };
  let result = await admin
    .from("whatsapp_messages")
    .upsert(
      { ...row, media_mimetype: mediaMimetype, media_filename: mediaFilename },
      upsertOpts,
    )
    .select("id");
  if (result.error && isMissingMediaColumnError(result.error)) {
    // The §13.2 migration is not on this database yet. Losing the message
    // over two optional columns would be the worst possible trade.
    result = await admin
      .from("whatsapp_messages")
      .upsert(row, upsertOpts)
      .select("id");
  }
  const { data: inserted, error: msgErr } = result;

  if (msgErr) {
    console.error("[waha] message upsert failed", msgErr.message);
    return false;
  }

  const isNew = (inserted?.length ?? 0) > 0;

  // Spec 8 §13.2 — an existing row may be this same message written with less
  // information: our own send (no WAHA file; "audio" for what went out as a
  // push-to-talk note), or a voice note an earlier build stored as "chat".
  // Fill in what it lacks; never overwrite what it has.
  if (!isNew && (hasMedia || mediaUrl)) {
    await fillMissingMedia(admin, workspaceUserId, [
      {
        externalId,
        messageType,
        mediaUrl,
        mimetype: mediaMimetype,
        filename: mediaFilename,
      },
    ]);
  }

  // Unread counts inbound traffic only, and only genuinely new rows — a
  // redelivered message must not inflate the badge. Incremented in SQL so
  // concurrent deliveries can't lose a count to a read-modify-write race.
  if (isNew && !outgoing) {
    const { error } = await admin.rpc("bump_whatsapp_unread", {
      p_chat_id: chat.id,
    });
    if (error) console.error("[waha] unread bump failed", error.message);
  }

  return true;
}

export type IncomingMedia = IncomingMediaFields & { externalId: string };

type StoredMediaRow = StoredMediaFields & { id: string; external_id: string };

/**
 * Fill media fields onto rows that already exist — Spec 8 §13.2.
 *
 * Shared by the webhook (one message) and the history import (a chat's worth
 * at a time), which is how an inbox imported before the fix repairs itself:
 * the next sync re-types the voice notes it finds stored as text. Fill-only;
 * see `mediaPatch`. Returns how many rows changed.
 */
export async function fillMissingMedia(
  admin: Admin,
  workspaceUserId: string,
  items: IncomingMedia[],
): Promise<number> {
  const relevant = items.filter(
    (i) => i.externalId && (isMediaType(i.messageType) || i.mediaUrl),
  );
  if (relevant.length === 0) return 0;
  const ids = relevant.map((i) => i.externalId);

  const full = await admin
    .from("whatsapp_messages")
    .select("id, external_id, message_type, media_url, media_mimetype, media_filename")
    .eq("workspace_user_id", workspaceUserId)
    .in("external_id", ids);
  let rows = full.data as unknown as StoredMediaRow[] | null;
  if (full.error) {
    if (!isMissingMediaColumnError(full.error)) {
      console.error("[waha] media fill lookup failed", full.error.message);
      return 0;
    }
    const legacy = await admin
      .from("whatsapp_messages")
      .select("id, external_id, message_type, media_url")
      .eq("workspace_user_id", workspaceUserId)
      .in("external_id", ids);
    rows = legacy.data as unknown as StoredMediaRow[] | null;
  }

  const byId = new Map(relevant.map((i) => [i.externalId, i]));
  let filled = 0;
  for (const existing of rows ?? []) {
    const incoming = byId.get(existing.external_id);
    if (!incoming) continue;
    const patch = mediaPatch(existing, incoming);
    if (Object.keys(patch).length === 0) continue;
    const { error } = await admin
      .from("whatsapp_messages")
      .update(patch)
      .eq("id", existing.id);
    if (error) console.error("[waha] media fill failed", error.message);
    else filled++;
  }
  return filled;
}

/* -------------------- Our own sends meeting their echo -------------------- */

/** How far apart our row and WAHA's echo of it can plausibly be. */
const ECHO_WINDOW_MS = 10 * 60 * 1000;

type OutboundRow = {
  id: string;
  external_id: string;
  body: string | null;
  message_type: string;
};

/** The unique tail of a WhatsApp id: "true_972…@c.us_3EB0C7…" → "3EB0C7…". */
function messageIdTail(id: string): string {
  return id.split("_").pop() ?? "";
}

/**
 * Which of our recent outbound rows is this echo of?
 *
 * Two cases, both from `recordOutboundMessage`:
 *
 *   · WAHA returned an id in a different shape than the webhook carries (a
 *     bare "3EB0…" against "true_<chat>_3EB0…"). The tail is the message id
 *     proper, and unique.
 *   · WAHA returned no id at all, so the row was keyed `local-…`. Matched by
 *     content, oldest first, so two identical texts sent in quick succession
 *     pair up in order.
 *
 * Null when the exact id is already stored (nothing to adopt) or nothing fits.
 */
export function pickEchoCandidate(
  rows: OutboundRow[],
  incoming: { externalId: string; body: string | null; messageType: string },
): OutboundRow | null {
  if (rows.some((r) => r.external_id === incoming.externalId)) return null;

  const tail = messageIdTail(incoming.externalId);
  if (tail.length >= 8) {
    const same = rows.find(
      (r) =>
        !r.external_id.startsWith("local-") &&
        messageIdTail(r.external_id) === tail,
    );
    if (same) return same;
  }

  const text = incoming.body?.trim() ?? "";
  const media = isMediaType(incoming.messageType);
  return (
    rows.find((r) => {
      if (!r.external_id.startsWith("local-")) return false;
      const rowText = r.body?.trim() ?? "";
      if (media) {
        return isMediaType(r.message_type) && (!text || rowText === text);
      }
      return !isMediaType(r.message_type) && rowText === text;
    }) ?? null
  );
}

async function adoptOutboundEcho(
  admin: Admin,
  o: {
    workspaceUserId: string;
    chatRowId: string;
    externalId: string;
    body: string | null;
    messageType: string;
    sentAt: string;
  },
): Promise<void> {
  const since = new Date(Date.parse(o.sentAt) - ECHO_WINDOW_MS).toISOString();
  const { data, error } = await admin
    .from("whatsapp_messages")
    .select("id, external_id, body, message_type")
    .eq("workspace_user_id", o.workspaceUserId)
    .eq("chat_row_id", o.chatRowId)
    .eq("direction", "out")
    .gte("sent_at", since)
    .order("sent_at", { ascending: true })
    .limit(20);
  if (error || !data?.length) return;

  const pick = pickEchoCandidate(data as OutboundRow[], o);
  if (!pick) return;
  const { error: upErr } = await admin
    .from("whatsapp_messages")
    .update({ external_id: o.externalId })
    .eq("id", pick.id);
  if (upErr) {
    // A concurrent delivery already stored the real id. The upsert that
    // follows dedupes onto that row; the placeholder stays, which is the
    // pre-§13.2 behaviour and no worse.
    console.warn("[waha] echo adoption failed", upErr.message);
  }
}

/**
 * Record a message we just sent from the CRM, so the thread updates without
 * waiting for WAHA's echo webhook.
 *
 * Keyed on the WhatsApp message id WAHA returned, which is the same key the
 * echo `message.any` event carries — so the two converge on one row instead of
 * duplicating. When WAHA returned no id we fall back to a local key, and the
 * webhook re-keys that row when the echo arrives (see `pickEchoCandidate`).
 */
export async function recordOutboundMessage(
  workspaceUserId: string,
  opts: {
    chatRowId: string;
    chatId: string;
    /** The text, or an attachment's caption. Null for an attachment without
     *  one — never the filename (Spec 8 §13.2). */
    body: string | null;
    externalId: string;
    /** QA 31/08 §17 — 'image' | 'document' | 'audio' | … for an attachment.
     *  Defaults to a plain text message. */
    messageType?: string;
    /** What the conversation list should show as the preview. An attachment
     *  has no text of its own, so the caller supplies "📷 תמונה" rather than
     *  letting the preview go blank and the thread look empty. */
    preview?: string;
    /** Spec 8 §13.2 — the file we just sent. Stored in our own bucket so the
     *  thread can play it back at once, and later, whatever WAHA keeps. */
    media?: { bytes: ArrayBuffer; mimetype: string; filename?: string | null };
  },
): Promise<void> {
  const admin = tryCreateAdminClient();
  if (!admin) return;
  const now = new Date().toISOString();

  const row = {
    workspace_user_id: workspaceUserId,
    chat_row_id: opts.chatRowId,
    external_id: opts.externalId,
    chat_id: opts.chatId,
    direction: "out",
    body: opts.body,
    message_type: opts.messageType ?? "chat",
    sent_at: now,
  };
  // ignoreDuplicates: with `message.any` the echo can beat us here, and it
  // knows more than we do — the real type (a voice note that went out as a
  // push-to-talk note) and WAHA's copy of the file. Ours must not overwrite it.
  const upsertOpts = {
    onConflict: "workspace_user_id,external_id",
    ignoreDuplicates: true,
  };
  const fullRow: Record<string, unknown> = opts.media
    ? {
        ...row,
        media_mimetype: opts.media.mimetype,
        media_filename: opts.media.filename ?? null,
      }
    : row;
  let result = await admin
    .from("whatsapp_messages")
    .upsert(fullRow, upsertOpts)
    .select("id, team_id");
  if (result.error && isMissingMediaColumnError(result.error)) {
    result = await admin
      .from("whatsapp_messages")
      .upsert(row, upsertOpts)
      .select("id, team_id");
  }
  if (result.error) {
    console.error("[waha] outbound record failed", result.error.message);
  }

  if (opts.media && !result.error) {
    let saved = (result.data?.[0] ?? null) as
      | { id: string; team_id: string | null }
      | null;
    if (!saved) {
      // The echo got there first; attach our copy to its row.
      const { data } = await admin
        .from("whatsapp_messages")
        .select("id, team_id")
        .eq("workspace_user_id", workspaceUserId)
        .eq("external_id", opts.externalId)
        .maybeSingle<{ id: string; team_id: string | null }>();
      saved = data;
    }
    if (saved) {
      const target = { ...saved, workspace_user_id: workspaceUserId };
      const { bytes, mimetype } = opts.media;
      // After the action returns: the user is waiting on the send, not on
      // our archive copy.
      runAfterResponse(() => saveMediaToStorage(admin, target, bytes, mimetype));
    }
  }

  const { data: chat } = await admin
    .from("whatsapp_chats")
    .update({
      last_message_at: now,
      last_message_text: opts.preview ?? opts.body,
      updated_at: now,
    })
    .eq("id", opts.chatRowId)
    .select("team_id")
    .maybeSingle<{ team_id: string | null }>();

  // §41 whatsapp_message_sent. Only outbound: an inbound message is the
  // customer's contact acting, not the workspace using the product.
  void trackEvent({
    type: "whatsapp_message_sent",
    userId: workspaceUserId,
    teamId: chat?.team_id ?? null,
    objectType: "whatsapp_message",
    objectId: opts.externalId,
  });
}

/** Delivery/read receipt: 1 sent, 2 delivered, 3 read, 4 played. */
export async function storeWhatsAppAck(
  workspaceUserId: string,
  payload: { id?: string; ack?: number },
): Promise<void> {
  const admin = tryCreateAdminClient();
  if (!admin) return;
  const externalId = payload.id?.trim();
  if (!externalId || typeof payload.ack !== "number") return;

  await admin
    .from("whatsapp_messages")
    .update({ ack: payload.ack })
    .eq("workspace_user_id", workspaceUserId)
    .eq("external_id", externalId);
}
