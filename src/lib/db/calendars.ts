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
  created_at: string;
};

const CAL_SELECT =
  "id, name, color, team_label, is_visible, position, created_at";
const EVENT_SELECT =
  "id, calendar_id, title, description, location, starts_at, ends_at, all_day, reminder_minutes, linked_entity, recurrence, availability, created_at";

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
  const { data, error } = await supabase
    .from("calendar_events")
    .select(EVENT_SELECT)
    .order("starts_at", { ascending: true });
  if (error || !data) return [];
  return (data as EventRow[]).map(rowToEvent);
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
  const { data, error } = await supabase
    .from("calendar_events")
    .insert({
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
    })
    .select(EVENT_SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "יצירה נכשלה" };
  return { data: rowToEvent(data as EventRow) };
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
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("calendar_events")
    .update(row)
    .eq("id", id)
    .select(EVENT_SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  return { data: rowToEvent(data as EventRow) };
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
