import { createClient } from "@/lib/supabase/server";
import type {
  Calendar,
  CalendarEvent,
  CalendarEventInput,
  CalendarInput,
} from "@/lib/db/calendar-types";

export type {
  Calendar,
  CalendarEvent,
  CalendarEventInput,
  CalendarInput,
} from "@/lib/db/calendar-types";

type CalRow = {
  id: string;
  name: string;
  color: string;
  team_label: string;
  is_visible: boolean;
  position: number;
  created_at: string;
};

type EventRow = {
  id: string;
  calendar_id: string;
  title: string;
  description: string;
  location: string;
  starts_at: string;
  ends_at: string;
  all_day: boolean;
  reminder_minutes: number;
  linked_entity: string;
  recurrence: string;
  availability: string;
  // Optional in the row shape — older DBs without the spec-9.1
  // migration applied won't return them. rowToEvent defends with
  // nullish fallbacks.
  external_id?: string | null;
  source?: string | null;
  created_at: string;
};

const CAL_SELECT =
  "id, name, color, team_label, is_visible, position, created_at";
// Spec 9.1 — extra columns for the Google Calendar sync. Optional at
// runtime (see EVENT_SELECT_BASE fallback below) so deployments that
// haven't run the 20260610160000 migration yet keep working.
const EVENT_SELECT_BASE =
  "id, calendar_id, title, description, location, starts_at, ends_at, all_day, reminder_minutes, linked_entity, recurrence, availability, created_at";
const EVENT_SELECT_FULL = `${EVENT_SELECT_BASE}, external_id, source`;
let eventSelectHasSpec91 = true;
const EVENT_SELECT = () =>
  eventSelectHasSpec91 ? EVENT_SELECT_FULL : EVENT_SELECT_BASE;
function isMissingSpec91ColumnError(
  err: { message?: string } | null,
): boolean {
  if (!err?.message) return false;
  return (
    err.message.includes("external_id") || err.message.includes("source")
  );
}

function rowToCalendar(r: CalRow): Calendar {
  return {
    id: r.id,
    name: r.name,
    color: r.color,
    teamLabel: r.team_label,
    isVisible: r.is_visible,
    position: r.position,
    createdAt: r.created_at,
  };
}

function rowToEvent(r: EventRow): CalendarEvent {
  // Coerce unknown legacy values into "none" so a row written before the
  // CHECK constraint can't break consumers that switch on the preset.
  const recurrence = (
    ["none", "daily", "weekly", "monthly", "yearly", "custom"] as const
  ).includes(r.recurrence as never)
    ? (r.recurrence as CalendarEvent["recurrence"])
    : "none";
  // Legacy rows without the column default to "busy" (historic behavior).
  const availability =
    r.availability === "free" ? "free" : "busy";
  return {
    id: r.id,
    calendarId: r.calendar_id,
    title: r.title,
    description: r.description,
    location: r.location,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    allDay: r.all_day,
    reminderMinutes: r.reminder_minutes,
    linkedEntity: r.linked_entity,
    recurrence,
    availability,
    externalId: r.external_id ?? null,
    source: r.source === "google" ? "google" : "local",
    createdAt: r.created_at,
  };
}

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

// ---------------------------------------------------------------------------
// Calendars
// ---------------------------------------------------------------------------

export async function listCalendars(): Promise<Calendar[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("calendars")
    .select(CAL_SELECT)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return (data as CalRow[]).map(rowToCalendar);
}

/** First-visit bootstrap — make sure every user has at least one calendar. */
export async function ensureDefaultCalendar(): Promise<Calendar | null> {
  const existing = await listCalendars();
  if (existing.length > 0) return existing[0];
  const res = await createCalendar({
    name: "פגישות עבודה",
    color: "#3B82F6",
  });
  return res.data ?? null;
}

export async function createCalendar(
  input: CalendarInput,
): Promise<{ data?: Calendar; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  // Pick a position one past the current max so new calendars land at the
  // bottom of the visible list.
  const { data: max } = await supabase
    .from("calendars")
    .select("position")
    .eq("user_id", userId)
    .order("position", { ascending: false })
    .limit(1);
  const nextPos = ((max?.[0]?.position as number | undefined) ?? -1) + 1;
  const { data, error } = await supabase
    .from("calendars")
    .insert({
      user_id: userId,
      name: input.name ?? "יומן חדש",
      color: input.color ?? "#7DD3FC",
      team_label: input.teamLabel ?? "",
      is_visible: input.isVisible ?? true,
      position: input.position ?? nextPos,
    })
    .select(CAL_SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "יצירה נכשלה" };
  return { data: rowToCalendar(data as CalRow) };
}

export async function updateCalendar(
  id: string,
  patch: Partial<CalendarInput>,
): Promise<{ data?: Calendar; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.color !== undefined) row.color = patch.color;
  if (patch.teamLabel !== undefined) row.team_label = patch.teamLabel;
  if (patch.isVisible !== undefined) row.is_visible = patch.isVisible;
  if (patch.position !== undefined) row.position = patch.position;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("calendars")
    .update(row)
    .eq("id", id)
    .select(CAL_SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  return { data: rowToCalendar(data as CalRow) };
}

export async function deleteCalendar(
  id: string,
): Promise<{ error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase.from("calendars").delete().eq("id", id);
  if (error) return { error: error.message };
  return {};
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export async function listCalendarEvents(): Promise<CalendarEvent[]> {
  const supabase = await createClient();
  // Spec 9.1 — try FULL select first; fall back to BASE if the
  // migration adding external_id/source hasn't been applied yet.
  let res = await supabase
    .from("calendar_events")
    .select(EVENT_SELECT())
    .order("starts_at", { ascending: true });
  if (
    res.error &&
    eventSelectHasSpec91 &&
    isMissingSpec91ColumnError(res.error)
  ) {
    eventSelectHasSpec91 = false;
    res = (await supabase
      .from("calendar_events")
      .select(EVENT_SELECT_BASE)
      .order("starts_at", { ascending: true })) as unknown as typeof res;
  }
  if (res.error || !res.data) return [];
  return (res.data as unknown as EventRow[]).map(rowToEvent);
}

export async function createCalendarEvent(
  input: CalendarEventInput,
): Promise<{ data?: CalendarEvent; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  if (!input.calendarId) return { error: "יש לבחור יומן" };
  if (!input.startsAt || !input.endsAt)
    return { error: "חסר תאריך/שעה" };
  const supabase = await createClient();
  // Spec 9.1 — when an external_id is supplied (sync path), short-
  // circuit any duplicate insert. Two near-simultaneous sync calls
  // BOTH seeing "not yet mirrored" was producing 2-3 copies of every
  // imported Google event before the migration's unique index could
  // catch it. Belt-and-suspenders: server-side guard at the DAL.
  if (
    input.externalId &&
    input.source === "google" &&
    eventSelectHasSpec91
  ) {
    const { data: existing } = await supabase
      .from("calendar_events")
      .select(EVENT_SELECT())
      .eq("user_id", userId)
      .eq("external_id", input.externalId)
      .maybeSingle();
    if (existing) {
      return { data: rowToEvent(existing as unknown as EventRow) };
    }
  }
  const insertRow: Record<string, unknown> = {
    user_id: userId,
    calendar_id: input.calendarId,
    title: input.title ?? "",
    description: input.description ?? "",
    location: input.location ?? "",
    starts_at: input.startsAt,
    ends_at: input.endsAt,
    all_day: input.allDay ?? false,
    reminder_minutes: input.reminderMinutes ?? 30,
    linked_entity: input.linkedEntity ?? "",
    recurrence: input.recurrence ?? "none",
    availability: input.availability ?? "busy",
  };
  if (eventSelectHasSpec91) {
    insertRow.external_id = input.externalId ?? null;
    insertRow.source = input.source ?? "local";
  }
  let res = await supabase
    .from("calendar_events")
    .insert(insertRow)
    .select(EVENT_SELECT())
    .single();
  if (
    res.error &&
    eventSelectHasSpec91 &&
    isMissingSpec91ColumnError(res.error)
  ) {
    eventSelectHasSpec91 = false;
    delete insertRow.external_id;
    delete insertRow.source;
    res = (await supabase
      .from("calendar_events")
      .insert(insertRow)
      .select(EVENT_SELECT_BASE)
      .single()) as unknown as typeof res;
  }
  if (res.error || !res.data) {
    return { error: res.error?.message ?? "יצירה נכשלה" };
  }
  return { data: rowToEvent(res.data as unknown as EventRow) };
}

export async function updateCalendarEvent(
  id: string,
  patch: Partial<CalendarEventInput>,
): Promise<{ data?: CalendarEvent; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const row: Record<string, unknown> = {};
  if (patch.calendarId !== undefined) row.calendar_id = patch.calendarId;
  if (patch.title !== undefined) row.title = patch.title;
  if (patch.description !== undefined) row.description = patch.description;
  if (patch.location !== undefined) row.location = patch.location;
  if (patch.startsAt !== undefined) row.starts_at = patch.startsAt;
  if (patch.endsAt !== undefined) row.ends_at = patch.endsAt;
  if (patch.allDay !== undefined) row.all_day = patch.allDay;
  if (patch.reminderMinutes !== undefined)
    row.reminder_minutes = patch.reminderMinutes;
  if (patch.linkedEntity !== undefined)
    row.linked_entity = patch.linkedEntity;
  if (patch.externalId !== undefined && eventSelectHasSpec91) {
    row.external_id = patch.externalId;
  }
  if (patch.source !== undefined && eventSelectHasSpec91) {
    row.source = patch.source;
  }
  const supabase = await createClient();
  let res = await supabase
    .from("calendar_events")
    .update(row)
    .eq("id", id)
    .select(EVENT_SELECT())
    .single();
  if (
    res.error &&
    eventSelectHasSpec91 &&
    isMissingSpec91ColumnError(res.error)
  ) {
    eventSelectHasSpec91 = false;
    delete row.external_id;
    delete row.source;
    res = (await supabase
      .from("calendar_events")
      .update(row)
      .eq("id", id)
      .select(EVENT_SELECT_BASE)
      .single()) as unknown as typeof res;
  }
  if (res.error || !res.data) {
    return { error: res.error?.message ?? "עדכון נכשל" };
  }
  return { data: rowToEvent(res.data as unknown as EventRow) };
}

/**
 * Spec 9.1 — bulk delete of Google-mirrored events. Used by the
 * disconnect path so the CRM calendar visibly empties of Google
 * events the moment the user severs the integration.
 *
 * Catches THREE shapes the events can be in, in priority order:
 *
 *   1. `source = 'google'` — events imported AFTER the spec-9.1
 *      migration applied (current code path).
 *   2. `external_id IS NOT NULL` (when source column exists but
 *      defaulted to 'local' for legacy reasons) — events that have
 *      a Google id but no source tag yet.
 *   3. `linked_entity LIKE '%gcal:%'` — events imported BEFORE the
 *      migration ever ran. The old code stuffed `gcal:<id>` into
 *      `linked_entity` for dedup; those rows have no source/external
 *      columns at all but the tag is still in linked_entity.
 *
 * Schema note: calendar_events scopes by `user_id`, not the
 * `workspace_user_id` other tables use. Don't change without
 * checking `20260604120000_calendars.sql`.
 */
export async function deleteCalendarEventsBySource(
  source: "google" | "local",
): Promise<{ deleted?: number; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  let totalDeleted = 0;

  // Phase 1 — fast modern path: source='google'. When the spec-9.1
  // migration is applied this catches every freshly synced row.
  if (eventSelectHasSpec91 && source === "google") {
    const r1 = await supabase
      .from("calendar_events")
      .delete({ count: "exact" })
      .eq("user_id", userId)
      .eq("source", "google");
    if (r1.error) {
      if (isMissingSpec91ColumnError(r1.error)) {
        eventSelectHasSpec91 = false;
      } else {
        return { error: r1.error.message };
      }
    } else {
      totalDeleted += r1.count ?? 0;
    }
  }

  // Phase 2 — external_id catch-all. Some legacy rows may have
  // external_id set but a stale source value; clean those up too.
  if (eventSelectHasSpec91 && source === "google") {
    const r2 = await supabase
      .from("calendar_events")
      .delete({ count: "exact" })
      .eq("user_id", userId)
      .not("external_id", "is", null);
    if (r2.error && !isMissingSpec91ColumnError(r2.error)) {
      return { error: r2.error.message };
    }
    if (!r2.error) totalDeleted += r2.count ?? 0;
  }

  // Phase 3 — legacy gcal: tag in linked_entity. PostgREST `like`
  // filter — case-sensitive, % wildcards. Catches the pre-migration
  // rows that still leak the tag into UI.
  if (source === "google") {
    const r3 = await supabase
      .from("calendar_events")
      .delete({ count: "exact" })
      .eq("user_id", userId)
      .like("linked_entity", "%gcal:%");
    if (r3.error) return { error: r3.error.message };
    totalDeleted += r3.count ?? 0;
  }

  // Phase 4 — only for source='local' callers. Skipped above; this
  // is a rare path (we don't actually call it with 'local' today
  // but the signature accepts it for symmetry).
  if (source === "local" && eventSelectHasSpec91) {
    const r4 = await supabase
      .from("calendar_events")
      .delete({ count: "exact" })
      .eq("user_id", userId)
      .eq("source", "local");
    if (r4.error && !isMissingSpec91ColumnError(r4.error)) {
      return { error: r4.error.message };
    }
    if (!r4.error) totalDeleted += r4.count ?? 0;
  }

  return { deleted: totalDeleted };
}

export async function deleteCalendarEvent(
  id: string,
): Promise<{ error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("calendar_events")
    .delete()
    .eq("id", id);
  if (error) return { error: error.message };
  return {};
}
