import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { getCurrentTeamId } from "@/lib/db/teams";
import { trackEventFireAndForget } from "@/lib/analytics/events";
import { moveToRecycleBin } from "@/lib/recycle-bin/server";
import type {
  Calendar,
  CalendarEvent,
  CalendarEventInput,
  CalendarInput,
} from "@/lib/db/calendar-types";
import { parseCustomRecurrenceRule } from "@/lib/reminders/occurrence";
import { fetchAllRows, type CountedPage } from "@/lib/db/paged-read";
import { postgrestQuote } from "@/lib/db/postgrest-filter";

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
  external_calendar_id?: string | null;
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
  source_calendar_id?: string | null;
  is_task?: boolean | null;
  // Added by the 20260703120000 migration. Older DBs without it return
  // undefined; rowToEvent defaults to null.
  meet_link?: string | null;
  // Added by the 20260703130000 migration. jsonb string[]; older DBs
  // return undefined and rowToEvent defaults to [].
  participants?: string[] | null;
  recurrence_rule?: Record<string, unknown> | null;
  created_at: string;
};

// Progressive degradation again — older DBs without the
// 20260625180000 migration applied won't have external_calendar_id;
// the SELECT falls back to the base column list. Local flag mirrors
// the eventSelectHas* approach so the fallback is one-shot per
// process.
const CAL_SELECT_BASE =
  "id, name, color, team_label, is_visible, position, created_at";
const CAL_SELECT_FULL = `${CAL_SELECT_BASE}, external_calendar_id`;
let calSelectHasExternal = true;
const CAL_SELECT = () =>
  calSelectHasExternal ? CAL_SELECT_FULL : CAL_SELECT_BASE;
function isMissingExternalCalendarError(
  err: { message?: string } | null,
): boolean {
  if (!err?.message) return false;
  return /column\s+"?external_calendar_id"?\s+does not exist/i.test(
    err.message,
  );
}
// Calendar-event columns are progressively-degraded based on which
// migrations have been applied. Two independent flags track the two
// expansions; previously they were a single flag, so a missing
// `source_calendar_id` column (from the later 20260625130000
// migration) silently disabled `external_id` + `source` writes too —
// leading to runaway duplicates because the sync's dedup key
// disappeared from new inserts.
const EVENT_SELECT_BASE =
  "id, calendar_id, title, description, location, starts_at, ends_at, all_day, reminder_minutes, linked_entity, recurrence, availability, created_at";
const EVENT_SELECT_WITH_91 = `${EVENT_SELECT_BASE}, external_id, source`;
const EVENT_SELECT_FULL = `${EVENT_SELECT_WITH_91}, source_calendar_id, is_task`;
// Newest columns. Independent flags so a DB missing only one of these
// keeps every other spec-9.1 column intact.
const EVENT_SELECT_WITH_MEET = `${EVENT_SELECT_FULL}, meet_link`; // 20260703120000
const EVENT_SELECT_WITH_PARTICIPANTS = `${EVENT_SELECT_WITH_MEET}, participants`; // 20260703130000
const EVENT_SELECT_WITH_RECURRENCE = `${EVENT_SELECT_WITH_PARTICIPANTS}, recurrence_rule`; // 20260708120000
let eventSelectHasSpec91 = true;
let eventSelectHasSourceCalendar = true;
let eventSelectHasMeetLink = true;
let eventSelectHasParticipants = true;
let eventSelectHasRecurrenceRule = true;
const EVENT_SELECT = () => {
  if (eventSelectHasSourceCalendar) {
    if (!eventSelectHasMeetLink) return EVENT_SELECT_FULL;
    if (!eventSelectHasParticipants) {
      return eventSelectHasRecurrenceRule
        ? EVENT_SELECT_WITH_RECURRENCE.replace(", participants", "")
        : EVENT_SELECT_WITH_MEET;
    }
    return eventSelectHasRecurrenceRule
      ? EVENT_SELECT_WITH_RECURRENCE
      : EVENT_SELECT_WITH_PARTICIPANTS;
  }
  if (eventSelectHasSpec91) return EVENT_SELECT_WITH_91;
  return EVENT_SELECT_BASE;
};
function isMissingMeetLinkError(
  err: { message?: string } | null,
): boolean {
  if (!err?.message) return false;
  return /column\s+"?meet_link"?\s+does not exist/i.test(err.message);
}
function isMissingParticipantsError(
  err: { message?: string } | null,
): boolean {
  if (!err?.message) return false;
  return /column\s+"?participants"?\s+does not exist/i.test(err.message);
}
function isMissingRecurrenceRuleError(
  err: { message?: string } | null,
): boolean {
  if (!err?.message) return false;
  return /column\s+"?recurrence_rule"?\s+does not exist/i.test(err.message);
}
function isMissingSourceCalendarError(
  err: { message?: string } | null,
): boolean {
  if (!err?.message) return false;
  // Specifically the "column ... does not exist" error — not any
  // error that happens to MENTION the column name (e.g. an RLS
  // error like "permission denied for column source" would NOT flip
  // the flag with this check). Loose matching here was a silent
  // foot-gun: any unrelated error containing the word "source"
  // disabled `external_id` writes in the calling path, causing
  // duplicates.
  return /column\s+"?(source_calendar_id|is_task)"?\s+does not exist/i.test(
    err.message,
  );
}
function isMissingSpec91ColumnError(
  err: { message?: string } | null,
): boolean {
  if (!err?.message) return false;
  return /column\s+"?(external_id|source)"?\s+does not exist/i.test(
    err.message,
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
    externalCalendarId: r.external_calendar_id ?? null,
    createdAt: r.created_at,
  };
}

export function rowToEvent(r: EventRow): CalendarEvent {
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
    sourceCalendarId: r.source_calendar_id ?? null,
    isTask: r.is_task === true,
    meetLink: r.meet_link ?? null,
    participants: Array.isArray(r.participants)
      ? r.participants.filter((p): p is string => typeof p === "string")
      : [],
    recurrenceRule: parseCustomRecurrenceRule(r.recurrence_rule),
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
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  let res = await supabase
    .from("calendars")
    .select(CAL_SELECT())
    .eq("team_id", teamId)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });
  if (
    res.error &&
    calSelectHasExternal &&
    isMissingExternalCalendarError(res.error)
  ) {
    calSelectHasExternal = false;
    res = await supabase
      .from("calendars")
      .select(CAL_SELECT())
      .eq("team_id", teamId)
      .order("position", { ascending: true })
      .order("created_at", { ascending: true });
  }
  if (res.error || !res.data) return [];
  return (res.data as unknown as CalRow[]).map(rowToCalendar);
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
  const teamId = await getCurrentTeamId();
  const supabase = await createClient();
  // Pick a position one past the current max so new calendars land at the
  // bottom of the visible list (within the current team).
  let maxQuery = supabase
    .from("calendars")
    .select("position")
    .order("position", { ascending: false })
    .limit(1);
  maxQuery = teamId
    ? maxQuery.eq("team_id", teamId)
    : maxQuery.eq("user_id", userId);
  const { data: max } = await maxQuery;
  const nextPos = ((max?.[0]?.position as number | undefined) ?? -1) + 1;
  const insertRow: Record<string, unknown> = {
    user_id: userId,
    team_id: teamId,
    name: input.name ?? "יומן חדש",
    color: input.color ?? "#7DD3FC",
    team_label: input.teamLabel ?? "",
    is_visible: input.isVisible ?? true,
    position: input.position ?? nextPos,
  };
  if (calSelectHasExternal) {
    insertRow.external_calendar_id = input.externalCalendarId ?? null;
  }
  let res = await supabase
    .from("calendars")
    .insert(insertRow)
    .select(CAL_SELECT())
    .single();
  if (
    res.error &&
    calSelectHasExternal &&
    isMissingExternalCalendarError(res.error)
  ) {
    calSelectHasExternal = false;
    delete insertRow.external_calendar_id;
    res = await supabase
      .from("calendars")
      .insert(insertRow)
      .select(CAL_SELECT())
      .single();
  }
  if (res.error || !res.data) return { error: res.error?.message ?? "יצירה נכשלה" };
  return { data: rowToCalendar(res.data as unknown as CalRow) };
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
    .select(CAL_SELECT())
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  return { data: rowToCalendar(data as unknown as CalRow) };
}

/**
 * Recycle Bin — the calendar and every event in it move to the bin as ONE
 * entry; `binIds` restore it in one go. As before, deleting a calendar does
 * not touch Google: the events' Google copies stay where they are, and the
 * restored events come back still linked to them.
 */
export async function deleteCalendar(
  id: string,
): Promise<{ error?: string; binIds?: string[] }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const res = await moveToRecycleBin("calendar", [id]);
  if (res.movedIds.length === 0) return { error: res.error ?? "המחיקה נכשלה" };
  return { binIds: res.binIds };
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/**
 * The team's events (optionally narrowed by a PostgREST `or` filter), read
 * with the column fallbacks below.
 *
 * Spec 8 §21 — range-paged: one unpaged select is capped at PostgREST's
 * max_rows (1,000 on hosted Supabase), and a team with a synced Google
 * calendar passes that quickly — the calendar silently lost its latest
 * events. `id` breaks starts_at ties so offset paging can't skip or repeat a
 * row. A missing column fails the FIRST page, so the fallbacks still trigger
 * before any row is kept.
 */
async function readTeamEvents(
  teamId: string,
  orFilter?: string,
): Promise<CalendarEvent[]> {
  const supabase = await createClient();
  const run = (select: string) =>
    fetchAllRows<EventRow>((from, to, withCount) => {
      let q = supabase
        .from("calendar_events")
        .select(select, withCount ? { count: "exact" } : undefined)
        .eq("team_id", teamId);
      if (orFilter) q = q.or(orFilter);
      return q
        .order("starts_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<CountedPage<EventRow>>;
    });
  const failure = (r: { error: string | null }) =>
    r.error ? { message: r.error } : null;

  // Try FULL select first. Two-tier fallback: missing source_calendar_id
  // drops only that column (keeps external_id/source intact — they're
  // critical for sync dedup); missing external_id/source drops the
  // rest. Splitting these used to be a single combined flag — and a
  // missing source_calendar_id was silently disabling external_id
  // writes, causing every sync to multiply duplicates.
  let res = await run(EVENT_SELECT());
  if (
    res.error &&
    eventSelectHasParticipants &&
    isMissingParticipantsError(failure(res))
  ) {
    eventSelectHasParticipants = false;
    res = await run(EVENT_SELECT());
  }
  if (
    res.error &&
    eventSelectHasMeetLink &&
    isMissingMeetLinkError(failure(res))
  ) {
    eventSelectHasMeetLink = false;
    res = await run(EVENT_SELECT());
  }
  if (
    res.error &&
    eventSelectHasSourceCalendar &&
    isMissingSourceCalendarError(failure(res))
  ) {
    eventSelectHasSourceCalendar = false;
    res = await run(EVENT_SELECT());
  }
  if (
    res.error &&
    eventSelectHasSpec91 &&
    isMissingSpec91ColumnError(failure(res))
  ) {
    eventSelectHasSpec91 = false;
    res = await run(EVENT_SELECT_BASE);
  }
  if (res.error) return [];
  return res.rows.map(rowToEvent);
}

export async function listCalendarEvents(): Promise<CalendarEvent[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  return readTeamEvents(teamId);
}

/**
 * Spec 8 §21 — the events linked to one contact (`linked_entity` holds the
 * contact's display name, exactly as the contact drawer matches it), for the
 * drawer's meetings section. The drawer used to read the team's whole
 * calendar on every open to show these few.
 */
export async function listCalendarEventsLinkedTo(
  entity: string,
): Promise<CalendarEvent[]> {
  if (!entity.trim() || !(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  return readTeamEvents(teamId, `linked_entity.eq.${postgrestQuote(entity)}`);
}

/**
 * Spec 8 §21 — the events a single-day view can need, instead of the team's
 * whole calendar history (the assistant page read every event it had ever
 * synced to show today's handful).
 *
 * A SUPERSET of what `eventsOnDay(events, day)` returns — callers still run
 * that for the exact answer:
 *   - any event whose interval overlaps a window of `day` ±1 day (the margin
 *     absorbs the server/viewer timezone gap and the all-day rule, which
 *     compares UTC date strings), and
 *   - any recurring event that started before the window ends — a weekly
 *     meeting created last year still has an occurrence today.
 */
export async function listCalendarEventsAround(
  day: Date,
): Promise<CalendarEvent[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const from = new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate() - 1,
  ).toISOString();
  const until = new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate() + 2,
  ).toISOString();
  return readTeamEvents(
    teamId,
    `and(starts_at.lt."${until}",ends_at.gt."${from}"),` +
      `and(recurrence.neq.none,starts_at.lt."${until}")`,
  );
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
  // circuit any duplicate insert.
  //
  // The original guard used `maybeSingle()` which RAISES when more
  // than one matching row exists. Once even a single duplicate had
  // somehow landed in the table, every subsequent sync hit the
  // exception → fell through to the insert → added another copy.
  // With auto-sync firing on focus + every 30s, the same event ended
  // up multiplied 30+ times in a day.
  //
  // Fix: use `.limit(1)` on an array select so the multi-row case
  // returns the first row instead of erroring. The 20260625140000
  // migration adds a partial UNIQUE index that prevents the multi-row
  // state from re-arising; this is the application-level safety net.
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
      .order("created_at", { ascending: true })
      .limit(1);
    if (existing && existing.length > 0) {
      return { data: rowToEvent(existing[0] as unknown as EventRow) };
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
  if (eventSelectHasSourceCalendar) {
    insertRow.source_calendar_id = input.sourceCalendarId ?? null;
    insertRow.is_task = input.isTask === true;
  }
  if (eventSelectHasMeetLink) {
    insertRow.meet_link = input.meetLink ?? null;
  }
  if (eventSelectHasParticipants) {
    insertRow.participants = input.participants ?? [];
  }
  if (eventSelectHasRecurrenceRule) {
    insertRow.recurrence_rule =
      input.recurrence === "custom" ? (input.recurrenceRule ?? null) : null;
  }
  let res = await supabase
    .from("calendar_events")
    .insert(insertRow)
    .select(EVENT_SELECT())
    .single();
  // Tier -2 fallback — recurrence_rule column missing.
  if (
    res.error &&
    eventSelectHasRecurrenceRule &&
    isMissingRecurrenceRuleError(res.error)
  ) {
    eventSelectHasRecurrenceRule = false;
    delete insertRow.recurrence_rule;
    res = (await supabase
      .from("calendar_events")
      .insert(insertRow)
      .select(EVENT_SELECT())
      .single()) as unknown as typeof res;
  }
  // Tier -1 fallback — participants column missing (newest migration).
  if (
    res.error &&
    eventSelectHasParticipants &&
    isMissingParticipantsError(res.error)
  ) {
    eventSelectHasParticipants = false;
    delete insertRow.participants;
    res = (await supabase
      .from("calendar_events")
      .insert(insertRow)
      .select(EVENT_SELECT())
      .single()) as unknown as typeof res;
  }
  // Tier 0 fallback — meet_link column missing (newest migration). Drop
  // only that column and retry with the rest of the payload intact.
  if (res.error && eventSelectHasMeetLink && isMissingMeetLinkError(res.error)) {
    eventSelectHasMeetLink = false;
    delete insertRow.meet_link;
    res = (await supabase
      .from("calendar_events")
      .insert(insertRow)
      .select(EVENT_SELECT())
      .single()) as unknown as typeof res;
  }
  // Tier 1 fallback — source_calendar_id column missing. Drop ONLY
  // that column and retry. external_id + source stay in the payload
  // so the sync's dedup key is preserved.
  if (
    res.error &&
    eventSelectHasSourceCalendar &&
    isMissingSourceCalendarError(res.error)
  ) {
    eventSelectHasSourceCalendar = false;
    delete insertRow.source_calendar_id;
    delete insertRow.is_task;
    res = (await supabase
      .from("calendar_events")
      .insert(insertRow)
      .select(EVENT_SELECT())
      .single()) as unknown as typeof res;
  }
  // Tier 2 fallback — external_id / source columns missing (only
  // possible if the much older spec-9.1 migration hasn't run). Drop
  // them too.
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
  // Postgres unique-violation. The partial unique index on
  // (user_id, external_id) WHERE source='google' fires when two
  // concurrent sync calls race past the SELECT-then-INSERT guard.
  // Fetch the winner and return it instead of bubbling the error.
  if (
    res.error &&
    (res.error.code === "23505" ||
      /duplicate key|unique constraint/i.test(res.error.message)) &&
    input.externalId &&
    input.source === "google"
  ) {
    const { data: existing } = await supabase
      .from("calendar_events")
      .select(EVENT_SELECT())
      .eq("user_id", userId)
      .eq("external_id", input.externalId)
      .order("created_at", { ascending: true })
      .limit(1);
    if (existing && existing.length > 0) {
      return { data: rowToEvent(existing[0] as unknown as EventRow) };
    }
  }

  if (res.error || !res.data) {
    return { error: res.error?.message ?? "יצירה נכשלה" };
  }
  // Only user-created events count as product usage. Google-sync inserts run
  // on a timer with no human behind them, and counting them would make every
  // calendar-connected workspace look permanently active.
  if (input.source !== "google") {
    trackEventFireAndForget({
      type: "calendar_event_created",
      userId,
      teamId: await getCurrentTeamId(),
      objectType: "calendar_event",
      objectId: (res.data as unknown as EventRow).id,
    });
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
  if (patch.recurrence !== undefined) row.recurrence = patch.recurrence;
  if (patch.availability !== undefined) row.availability = patch.availability;
  if (patch.sourceCalendarId !== undefined && eventSelectHasSourceCalendar) {
    row.source_calendar_id = patch.sourceCalendarId;
  }
  if (patch.isTask !== undefined && eventSelectHasSourceCalendar) {
    row.is_task = patch.isTask === true;
  }
  if (patch.externalId !== undefined && eventSelectHasSpec91) {
    row.external_id = patch.externalId;
  }
  if (patch.source !== undefined && eventSelectHasSpec91) {
    row.source = patch.source;
  }
  if (patch.meetLink !== undefined && eventSelectHasMeetLink) {
    row.meet_link = patch.meetLink;
  }
  if (patch.participants !== undefined && eventSelectHasParticipants) {
    row.participants = patch.participants;
  }
  if (patch.recurrenceRule !== undefined && eventSelectHasRecurrenceRule) {
    row.recurrence_rule = patch.recurrenceRule;
  }
  if (
    patch.recurrence !== undefined &&
    patch.recurrence !== "custom" &&
    eventSelectHasRecurrenceRule
  ) {
    row.recurrence_rule = null;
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
    eventSelectHasRecurrenceRule &&
    isMissingRecurrenceRuleError(res.error)
  ) {
    eventSelectHasRecurrenceRule = false;
    delete row.recurrence_rule;
    res = (await supabase
      .from("calendar_events")
      .update(row)
      .eq("id", id)
      .select(EVENT_SELECT())
      .single()) as unknown as typeof res;
  }
  if (
    res.error &&
    eventSelectHasParticipants &&
    isMissingParticipantsError(res.error)
  ) {
    eventSelectHasParticipants = false;
    delete row.participants;
    res = (await supabase
      .from("calendar_events")
      .update(row)
      .eq("id", id)
      .select(EVENT_SELECT())
      .single()) as unknown as typeof res;
  }
  if (res.error && eventSelectHasMeetLink && isMissingMeetLinkError(res.error)) {
    eventSelectHasMeetLink = false;
    delete row.meet_link;
    res = (await supabase
      .from("calendar_events")
      .update(row)
      .eq("id", id)
      .select(EVENT_SELECT())
      .single()) as unknown as typeof res;
  }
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

/**
 * Recycle Bin — the event moves to the bin and can be restored for 30 days;
 * `binIds` restore it. Google is NOT touched here: the calendar view's
 * action deletes the Google copy itself and records that on the bin entry
 * (`meta.googleDeleted`), which tells the restore to re-create it.
 */
export async function deleteCalendarEvent(
  id: string,
  opts: { meta?: Record<string, unknown> } = {},
): Promise<{ error?: string; binIds?: string[] }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const res = await moveToRecycleBin("calendar_event", [id], { meta: opts.meta });
  if (res.movedIds.length === 0) return { error: res.error ?? "המחיקה נכשלה" };
  return { binIds: res.binIds };
}
