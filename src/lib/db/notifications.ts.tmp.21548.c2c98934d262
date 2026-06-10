import { createClient } from "@/lib/supabase/server";
import {
  notificationDomain,
  preferencesMap,
  type NotificationDomain,
  type NotificationPreference,
  type Notification,
  type NotificationInput,
} from "./notification-types";

export type { Notification, NotificationInput } from "./notification-types";

type Row = {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string;
  link_url: string | null;
  read_at: string | null;
  created_at: string;
};

const SELECT = "id, user_id, type, title, body, link_url, read_at, created_at";

function rowToNotification(r: Row): Notification {
  return {
    id: r.id,
    userId: r.user_id,
    type: r.type,
    title: r.title,
    body: r.body,
    linkUrl: r.link_url,
    readAt: r.read_at,
    createdAt: r.created_at,
  };
}

async function currentUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

/**
 * Spec 14 — list the current user's notifications, newest first.
 * RLS enforces user_id isolation; we pass `limit` so the bell can
 * fetch a recent slice without paginating the whole inbox.
 */
export async function listNotifications(
  limit = 100,
): Promise<Notification[]> {
  const userId = await currentUserId();
  if (!userId) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notifications")
    .select(SELECT)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error || !data) return [];
  return (data as Row[]).map(rowToNotification);
}

/** Count unread notifications for the current user — cheap query for
 *  the bell badge so we don't have to fetch the whole list. */
export async function countUnreadNotifications(): Promise<number> {
  const userId = await currentUserId();
  if (!userId) return 0;
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("read_at", null);
  if (error || count == null) return 0;
  return count;
}

/** Mark one notification as read (stamps `read_at`). RLS ensures the
 *  caller can only mark their OWN. Returns the patched row. */
export async function markNotificationRead(
  id: string,
): Promise<{ data?: Notification; error?: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", id)
    .select(SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  return { data: rowToNotification(data as Row) };
}

/** Mark one notification as UNREAD (clears `read_at`). Used by the
 *  inline "סמן כלא נקרא" action in the center. */
export async function markNotificationUnread(
  id: string,
): Promise<{ data?: Notification; error?: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notifications")
    .update({ read_at: null })
    .eq("id", id)
    .select(SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  return { data: rowToNotification(data as Row) };
}

/** Mark every unread notification belonging to the current user as
 *  read in a single UPDATE. */
export async function markAllNotificationsRead(): Promise<{
  error?: string;
}> {
  const userId = await currentUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", userId)
    .is("read_at", null);
  if (error) return { error: error.message };
  return {};
}

/** Permanently delete a notification. RLS limits scope to the
 *  caller's own rows. Spec 14 doesn't ask for an archive bucket, so
 *  this is genuinely irreversible. */
export async function deleteNotification(
  id: string,
): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { error } = await supabase.from("notifications").delete().eq("id", id);
  if (error) return { error: error.message };
  return {};
}

/** Delete ALL of the current user's notifications. Wired to the
 *  "נקה הכל" action in the center's overflow menu. */
export async function deleteAllNotifications(): Promise<{ error?: string }> {
  const userId = await currentUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("notifications")
    .delete()
    .eq("user_id", userId);
  if (error) return { error: error.message };
  return {};
}

/**
 * Spec 14 — server-side helper that event sources (task assigned,
 * document signed, etc.) call to fan a notification out to a target
 * user. The caller passes a `userId` so notifications can be sent
 * to OTHER users (not just the currently-signed-in one); RLS still
 * holds because this runs server-side under the caller's session
 * and we trust the caller (event source code) to pick a correct
 * recipient id.
 *
 * Returns the created notification or an error. Failures are
 * non-fatal at the source layer — event handlers should `await`
 * this but `console.warn` on error rather than rolling back the
 * underlying business action.
 */
export async function createNotification(
  input: NotificationInput,
): Promise<{ data?: Notification; error?: string; muted?: boolean }> {
  // Spec 14 follow-up — gate by per-user preferences. Recipients who
  // muted this category get a silent no-op (NOT an error — the event
  // source code shouldn't have to know about preferences). The
  // `system` domain is never mutable and always delivers.
  const type = input.type ?? "system";
  const domain = notificationDomain(type);
  if (domain !== "system") {
    const enabled = await isNotificationEnabledFor(input.userId, domain);
    if (!enabled) return { muted: true };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notifications")
    .insert({
      user_id: input.userId,
      type,
      title: input.title.trim(),
      body: input.body?.trim() ?? "",
      link_url: input.linkUrl ?? null,
    })
    .select(SELECT)
    .single();
  if (error || !data) {
    return { error: error?.message ?? "יצירת התראה נכשלה" };
  }
  return { data: rowToNotification(data as Row) };
}

/* ===========================================================================
 * Preferences — Spec 14 follow-up
 * ========================================================================= */

type PrefRow = {
  user_id: string;
  category: string;
  enabled: boolean;
  updated_at: string;
};

function rowToPreference(r: PrefRow): NotificationPreference {
  return {
    userId: r.user_id,
    category: r.category as NotificationDomain,
    enabled: r.enabled,
    updatedAt: r.updated_at,
  };
}

/** List the current user's stored preferences. Categories without a
 *  row default to ENABLED via `preferencesMap`. */
export async function listNotificationPreferences(): Promise<
  NotificationPreference[]
> {
  const userId = await currentUserId();
  if (!userId) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notification_category_prefs")
    .select("user_id, category, enabled, updated_at")
    .eq("user_id", userId);
  if (error || !data) return [];
  return (data as PrefRow[]).map(rowToPreference);
}

/** Read the resolved on/off map for the current user (with defaults
 *  filled in for missing categories). Used by the preferences UI. */
export async function getNotificationPreferenceMap(): Promise<
  Record<NotificationDomain, boolean>
> {
  const prefs = await listNotificationPreferences();
  return preferencesMap(prefs);
}

/** Upsert one preference. Returns the patched row. */
export async function setNotificationPreference(
  category: NotificationDomain,
  enabled: boolean,
): Promise<{ data?: NotificationPreference; error?: string }> {
  if (category === "system") {
    return { error: "התראות מערכת אינן ניתנות לכיבוי" };
  }
  const userId = await currentUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notification_category_prefs")
    .upsert(
      {
        user_id: userId,
        category,
        enabled,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,category" },
    )
    .select("user_id, category, enabled, updated_at")
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  return { data: rowToPreference(data as PrefRow) };
}

/** Server-side gate used by `createNotification`. Reads ONE
 *  preference row — much cheaper than fetching the full map when all
 *  we need is yes/no. */
async function isNotificationEnabledFor(
  userId: string,
  domain: NotificationDomain,
): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notification_category_prefs")
    .select("enabled")
    .eq("user_id", userId)
    .eq("category", domain)
    .maybeSingle();
  // Missing row → enabled by default. RLS errors → enabled (don't
  // silently drop events when preferences can't be read).
  if (error || !data) return true;
  return data.enabled === true;
}
