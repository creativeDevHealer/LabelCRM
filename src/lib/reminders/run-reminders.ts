/**
 * Scheduled reminder fan-out.
 *
 * Invoked by the /api/cron/reminders route (Vercel Cron). Scans for:
 *   - calendar events whose `starts_at - reminder_minutes` moment has
 *     arrived and haven't been reminded yet, and
 *   - tasks whose explicit `reminder_at` has arrived and aren't done.
 *
 * For each, it creates an in-app notification and (best-effort) sends an
 * email via Resend. A per-row `reminder_sent_at` stamp makes this
 * idempotent — a reminder fires exactly once even though the cron runs
 * every few minutes.
 *
 * Runs with the SERVICE-ROLE client (no user session) so it can scan
 * across every workspace. Server-only.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { notificationDomain } from "@/lib/db/notification-types";
import { isResendConfigured, sendResendEmail } from "@/lib/email/resend-client";
import { renderBrandedEmail, type EmailDetail } from "@/lib/email/templates";
import { dueRecurringOccurrence, parseCustomRecurrenceRule } from "@/lib/reminders/occurrence";

const RECURRING_KINDS = ["daily", "weekly", "monthly", "yearly", "custom"];

/** Israel time, always. The cron runs on a UTC server, and formatting without
 *  a zone printed every reminder three hours early ("8:20" for an 11:20
 *  meeting). */
const IL_TZ = "Asia/Jerusalem";

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString("he-IL", {
    timeZone: IL_TZ,
    dateStyle: "short",
    timeStyle: "short",
  });
}

/** The facts a meeting reminder email lists. A location that is a link (a
 *  Meet / Zoom URL) is made clickable. */
function meetingDetails(ev: {
  title: string;
  location?: string | null;
  meetLink?: string | null;
  when: string;
}): EmailDetail[] {
  const location = ev.location?.trim() || null;
  const meet = ev.meetLink?.trim() || null;
  const isUrl = (v: string) => /^https?:\/\//i.test(v);
  const link = meet ?? (location && isUrl(location) ? location : null);
  const place = location && location !== link ? location : null;
  return [
    { label: "פגישה", value: ev.title },
    { label: "מועד", value: ev.when },
    ...(place
      ? [
          isUrl(place)
            ? { label: "מיקום", value: place, href: place }
            : { label: "מיקום", value: place },
        ]
      : []),
    ...(link ? [{ label: "קישור לפגישה", value: link, href: link }] : []),
  ];
}

export type ReminderRunResult = {
  ok: boolean;
  eventsReminded: number;
  tasksReminded: number;
  emailsSent: number;
  error?: string;
};

// How far ahead to look for event reminders. The longest lead preset is
// "day before" (1440 min); 26h comfortably covers it plus clock skew.
const EVENT_LOOKAHEAD_MS = 26 * 60 * 60 * 1000;

const DONE_TASK_STATUSES = ["הושלם", "בוטל"];

type AdminClient = NonNullable<ReturnType<typeof tryCreateAdminClient>>;

export async function runReminders(): Promise<ReminderRunResult> {
  const admin = tryCreateAdminClient();
  if (!admin) {
    return {
      ok: false,
      eventsReminded: 0,
      tasksReminded: 0,
      emailsSent: 0,
      error: "SUPABASE_SERVICE_ROLE_KEY not configured",
    };
  }

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const emailCache = new Map<string, string | null>();
  let emailsSent = 0;

  const affectedUserIds = new Set<string>();

  /* ---- Calendar events ---- */
  const eventsToRemind: {
    id: string;
    userId: string;
    title: string;
    startsAt: string;
    meetLink: string | null;
    location: string | null;
  }[] = [];

  const { data: eventRows } = await admin
    .from("calendar_events")
    .select(
      "id, user_id, title, starts_at, reminder_minutes, meet_link, location, recurrence",
    )
    .is("reminder_sent_at", null)
    .gt("reminder_minutes", 0)
    .gt("starts_at", nowIso)
    .lte("starts_at", new Date(now + EVENT_LOOKAHEAD_MS).toISOString())
    .limit(500);

  for (const r of eventRows ?? []) {
    // Recurring events are handled per-occurrence below, so skip them here
    // (their first occurrence would otherwise get a permanent stamp).
    if (RECURRING_KINDS.includes(String(r.recurrence))) continue;
    const startsMs = Date.parse(r.starts_at as string);
    const leadMs = ((r.reminder_minutes as number) ?? 0) * 60 * 1000;
    if (Number.isNaN(startsMs)) continue;
    // Fire once the reminder moment has passed (but the event hasn't).
    if (now >= startsMs - leadMs) {
      eventsToRemind.push({
        id: r.id as string,
        userId: r.user_id as string,
        title: (r.title as string) || "(ללא כותרת)",
        startsAt: r.starts_at as string,
        meetLink: (r.meet_link as string | null) ?? null,
        location: (r.location as string | null) ?? null,
      });
      affectedUserIds.add(r.user_id as string);
    }
  }

  // Recurring events — one reminder per occurrence, tracked by
  // `reminder_last_occurrence` rather than the one-shot `reminder_sent_at`.
  const recurringToRemind: {
    id: string;
    userId: string;
    title: string;
    occurrenceIso: string;
    meetLink: string | null;
    location: string | null;
  }[] = [];

  const { data: recurringRows } = await admin
    .from("calendar_events")
    .select(
      "id, user_id, title, starts_at, reminder_minutes, meet_link, location, recurrence, reminder_last_occurrence, recurrence_rule",
    )
    .in("recurrence", RECURRING_KINDS)
    .gt("reminder_minutes", 0)
    .limit(500);

  for (const r of recurringRows ?? []) {
    const occurrenceIso = dueRecurringOccurrence({
      firstStartIso: r.starts_at as string,
      recurrence: r.recurrence as string,
      reminderMinutes: (r.reminder_minutes as number) ?? 0,
      nowMs: now,
      lastRemindedIso: (r.reminder_last_occurrence as string | null) ?? null,
      customRule:
        r.recurrence === "custom"
          ? parseCustomRecurrenceRule(r.recurrence_rule)
          : null,
    });
    if (!occurrenceIso) continue;
    recurringToRemind.push({
      id: r.id as string,
      userId: r.user_id as string,
      title: (r.title as string) || "(ללא כותרת)",
      occurrenceIso,
      meetLink: (r.meet_link as string | null) ?? null,
      location: (r.location as string | null) ?? null,
    });
    affectedUserIds.add(r.user_id as string);
  }

  /* ---- Tasks ---- */
  const { data: taskRows } = await admin
    .from("tasks")
    .select("id, user_id, title, reminder_at, due_date, status")
    .is("reminder_sent_at", null)
    .not("reminder_at", "is", null)
    .lte("reminder_at", nowIso)
    .limit(500);

  const tasksToRemind = (taskRows ?? [])
    .filter((r) => !DONE_TASK_STATUSES.includes(String(r.status)))
    .map((r) => ({
      id: r.id as string,
      userId: r.user_id as string,
      title: (r.title as string) || "(ללא כותרת)",
      dueDate: (r.due_date as string | null) ?? null,
    }));
  for (const t of tasksToRemind) affectedUserIds.add(t.userId);

  if (
    eventsToRemind.length === 0 &&
    recurringToRemind.length === 0 &&
    tasksToRemind.length === 0
  ) {
    return { ok: true, eventsReminded: 0, tasksReminded: 0, emailsSent: 0 };
  }

  /* ---- Preferences (muted categories) ---- */
  const muted = await loadMutedSet(admin, [...affectedUserIds]);

  /* ---- Deliver event reminders ---- */
  let eventsReminded = 0;
  for (const ev of eventsToRemind) {
    const when = formatWhen(ev.startsAt);
    const title = "תזכורת לפגישה";
    const body = `הפגישה "${ev.title}" מתחילה ב-${when}.${
      ev.location ? ` מיקום: ${ev.location}.` : ""
    }`;
    const delivered = await deliver(admin, {
      userId: ev.userId,
      type: "calendar.reminder",
      title,
      body,
      email: {
        badge: "פגישה קרובה",
        intro: "יש לך פגישה שמתחילה בקרוב.",
        details: meetingDetails({ ...ev, when }),
        ctaLabel: "פתיחת היומן",
      },
      linkUrl: "/dashboard/calendar",
      muted,
      emailCache,
    });
    if (delivered.emailed) emailsSent++;
    // Stamp regardless of mute so we never reprocess this event.
    await admin
      .from("calendar_events")
      .update({ reminder_sent_at: nowIso })
      .eq("id", ev.id);
    eventsReminded++;
  }

  /* ---- Deliver recurring-event reminders (per occurrence) ---- */
  for (const ev of recurringToRemind) {
    const when = formatWhen(ev.occurrenceIso);
    const delivered = await deliver(admin, {
      userId: ev.userId,
      type: "calendar.reminder",
      title: "תזכורת לפגישה",
      body: `הפגישה "${ev.title}" מתחילה ב-${when}.${
        ev.location ? ` מיקום: ${ev.location}.` : ""
      }`,
      email: {
        badge: "פגישה קרובה",
        intro: "יש לך פגישה שמתחילה בקרוב.",
        details: meetingDetails({ ...ev, when }),
        ctaLabel: "פתיחת היומן",
      },
      linkUrl: "/dashboard/calendar",
      muted,
      emailCache,
    });
    if (delivered.emailed) emailsSent++;
    // Track the occurrence so the next one still fires.
    await admin
      .from("calendar_events")
      .update({ reminder_last_occurrence: ev.occurrenceIso })
      .eq("id", ev.id);
    eventsReminded++;
  }

  /* ---- Deliver task reminders ---- */
  let tasksReminded = 0;
  for (const t of tasksToRemind) {
    const due = t.dueDate
      ? new Date(t.dueDate).toLocaleDateString("he-IL", { timeZone: IL_TZ })
      : null;
    const dueLabel = due ? ` (יעד: ${due})` : "";
    const delivered = await deliver(admin, {
      userId: t.userId,
      type: "task.due_soon",
      title: "תזכורת למשימה",
      body: `הגיע מועד התזכורת למשימה "${t.title}"${dueLabel}.`,
      email: {
        badge: "משימה לביצוע",
        intro: "הגיע מועד התזכורת למשימה.",
        details: [
          { label: "משימה", value: t.title },
          ...(due ? [{ label: "תאריך יעד", value: due }] : []),
        ],
        ctaLabel: "פתיחת המשימות",
      },
      linkUrl: "/dashboard/tasks",
      muted,
      emailCache,
    });
    if (delivered.emailed) emailsSent++;
    await admin
      .from("tasks")
      .update({ reminder_sent_at: nowIso })
      .eq("id", t.id);
    tasksReminded++;
  }

  return { ok: true, eventsReminded, tasksReminded, emailsSent };
}

/* -------------------------------------------------------------------------- */

/** Build a Set of `${userId}:${domain}` for categories the user muted. */
async function loadMutedSet(
  admin: AdminClient,
  userIds: string[],
): Promise<Set<string>> {
  const muted = new Set<string>();
  if (userIds.length === 0) return muted;
  const { data } = await admin
    .from("notification_category_prefs")
    .select("user_id, category, enabled")
    .in("user_id", userIds)
    .eq("enabled", false);
  for (const row of data ?? []) {
    muted.add(`${row.user_id}:${row.category}`);
  }
  return muted;
}

/** Insert the notification (unless the category is muted) and, when
 *  Resend is configured, send a best-effort email to the recipient. */
async function deliver(
  admin: AdminClient,
  opts: {
    userId: string;
    type: string;
    title: string;
    body: string;
    /** Email layout; without it the email repeats the in-app `body`. */
    email?: {
      badge?: string;
      intro: string;
      details: EmailDetail[];
      ctaLabel: string;
    };
    linkUrl: string;
    muted: Set<string>;
    emailCache: Map<string, string | null>;
  },
): Promise<{ emailed: boolean }> {
  const domain = notificationDomain(opts.type);
  const isMuted = opts.muted.has(`${opts.userId}:${domain}`);

  if (!isMuted) {
    await admin.from("notifications").insert({
      user_id: opts.userId,
      type: opts.type,
      title: opts.title,
      body: opts.body,
      link_url: opts.linkUrl,
    });
  }

  // Email is best-effort and independent of the in-app mute (a user who
  // muted the in-app category likely doesn't want the email either — so
  // respect the mute for email too).
  if (isMuted || !isResendConfigured()) return { emailed: false };

  const email = await resolveEmail(admin, opts.userId, opts.emailCache);
  if (!email) return { emailed: false };

  const ctaUrl = `${process.env.NEXT_PUBLIC_SITE_URL ?? ""}${opts.linkUrl}`;
  const branded = renderBrandedEmail({
    heading: opts.title,
    badge: opts.email?.badge,
    paragraphs: [opts.email?.intro ?? opts.body],
    details: opts.email?.details,
    cta: { label: opts.email?.ctaLabel ?? "פתיחת המערכת", url: ctaUrl },
  });
  const res = await sendResendEmail({
    to: email,
    subject: opts.title,
    text: branded.text,
    html: branded.html,
  });
  return { emailed: res.sent };
}

async function resolveEmail(
  admin: AdminClient,
  userId: string,
  cache: Map<string, string | null>,
): Promise<string | null> {
  if (cache.has(userId)) return cache.get(userId) ?? null;
  try {
    const { data } = await admin.auth.admin.getUserById(userId);
    const email = data?.user?.email ?? null;
    cache.set(userId, email);
    return email;
  } catch {
    cache.set(userId, null);
    return null;
  }
}
