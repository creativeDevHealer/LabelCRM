import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { getCurrentTeamId } from "@/lib/db/teams";
import type { TaskStatus } from "@/lib/db/task-types";
import { isMediaType, isMissingMediaColumnError } from "@/lib/whatsapp/media";

/** §22 counts work still to be done — neither completed nor cancelled. */
const OPEN_TASK_STATUSES: TaskStatus[] = ["פתוח", "בתהליך"];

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
  /** QA 31/08 §14 — a `@g.us` conversation. Never matched to a contact. */
  isGroup: boolean;
  /** QA 31/08 §18. Per team, like the unread count. */
  isFavorite: boolean;
  /** QA 31/08 §19 — the CRM contact this number belongs to, when there is
   *  one. Resolved per read rather than stored; see `attachContacts`. */
  contact: WhatsAppChatContact | null;
};

/**
 * The CRM side of a matched conversation — QA 31/08 §21, §22, §23.
 *
 * Only the fields the WhatsApp header renders. The full contact is fetched on
 * demand when the user actually opens the drawer, so listing 100 chats does not
 * drag 100 complete contact records (custom fields, marketing consent, bank
 * details) into a header that shows three of them.
 */
export type WhatsAppChatContact = {
  id: string;
  fullName: string;
  status: string;
  /** §22 — tasks linked to this contact that are still open. */
  openTaskCount: number;
};

export type WhatsAppMessage = {
  id: string;
  externalId: string;
  direction: "in" | "out";
  body: string | null;
  messageType: string;
  mediaUrl: string | null;
  /** Spec 8 §13.2 — the message carries an attachment, whether or not a file
   *  address is known yet (imported history has none until first opened). */
  hasMedia: boolean;
  /** Spec 8 §13.2 — decides the player when the type alone is ambiguous. */
  mediaMimetype: string | null;
  mediaFilename: string | null;
  /** §14 — who spoke, in a group. Null in a 1:1 thread. */
  senderName: string | null;
  /** 1 sent, 2 delivered, 3 read, 4 played. Null for inbound. */
  ack: number | null;
  sentAt: string;
};

// One literal, not a concatenation: supabase-js infers the row shape from the
// literal type of this string, and `"a" + "b"` widens it to `string` — which
// makes every `.select(CHAT_COLS)` return an error type instead of a row.
const CHAT_COLS =
  "id, chat_id, display_name, phone, last_message_at, last_message_text, unread_count, is_group, is_favorite";

type ChatRow = {
  id: string;
  chat_id: string;
  display_name: string | null;
  phone: string | null;
  last_message_at: string | null;
  last_message_text: string | null;
  unread_count: number;
  is_group: boolean | null;
  is_favorite: boolean | null;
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
    isGroup: r.is_group ?? false,
    isFavorite: r.is_favorite ?? false,
    contact: null,
  };
}

/**
 * Match conversations to CRM contacts by phone number — QA 31/08 §19.
 *
 * Resolved per read rather than stored as a `contact_id` on the chat row, and
 * that is the decision worth explaining. A stored link is a snapshot: it goes
 * stale when a contact's number is corrected, and it stays null forever in the
 * very common ordering where the WhatsApp conversation exists BEFORE anyone
 * adds that person to the CRM. Matching at read time means a chat shows
 * "+ הוספה לאנשי קשר" and silently becomes a linked contact the moment that
 * contact is created — no backfill job, no repair script.
 *
 * The join key is `contacts.phone_normalised`, a generated column holding the
 * same bare-international form WhatsApp uses (migration 20260901130000). Doing
 * the normalising in SQL rather than in JS is what lets this be one indexed
 * query instead of a full scan of the team's contacts.
 *
 * Two queries for the whole list, not per chat. Group rows are skipped up
 * front: they carry no phone, and a group is not one person.
 */
async function attachContacts(
  chats: WhatsAppChat[],
  teamId: string,
): Promise<WhatsAppChat[]> {
  const phones = [
    ...new Set(
      chats.filter((c) => !c.isGroup && c.phone).map((c) => c.phone as string),
    ),
  ];
  if (phones.length === 0) return chats;

  const supabase = await createClient();
  const { data: contacts } = await supabase
    .from("contacts")
    .select("id, full_name, status, phone_normalised")
    .eq("team_id", teamId)
    .in("phone_normalised", phones);

  if (!contacts?.length) return chats;

  type Row = {
    id: string;
    full_name: string;
    status: string;
    phone_normalised: string | null;
  };

  // Two CRM contacts can genuinely share a number — a couple, a company line.
  // First match wins rather than rendering an ambiguity the header has no room
  // to express; opening the drawer shows the real record either way.
  const byPhone = new Map<string, Row>();
  for (const c of contacts as Row[]) {
    if (c.phone_normalised && !byPhone.has(c.phone_normalised)) {
      byPhone.set(c.phone_normalised, c);
    }
  }

  // §22 — open tasks per matched contact, counted once for the whole list.
  // "Open" excludes finished AND cancelled work: a header badge reading
  // "5 משימות" for five closed ones is worse than no badge at all.
  const contactIds = [...byPhone.values()].map((c) => c.id);
  const openTasks = new Map<string, number>();
  if (contactIds.length) {
    const { data: tasks } = await supabase
      .from("tasks")
      .select("linked_contact_id")
      .eq("team_id", teamId)
      .in("linked_contact_id", contactIds)
      .in("status", OPEN_TASK_STATUSES);
    for (const t of (tasks ?? []) as { linked_contact_id: string | null }[]) {
      if (!t.linked_contact_id) continue;
      openTasks.set(
        t.linked_contact_id,
        (openTasks.get(t.linked_contact_id) ?? 0) + 1,
      );
    }
  }

  return chats.map((chat) => {
    if (chat.isGroup || !chat.phone) return chat;
    const match = byPhone.get(chat.phone);
    if (!match) return chat;
    return {
      ...chat,
      contact: {
        id: match.id,
        fullName: match.full_name,
        status: match.status,
        openTaskCount: openTasks.get(match.id) ?? 0,
      },
    };
  });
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
  return attachContacts((data as ChatRow[]).map(toChat), teamId);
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
  if (!data) return null;
  const [chat] = await attachContacts([toChat(data)], teamId);
  return chat ?? null;
}

/**
 * The team's 1:1 conversation with a number, by its canonical form (see
 * `normaliseIlPhone`) — for the assistant, which is asked about a person, not
 * a chat row. Reaches chats older than the inbox's 100-row list.
 *
 * Read-only: unlike opening a thread in the inbox, this never marks it read.
 */
export async function findWhatsAppChatByPhone(
  phoneNormalised: string,
): Promise<WhatsAppChat | null> {
  if (!phoneNormalised || !(await crmReadAllowed())) return null;
  const teamId = await getCurrentTeamId();
  if (!teamId) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("whatsapp_chats")
    .select(CHAT_COLS)
    .eq("team_id", teamId)
    .eq("phone", phoneNormalised)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle<ChatRow>();
  if (!data) return null;
  const [chat] = await attachContacts([toChat(data)], teamId);
  return chat ?? null;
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
  const query = (cols: string) =>
    supabase
      .from("whatsapp_messages")
      .select(cols)
      .eq("team_id", teamId)
      .eq("chat_row_id", chatRowId)
      // Newest-first in SQL so the limit keeps the *recent* tail, then flipped
      // below for display — ordering ascending would truncate the wrong end.
      .order("sent_at", { ascending: false })
      .limit(limit);
  let { data, error } = await query(
    "id, external_id, direction, body, message_type, media_url, media_path, media_mimetype, media_filename, sender_name, ack, sent_at",
  );
  // Spec 8 §13.2 columns may not be on the database yet. A thread that fails
  // to load over them would be a regression, not a delay.
  if (error && isMissingMediaColumnError(error)) {
    ({ data, error } = await query(
      "id, external_id, direction, body, message_type, media_url, sender_name, ack, sent_at",
    ));
  }
  if (error || !data) return [];

  type Row = {
    id: string;
    external_id: string;
    direction: "in" | "out";
    body: string | null;
    message_type: string;
    media_url: string | null;
    media_path?: string | null;
    media_mimetype?: string | null;
    media_filename?: string | null;
    sender_name: string | null;
    ack: number | null;
    sent_at: string;
  };

  return (data as unknown as Row[])
    .map((r) => ({
      id: r.id,
      externalId: r.external_id,
      direction: r.direction,
      body: r.body,
      messageType: r.message_type,
      mediaUrl: r.media_url,
      hasMedia:
        Boolean(r.media_url || r.media_path) || isMediaType(r.message_type),
      mediaMimetype: r.media_mimetype ?? null,
      mediaFilename: r.media_filename ?? null,
      senderName: r.sender_name,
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

/**
 * Star / unstar a conversation — QA 31/08 §18.
 *
 * `is_favorite` is one of only two columns the app holds an UPDATE grant on
 * (the other being `unread_count`), so even a mistake here cannot rewrite
 * message text or display names. Row scope comes from the existing
 * "team_mark_read" policy, already limited to writable_team_ids('contacts').
 */
export async function setWhatsAppChatFavorite(
  chatRowId: string,
  favorite: boolean,
): Promise<{ error?: string }> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return { error: "no team" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("whatsapp_chats")
    .update({ is_favorite: favorite })
    .eq("team_id", teamId)
    .eq("id", chatRowId);
  return error ? { error: error.message } : {};
}
