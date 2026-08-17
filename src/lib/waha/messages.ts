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
import { isLidChatId, resolveLidPhone, sessionNameFor } from "@/lib/waha/client";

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
 * The counterparty's WhatsApp display name.
 *
 * `notifyName` is the field WAHA documents, but the GOWS engine leaves it unset
 * on plenty of events while still carrying the same value at
 * `_data.Info.PushName`. Reading only the documented field is why every chat in
 * the inbox rendered as "שיחה ללא שם".
 */
export function pushNameFrom(payload: {
  notifyName?: unknown;
  _data?: unknown;
}): string | null {
  // Deliberately loose about its input: the webhook hands us a typed payload,
  // while the history importer has raw WAHA records straight off the wire.
  // Both carry the name in the same two places.
  const direct =
    typeof payload.notifyName === "string" ? payload.notifyName.trim() : "";
  if (direct) return direct;

  const info = (payload._data as { Info?: { PushName?: unknown } } | undefined)
    ?.Info;
  const push = typeof info?.PushName === "string" ? info.PushName.trim() : "";
  return push || null;
}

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

  // Group chats are out of scope for now — the CRM maps conversations to
  // contacts, and a group has no single counterparty.
  if (chatId.endsWith("@g.us")) {
    console.info("[waha] ignoring group message", { chatId, externalId });
    return false;
  }

  const sentAt = toIso(payload.timestamp);
  const body = payload.body ?? null;

  // `@c.us` carries the number in the id itself; `@lid` does not, and has to be
  // resolved against the engine's mapping or the conversation shows up with no
  // number at all. One lookup per new chat, cached thereafter.
  const phone =
    phoneFromChatId(chatId) ??
    (isLidChatId(chatId)
      ? await resolveLidPhone(sessionNameFor(workspaceUserId), chatId)
      : null);

  // The counterparty's name. `notifyName` is the documented field, but GOWS
  // only populates it on some events — the same name is always present deeper
  // in the raw payload as `Info.PushName`, so fall back to that rather than
  // leaving the row nameless. Never taken from our OWN outgoing messages,
  // where the push name is the account holder's, not the contact's.
  const senderName = outgoing ? null : pushNameFrom(payload);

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
        ...(phone ? { phone } : {}),
        ...(senderName ? { display_name: senderName } : {}),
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
  opts: { chatRowId: string; chatId: string; body: string; externalId: string },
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
      message_type: "chat",
      sent_at: now,
    },
    { onConflict: "workspace_user_id,external_id" },
  );

  const { data: chat } = await admin
    .from("whatsapp_chats")
    .update({ last_message_at: now, last_message_text: opts.body, updated_at: now })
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
