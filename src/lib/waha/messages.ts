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

/** The `message` event payload fields we actually use. */
export type WahaMessagePayload = {
  id?: string;
  from?: string;
  to?: string;
  body?: string;
  fromMe?: boolean;
  timestamp?: number;
  type?: string;
  hasMedia?: boolean;
  media?: { url?: string } | null;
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

  const sentAt = toIso(payload.timestamp);
  const body = payload.body ?? null;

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
      last_message_text: body,
      updated_at: new Date().toISOString(),
    })
    .eq("id", chat.id)
    .or(`last_message_at.is.null,last_message_at.lt.${sentAt}`);
  if (previewErr) {
    console.error("[waha] chat preview update failed", previewErr.message);
  }

  // ignoreDuplicates so a redelivery is a no-op that returns no rows — that
  // empty result is exactly how we tell "new message" from "WAHA retried".
  const { data: inserted, error: msgErr } = await admin
    .from("whatsapp_messages")
    .upsert(
      {
        workspace_user_id: workspaceUserId,
        chat_row_id: chat.id,
        external_id: externalId,
        chat_id: chatId,
        direction: outgoing ? "out" : "in",
        body,
        message_type: payload.type ?? "chat",
        media_url: payload.media?.url ?? null,
        sender_name: senderName,
        sent_at: sentAt,
        raw: payload as unknown as Record<string, unknown>,
      },
      { onConflict: "workspace_user_id,external_id", ignoreDuplicates: true },
    )
    .select("id");

  if (msgErr) {
    console.error("[waha] message upsert failed", msgErr.message);
    return false;
  }

  const isNew = (inserted?.length ?? 0) > 0;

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

/**
 * Record a message we just sent from the CRM, so the thread updates without
 * waiting for WAHA's echo webhook.
 *
 * Keyed on the WhatsApp message id WAHA returned, which is the same key the
 * echo `message` event carries — so the webhook upserts onto this row rather
 * than creating a second copy. When WAHA returned no id we fall back to a
 * local key; the echo then lands as its own row, which is why the caller
 * should pass the real id whenever it has one.
 */
export async function recordOutboundMessage(
  workspaceUserId: string,
  opts: {
    chatRowId: string;
    chatId: string;
    body: string;
    externalId: string;
    /** QA 31/08 §17 — 'image' | 'document' | 'audio' | … for an attachment.
     *  Defaults to a plain text message. */
    messageType?: string;
    /** What the conversation list should show as the preview. An attachment
     *  has no text of its own, so the caller supplies "📷 תמונה" rather than
     *  letting the preview go blank and the thread look empty. */
    preview?: string;
  },
): Promise<void> {
  const admin = tryCreateAdminClient();
  if (!admin) return;
  const now = new Date().toISOString();

  await admin.from("whatsapp_messages").upsert(
    {
      workspace_user_id: workspaceUserId,
      chat_row_id: opts.chatRowId,
      external_id: opts.externalId,
      chat_id: opts.chatId,
      direction: "out",
      body: opts.body,
      message_type: opts.messageType ?? "chat",
      sent_at: now,
    },
    { onConflict: "workspace_user_id,external_id" },
  );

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
