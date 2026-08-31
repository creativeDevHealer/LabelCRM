"use server";

/**
 * WhatsApp inbox server actions.
 *
 * Reads come from the team-scoped DAL; sending goes through the same provider
 * the broadcast worker uses, so a reply and a campaign can never diverge in how
 * a number is normalised or which session is used.
 */

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { billingGateError } from "@/lib/billing/access";
import {
  getWhatsAppChat,
  listWhatsAppChats,
  listWhatsAppMessages,
  markWhatsAppChatRead,
  setWhatsAppChatFavorite,
  type WhatsAppChat,
  type WhatsAppMessage,
} from "@/lib/db/whatsapp";
import { recordOutboundMessage } from "@/lib/waha/messages";
import {
  MAX_OUTBOUND_BYTES,
  sendMedia,
  sessionNameFor,
  type OutboundMediaKind,
} from "@/lib/waha/client";
import { resolveWhatsAppSender } from "@/lib/whatsapp/provider";
import { importWhatsAppHistory } from "@/lib/waha/history";
import { autoSyncWhatsAppHistory } from "@/lib/waha/auto-sync";
import { getCurrentTeamId } from "@/lib/db/teams";
import { createContact } from "@/lib/db/contacts";

// NB: no `export type { ... }` here. A "use server" module may only export
// async functions, and Turbopack compiles any other export into a runtime
// re-export — so re-exporting these types produced
// `ReferenceError: WhatsAppChat is not defined` when the module was evaluated,
// taking the whole page down with a 500 before a single line of it ran.
// Consumers import the types straight from the DAL instead.

export async function listChatsAction(): Promise<WhatsAppChat[]> {
  // An inbox that cannot load its conversations should render "no
  // conversations", not take the page down with a 500. The real reason goes to
  // the server log where it is actionable, rather than reaching the user as
  // "an error occurred in the Server Components render" with the detail
  // stripped out by the production build.
  try {
    return await listWhatsAppChats();
  } catch (err) {
    console.error("[whatsapp] listChats failed", err);
    return [];
  }
}

export async function loadThreadAction(chatRowId: string): Promise<{
  chat: WhatsAppChat | null;
  messages: WhatsAppMessage[];
}> {
  try {
    return await loadThread(chatRowId);
  } catch (err) {
    console.error("[whatsapp] loadThread failed", err);
    return { chat: null, messages: [] };
  }
}

async function loadThread(chatRowId: string): Promise<{
  chat: WhatsAppChat | null;
  messages: WhatsAppMessage[];
}> {
  const chat = await getWhatsAppChat(chatRowId);
  if (!chat) return { chat: null, messages: [] };
  const messages = await listWhatsAppMessages(chatRowId);
  // Opening a conversation is what "reading" it means.
  if (chat.unreadCount > 0) await markWhatsAppChatRead(chatRowId);
  return { chat: { ...chat, unreadCount: 0 }, messages };
}

/**
 * Reply in an existing conversation.
 *
 * The outbound message is written locally as soon as WAHA accepts it so the
 * thread updates immediately, rather than waiting for the echo webhook. That
 * write is keyed on WAHA's message id, so when the `message` event does arrive
 * it upserts onto the same row instead of duplicating it.
 */
export async function sendWhatsAppReplyAction(input: {
  chatRowId: string;
  message: string;
}): Promise<{ ok?: true; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };

  const text = input.message.trim();
  if (!text) return { error: "לא ניתן לשלוח הודעה ריקה" };

  const chat = await getWhatsAppChat(input.chatRowId);
  if (!chat) return { error: "השיחה לא נמצאה" };

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const userId = data.user?.id;
  if (!userId) return { error: "לא מחובר." };

  const sender = await resolveWhatsAppSender(async (integrationId) => {
    const { data: row } = await supabase
      .from("user_integrations")
      .select("config")
      .eq("integration_id", integrationId)
      .maybeSingle<{ config: unknown }>();
    return (row?.config ?? null) as never;
  });
  if (!sender.ok) return { error: sender.error };

  // Reply to the conversation's OWN address, not to free-form input — a reply
  // can only ever go back to the person it came from.
  //
  // The full chat id is used verbatim rather than its digits: stripping the
  // suffix and rebuilding it as `@c.us` broke every `@lid` conversation with
  // "no LID found for …@s.whatsapp.net".
  const res = await sender.send(chat.chatId, text);
  if (!res.ok) {
    return { error: res.error ?? "שליחת ההודעה נכשלה" };
  }

  await recordOutboundMessage(userId, {
    chatRowId: input.chatRowId,
    chatId: chat.chatId,
    body: text,
    externalId: res.messageId ?? `local-${sessionNameFor(userId)}-${Date.now()}`,
  });

  revalidatePath("/dashboard/whatsapp");
  return { ok: true };
}

/**
 * Star / unstar a conversation — QA 31/08 §18.
 *
 * Read-gated rather than write-gated on purpose. `billingGateError()` meters a
 * paid action, and starring a chat is a view preference, not CRM work: charging
 * a quota unit to tidy a list would be indefensible. The DAL still scopes the
 * write to a team the caller may write to.
 */
export async function setChatFavoriteAction(input: {
  chatRowId: string;
  favorite: boolean;
}): Promise<{ error?: string }> {
  return setWhatsAppChatFavorite(input.chatRowId, input.favorite);
}

/**
 * Sync history because the user opened the WhatsApp screen — QA 31/08 §13.
 *
 * Throttled and locked inside `autoSyncWhatsAppHistory`; see the long note
 * there for why "on open" cannot mean "on every open". Unmetered for the same
 * reason as favourites: opening a screen is not a billable action, and the
 * whole point of §13 is that the user no longer has to ask for this.
 */
export async function autoSyncWhatsAppAction(): Promise<{
  syncing?: boolean;
  imported?: number;
  unsupported?: boolean;
  error?: string;
}> {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    const userId = data.user?.id;
    if (!userId) return { error: "לא מחובר." };

    const res = await autoSyncWhatsAppHistory({
      session: sessionNameFor(userId),
      workspaceUserId: userId,
      teamId: await getCurrentTeamId(),
    });

    if (!res.ran) {
      // "Throttled" and "already running" are both non-events for the user —
      // history is current or is being made current. Only a genuine failure is
      // worth a message, and even then the inbox itself still works.
      return { syncing: res.reason === "in-progress" };
    }
    if (res.unsupported) return { unsupported: true };
    return { imported: res.messages ?? 0 };
  } catch (err) {
    console.error("[whatsapp] auto-sync failed", err);
    return { error: "סנכרון ההיסטוריה נכשל" };
  }
}

export async function markChatReadAction(
  chatRowId: string,
): Promise<{ error?: string }> {
  return markWhatsAppChatRead(chatRowId);
}

/**
 * Pull the conversations already on the connected phone into the inbox.
 *
 * Runs automatically the first time a session reaches WORKING; this exposes it
 * as a manual action so history can be fetched without re-pairing — after a
 * reconnect, or when the automatic run happened before the phone had finished
 * syncing its own history.
 *
 * Idempotent, so pressing it twice imports nothing twice.
 */
export async function importWhatsAppHistoryAction(): Promise<{
  ok?: true;
  chats?: number;
  messages?: number;
  error?: string;
}> {
  const gate = await billingGateError({ meter: false });
  if (gate) return { error: gate };

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const userId = data.user?.id;
  if (!userId) return { error: "לא מחובר." };

  const res = await importWhatsAppHistory({
    session: sessionNameFor(userId),
    workspaceUserId: userId,
    teamId: await getCurrentTeamId(),
  });

  if (res.error) return { error: "ייבוא ההיסטוריה נכשל. נסו שוב." };
  if (res.unsupported) {
    // Distinct from "found nothing": the engine has no chats endpoint, so no
    // amount of retrying will help and the user should be told plainly.
    return { error: "שרת ה-WhatsApp אינו תומך בייבוא היסטוריה." };
  }

  revalidatePath("/dashboard/whatsapp");
  return { ok: true, chats: res.chats, messages: res.messages };
}

/* ===========================================================================
 * Attachments — QA 31/08 §15 (voice), §16 (emoji), §17 (images/documents)
 *
 * §16 needs no server work at all: an emoji is a character, and the existing
 * text path already carries it. Everything else arrives here.
 * ========================================================================= */

/** What the conversation list shows for a message with no text of its own. */
const MEDIA_PREVIEW: Record<OutboundMediaKind, string> = {
  image: "📷 תמונה",
  file: "📎 קובץ",
  voice: "🎤 הודעה קולית",
};

/** How the message is stored, matching the vocabulary the inbound webhook
 *  already writes into `whatsapp_messages.message_type`. */
const MEDIA_MESSAGE_TYPE: Record<OutboundMediaKind, string> = {
  image: "image",
  file: "document",
  voice: "audio",
};

/**
 * Send an attachment to a conversation — image, file, or voice note.
 *
 * Takes FormData rather than a base64 string because a server action's argument
 * list is serialised into the request body: passing a 10MB base64 string as an
 * argument inflates it a second time. `next.config.ts` already raises the
 * action body limit to 25MB for the contact-document uploads.
 *
 * The size and type checks are repeated here even though the composer checks
 * them too. The composer's copy exists to give a fast, friendly error; this one
 * exists because a server action is a public HTTP endpoint and the browser is
 * not a trustworthy validator.
 */
export async function sendWhatsAppMediaAction(
  formData: FormData,
): Promise<{ ok?: true; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };

  const chatRowId = String(formData.get("chatRowId") ?? "");
  const kindRaw = String(formData.get("kind") ?? "");
  const caption = String(formData.get("caption") ?? "").trim();
  const file = formData.get("file");

  if (!chatRowId) return { error: "השיחה לא נמצאה" };
  if (kindRaw !== "image" && kindRaw !== "file" && kindRaw !== "voice") {
    return { error: "סוג קובץ לא נתמך" };
  }
  const kind: OutboundMediaKind = kindRaw;

  if (!(file instanceof File) || file.size === 0) {
    return { error: "לא נבחר קובץ" };
  }
  if (file.size > MAX_OUTBOUND_BYTES) {
    return { error: "הקובץ גדול מ-16MB" };
  }

  const chat = await getWhatsAppChat(chatRowId);
  if (!chat) return { error: "השיחה לא נמצאה" };

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const userId = data.user?.id;
  if (!userId) return { error: "לא מחובר." };

  const res = await sendMedia(sessionNameFor(userId), {
    kind,
    // Verbatim, for the same `@lid` reason as the text path.
    chatId: chat.chatId,
    caption: caption || undefined,
    file: {
      mimetype: file.type || "application/octet-stream",
      filename: file.name || "file",
      data: Buffer.from(await file.arrayBuffer()).toString("base64"),
    },
  });

  if (!res.ok) {
    console.error("[whatsapp] media send failed", res.error);
    return { error: "שליחת הקובץ נכשלה" };
  }

  await recordOutboundMessage(userId, {
    chatRowId,
    chatId: chat.chatId,
    body: caption || file.name || "",
    messageType: MEDIA_MESSAGE_TYPE[kind],
    preview: caption || MEDIA_PREVIEW[kind],
    externalId: res.id ?? `local-${sessionNameFor(userId)}-${Date.now()}`,
  });

  revalidatePath("/dashboard/whatsapp");
  return { ok: true };
}

/* ===========================================================================
 * WhatsApp → CRM contact — QA 31/08 §24
 * ========================================================================= */

/**
 * Create a CRM contact from a conversation, pre-filled from WhatsApp.
 *
 * §24: "the user should not need to manually copy the phone number from
 * WhatsApp into the CRM." The composer collects whatever else the user wants to
 * add; name and phone come from the chat.
 *
 * Note the phone is stored in national form ("0501234567") rather than the
 * "972…" WhatsApp uses. That is the shape the rest of the CRM displays and the
 * shape a user would have typed, and it still matches the conversation because
 * `contacts.phone_normalised` canonicalises both sides (see §19).
 */
export async function createContactFromChatAction(input: {
  chatRowId: string;
  fullName: string;
  email?: string;
}): Promise<{ contactId?: string; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };

  const chat = await getWhatsAppChat(input.chatRowId);
  if (!chat) return { error: "השיחה לא נמצאה" };
  if (chat.isGroup) return { error: "לא ניתן להוסיף קבוצה כאיש קשר" };
  if (!chat.phone) return { error: "לשיחה זו אין מספר טלפון" };

  const name = input.fullName.trim() || chat.displayName?.trim() || chat.phone;

  const res = await createContact(
    {
      fullName: name,
      company: "",
      type: "לקוח",
      email: input.email?.trim() ?? "",
      phone: toNationalPhone(chat.phone),
      hasWhatsapp: true,
    },
    "whatsapp",
  );

  if (res.error || !res.data) {
    return { error: res.error ?? "יצירת איש הקשר נכשלה" };
  }

  revalidatePath("/dashboard/whatsapp");
  revalidatePath("/dashboard/contacts");
  return { contactId: res.data.id };
}

/** "972501234567" → "0501234567". Anything that is not an Israeli number is
 *  left in international form with a leading + so it is still dialable. */
function toNationalPhone(digits: string): string {
  if (digits.startsWith("972")) return `0${digits.slice(3)}`;
  return `+${digits}`;
}
