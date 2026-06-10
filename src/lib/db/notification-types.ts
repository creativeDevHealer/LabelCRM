/** Client-safe notification types (no server imports). */

/**
 * Spec 14 — open-ended type tag for grouping + icon selection. The DB
 * column is `text` so new sources can ship without a migration; the
 * UI maps a small set of well-known values to specific chrome and
 * falls back to "system" for anything unrecognised.
 *
 * Naming convention: `<domain>.<event>` so we can group / filter by
 * domain later without parsing the value.
 */
export type NotificationType =
  | "task.assigned"
  | "task.due_soon"
  | "task.overdue"
  | "task.completed"
  | "document.signed"
  | "document.expired"
  | "pipeline.stage_changed"
  | "pipeline.assigned"
  | "calendar.reminder"
  | "system"
  | string; // open-ended fallback

export type Notification = {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  /** Optional in-app destination. When set and starts with "/" the UI
   *  renders the row as a Next.js `<Link>` and clicking it marks the
   *  notification read + navigates. */
  linkUrl: string | null;
  /** Null means unread. Non-null means read (and stores the moment
   *  the user marked it). */
  readAt: string | null;
  createdAt: string;
};

export type NotificationInput = {
  userId: string;
  type?: NotificationType;
  title: string;
  body?: string;
  linkUrl?: string | null;
};

/**
 * Spec 14 follow-up — notification CATEGORY (domain prefix of the
 * type field). Drives:
 *   - icon palette in the NotificationCenter rows
 *   - per-user mute/unmute toggles (notification_category_prefs table)
 *
 * The `system` bucket is special — it can't be muted; it's reserved
 * for security / billing / account-level events the user must see.
 */
export type NotificationDomain =
  | "task"
  | "document"
  | "pipeline"
  | "calendar"
  | "contact"
  | "system";

export const NOTIFICATION_DOMAIN_ORDER: NotificationDomain[] = [
  "task",
  "document",
  "pipeline",
  "calendar",
  "contact",
  "system",
];

export const NOTIFICATION_DOMAIN_LABELS: Record<NotificationDomain, string> = {
  task: "משימות",
  document: "מסמכים וחתימות",
  pipeline: "תהליכים",
  calendar: "יומן ופגישות",
  contact: "אנשי קשר",
  system: "התראות מערכת",
};

export const NOTIFICATION_DOMAIN_DESCRIPTIONS: Record<
  NotificationDomain,
  string
> = {
  task: "משימה הוקצתה לי, פג תוקף, או הושלמה",
  document: "מסמך נחתם, פג תוקף, או נשלח",
  pipeline: "הזדמנות הועברה לסטטוס חדש או הוקצתה לי",
  calendar: "תזכורת לפגישה או שינוי באירוע",
  contact: "איש קשר חדש נוסף או עודכן",
  system: "התראות אבטחה, חיוב וגישה (לא ניתן לכבות)",
};

/** Extract the domain from a notification type string. Unknown
 *  prefixes project to "system". */
export function notificationDomain(type: string): NotificationDomain {
  const prefix = String(type).split(".")[0] as NotificationDomain;
  return NOTIFICATION_DOMAIN_ORDER.includes(prefix) ? prefix : "system";
}

export type NotificationPreference = {
  userId: string;
  category: NotificationDomain;
  enabled: boolean;
  updatedAt: string;
};

/** Resolve a preferences map for the current user (missing rows
 *  default to ENABLED). Server-side helper used by the fan-out
 *  helper to gate `createNotification` calls. */
export function preferencesMap(
  prefs: NotificationPreference[],
): Record<NotificationDomain, boolean> {
  const out: Record<NotificationDomain, boolean> = {
    task: true,
    document: true,
    pipeline: true,
    calendar: true,
    contact: true,
    system: true, // never mutable
  };
  for (const p of prefs) out[p.category] = p.enabled;
  // System category is non-mutable — force back to true even if a
  // stale row says otherwise.
  out.system = true;
  return out;
}

/**
 * Spec 14 — the three categories the notification center surfaces as
 * tabs. `unread` and `read` are derived from `readAt`; `all` is the
 * union. Persisting which tab the user has open lives in
 * localStorage, not the DB.
 */
export type NotificationCategory = "unread" | "read" | "all";

export const NOTIFICATION_CATEGORY_LABELS: Record<
  NotificationCategory,
  string
> = {
  unread: "לא נקראו",
  read: "נקראו",
  all: "הכל",
};

/**
 * Filter a list of notifications by category. Used by the UI tabs.
 * Pure / client-safe so the same predicate runs both in the live list
 * and in any optimistic-update path.
 */
export function filterByCategory(
  notifications: Notification[],
  category: NotificationCategory,
): Notification[] {
  if (category === "all") return notifications;
  if (category === "unread") return notifications.filter((n) => !n.readAt);
  return notifications.filter((n) => !!n.readAt);
}

/** True if the notification is unread (helper to centralise the rule). */
export function isUnread(n: Notification): boolean {
  return !n.readAt;
}

/**
 * Human-readable relative time for the notification row. Hebrew, RTL.
 * Matches the existing dashboard's relative-time style (used by tasks
 * + last-login labels). Falls back to a calendar date past 30 days.
 */
export function formatNotificationTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const diffMs = Date.now() - then;
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diffMs < minute) return "לפני רגע";
  if (diffMs < hour) {
    const mins = Math.floor(diffMs / minute);
    return `לפני ${mins === 1 ? "דקה" : `${mins} דקות`}`;
  }
  if (diffMs < day) {
    const hours = Math.floor(diffMs / hour);
    return `לפני ${hours === 1 ? "שעה" : hours === 2 ? "שעתיים" : `${hours} שעות`}`;
  }
  if (diffMs < 2 * day) return "אתמול";
  if (diffMs < 7 * day) {
    const days = Math.floor(diffMs / day);
    return `לפני ${days} ימים`;
  }
  if (diffMs < 30 * day) {
    const weeks = Math.floor(diffMs / (7 * day));
    return `לפני ${weeks === 1 ? "שבוע" : `${weeks} שבועות`}`;
  }
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}
