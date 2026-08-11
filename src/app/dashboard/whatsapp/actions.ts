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
  type WhatsAppChat,
  type WhatsAppMessage,
} from "@/lib/db/whatsapp";
import { recordOutboundMessage } from "@/lib/waha/messages";
import { sessionNameFor } from "@/lib/waha/client";
import { resolveWhatsAppSender } from "@/lib/whatsapp/provider";
import { importWhatsAppHistory } from "@/lib/waha/history";
import { getCurrentTeamId } from "@/lib/db/teams";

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
