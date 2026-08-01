import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { getCurrentTeamId } from "@/lib/db/teams";

/**
 * WhatsApp conversation DAL — the read side of the WAHA inbox.
 *
 * Rows are written only by the WAHA webhook with the service-role client
 * (see lib/waha/messages); RLS grants the team SELECT and nobody INSERT, so
 * everything here is read-only apart from marking a chat as read.
 *
 * Every query is team-scoped through the same helpers as the rest of the CRM,
 * so a member only ever sees conversations belonging to their workspace.
 */

export type WhatsAppChat = {
  id: string;
  chatId: string;
  displayName: string | null;
  phone: string | null;
  lastMessageAt: string | null;
  lastMessageText: string | null;
  unreadCount: number;
};

export type WhatsAppMessage = {
  id: string;
  externalId: string;
  direction: "in" | "out";
  body: string | null;
  messageType: string;
  mediaUrl: string | null;
  /** 1 sent, 2 delivered, 3 read, 4 played. Null for inbound. */
  ack: number | null;
  sentAt: string;
};

const CHAT_COLS =
  "id, chat_id, display_name, phone, last_message_at, last_message_text, unread_count";

type ChatRow = {
  id: string;
  chat_id: string;
  display_name: string | null;
  phone: string | null;
  last_message_at: string | null;
  last_message_text: string | null;
  unread_count: number;
};

function toChat(r: ChatRow): WhatsAppChat {
  return {
    id: r.id,
    chatId: r.chat_id,
    displayName: r.display_name,
    phone: r.phone,
    lastMessageAt: r.last_message_at,
    lastMessageText: r.last_message_text,
    unreadCount: r.unread_count ?? 0,
  };
}

/** Conversations, most recently active first. */
export async function listWhatsAppChats(limit = 100): Promise<WhatsAppChat[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("whatsapp_chats")
    .select(CHAT_COLS)
    .eq("team_id", teamId)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(limit);
  if (error || !data) return [];
  return (data as ChatRow[]).map(toChat);
}

export async function getWhatsAppChat(id: string): Promise<WhatsAppChat | null> {
  if (!(await crmReadAllowed())) return null;
  const teamId = await getCurrentTeamId();
  if (!teamId) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("whatsapp_chats")
    .select(CHAT_COLS)
    .eq("team_id", teamId)
    .eq("id", id)
    .maybeSingle<ChatRow>();
  return data ? toChat(data) : null;
}

/**
 * Messages in a conversation, oldest first so the thread reads top-to-bottom.
 * `limit` caps the tail we load — long histories page from the newest end.
 */
export async function listWhatsAppMessages(
  chatRowId: string,
  limit = 200,
): Promise<WhatsAppMessage[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("whatsapp_messages")
    .select("id, external_id, direction, body, message_type, media_url, ack, sent_at")
    .eq("team_id", teamId)
    .eq("chat_row_id", chatRowId)
    // Newest-first in SQL so the limit keeps the *recent* tail, then flipped
    // below for display — ordering ascending would truncate the wrong end.
    .order("sent_at", { ascending: false })
    .limit(limit);
  if (error || !data) return [];

  type Row = {
    id: string;
    external_id: string;
    direction: "in" | "out";
    body: string | null;
    message_type: string;
    media_url: string | null;
    ack: number | null;
    sent_at: string;
  };

  return (data as Row[])
    .map((r) => ({
      id: r.id,
      externalId: r.external_id,
      direction: r.direction,
      body: r.body,
      messageType: r.message_type,
      mediaUrl: r.media_url,
      ack: r.ack,
      sentAt: r.sent_at,
    }))
    .reverse();
}

/** Clear the unread badge once the user has opened the conversation. */
export async function markWhatsAppChatRead(
  chatRowId: string,
): Promise<{ error?: string }> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return { error: "no team" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("whatsapp_chats")
    .update({ unread_count: 0 })
    .eq("team_id", teamId)
    .eq("id", chatRowId);
  return error ? { error: error.message } : {};
}

