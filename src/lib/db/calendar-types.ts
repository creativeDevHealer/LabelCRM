import type { CustomRecurrenceRule } from "@/lib/reminders/occurrence";
import { nextOccurrenceAtOrAfter } from "@/lib/reminders/occurrence";

export type { CustomRecurrenceRule } from "@/lib/reminders/occurrence";

export type Calendar = {
  id: string;
  name: string;
  /** Hex color used for the chip / mini-list swatch. */
  color: string;
  teamLabel: string;
  isVisible: boolean;
  position: number;
  /** When non-null, this CRM calendar is a mirror of the Google
   *  calendar with this id. Set by the Google Calendar sync; used
   *  to (a) match Google → CRM by stable id, (b) reconcile
   *  deletions when a Google calendar disappears, (c) wipe Google
   *  mirrors on disconnect without touching CRM-native calendars. */
  externalCalendarId: string | null;
  createdAt: string;
};

export type CalendarInput = {
  name?: string;
  color?: string;
  teamLabel?: string;
  isVisible?: boolean;
  position?: number;
  externalCalendarId?: string | null;
};

/** Whether an event blocks the user's time. "busy" is the default — the
 *  historic implicit behavior. "free" leaves the slot open so an event
 *  can co-exist with other scheduled work (vacation reminder, out-of-
 *  office banner, etc). */
export type EventAvailability = "busy" | "free";

export const EVENT_AVAILABILITY_OPTIONS: {
  value: EventAvailability;
  label: string;
}[] = [
  { value: "busy", label: "תפוס" },
  { value: "free", label: "פנוי" },
];

export type CalendarEvent = {
  id: string;
  calendarId: string;
  title: string;
  description: string;
  location: string;
  /** ISO with timezone. For recurring events this is the FIRST occurrence;
   *  subsequent occurrences are derived by `eventsOnDay`. */
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  reminderMinutes: number;
  linkedEntity: string;
  /** Repeat pattern. "none" = no recurrence (default). */
  recurrence: RecurrencePreset;
  /** When recurrence is "custom", the rule payload from the editor. */
  recurrenceRule: CustomRecurrenceRule | null;
  /** Busy / Free indicator. Defaults to "busy" on legacy rows. */
  availability: EventAvailability;
  /** Spec 9.1 — provider event id (Google's eventId) when this row
   *  mirrors an external event. Null for events created locally. */
  externalId: string | null;
  /** Spec 9.1 — origin marker. "local" = made in CRM. "google" =
   *  mirrored from Google Calendar. Drives the disconnect cleanup. */
  source: "local" | "google";
  /** When `source === "google"`, the id of the source Google calendar
   *  this event was pulled from (e.g. "primary", "abc@group.calendar.
   *  google.com"). Lets the sync reconcile deletions per-calendar —
   *  after a full pull we can sweep CRM rows that came from THIS
   *  Google calendar but aren't in the response anymore. Nullable;
   *  legacy rows synced before this column was added leave it NULL. */
  sourceCalendarId: string | null;
  /** True when this row mirrors a Google Task (not a Calendar event).
   *  Tasks come from the separate Tasks API and render with a circle
   *  (○) icon prefix in the grid to match Google's visual treatment. */
  isTask: boolean;
  /** Real Google Meet conference URL (Google's `hangoutLink`). Populated
   *  only when the event was created / updated with a Meet room requested
   *  and Google Calendar is connected — Google provisions the room and
   *  returns the link. Null for events without a Meet conference. */
  meetLink: string | null;
  /** Attendee names / emails, persisted from the dialog's chip picker.
   *  Empty array for events with no explicit participants. */
  participants: string[];
  createdAt: string;
};

export type CalendarEventInput = {
  calendarId?: string;
  title?: string;
  description?: string;
  location?: string;
  startsAt?: string;
  endsAt?: string;
  allDay?: boolean;
  reminderMinutes?: number;
  linkedEntity?: string;
  recurrence?: RecurrencePreset;
  recurrenceRule?: CustomRecurrenceRule | null;
  availability?: EventAvailability;
  externalId?: string | null;
  source?: "local" | "google";
  sourceCalendarId?: string | null;
  isTask?: boolean;
  meetLink?: string | null;
  participants?: string[];
};

/** Palette offered by the calendar-create dialog's color swatch row. Order
 *  + values mirror the design (sky / pink / lavender / mint / peach / blue /
 *  coral / lime / fuchsia / dark-blue). */
export const CALENDAR_COLOR_PALETTE: string[] = [
  "#7DD3FC",
  "#F472B6",
  "#E0E7FF",
  "#A7F3D0",
  "#FED7AA",
  "#93C5FD",
  "#FCA5A5",
  "#A6E22D",
  "#F0ABFC",
  "#3B82F6",
];

/** Common reminder-lead-time presets (minutes). 0 means "no reminder". */
export const REMINDER_PRESETS: { value: number; label: string }[] = [
  { value: 0, label: "ללא התראה" },
  { value: 5, label: "5 דקות לפני" },
  { value: 10, label: "10 דקות לפני" },
  { value: 15, label: "15 דקות לפני" },
  { value: 30, label: "30 דקות לפני" },
  { value: 60, label: "שעה לפני" },
  { value: 1440, label: "יום לפני" },
];

/** Recurrence presets. Custom rule editing comes in a later iteration. */
export const RECURRENCE_PRESETS = [
  { value: "none", label: "ללא חזרה" },
  { value: "daily", label: "יומי" },
  { value: "weekly", label: "שבועי" },
  { value: "monthly", label: "חודשי" },
  { value: "yearly", label: "שנתי" },
  { value: "custom", label: "מותאם אישית" },
] as const;

export type RecurrencePreset = (typeof RECURRENCE_PRESETS)[number]["value"];

/* =========================================================================
 * View helpers
 * ======================================================================= */

export type CalendarView = "month" | "week" | "day";

/** Hebrew weekday names, RTL-natural order (Sun → Sat). */
export const WEEKDAYS_HE = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

/** Short two-letter Hebrew weekday names for the mini-calendar header. */
export const WEEKDAYS_HE_SHORT = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];

/** Hebrew month names, January-first to match `Date.getMonth()`. */
export const MONTHS_HE = [
  "ינואר",
  "פברואר",
  "מרץ",
  "אפריל",
  "מאי",
  "יוני",
  "יולי",
  "אוגוסט",
  "ספטמבר",
  "אוקטובר",
  "נובמבר",
  "דצמבר",
];

/** Returns true iff two Date instances fall on the same calendar day. */
export function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** Start-of-day for a given date (mutates a clone — input is preserved). */
export function startOfDay(d: Date): Date {
  const c = new Date(d);
  c.setHours(0, 0, 0, 0);
  return c;
}

/** Add `n` days to a date, returning a new instance. */
export function addDays(d: Date, n: number): Date {
  const c = new Date(d);
  c.setDate(c.getDate() + n);
  return c;
}

/** Sunday (0) is start-of-week in the design. Returns the Sunday on or
 *  before the given date. */
export function startOfWeek(d: Date): Date {
  const c = startOfDay(d);
  c.setDate(c.getDate() - c.getDay());
  return c;
}

/** Generate the 42-cell month grid (6 rows × 7 days) starting from the
 *  Sunday on or before the first of the given month. */
export function monthGridDays(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const start = startOfWeek(first);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/** Return all events that fall on `day`. A non-recurring event hits when
 *  its literal `[startsAt, endsAt)` interval overlaps the day. A
 *  recurring event hits when the day matches its recurrence pattern from
 *  the first occurrence onwards:
 *    - daily   → every day from the first occurrence's day forward
 *    - weekly  → same day-of-week from the first occurrence forward
 *    - monthly → same day-of-month (clamped to month length) from the
 *                first occurrence forward
 *    - yearly  → same month + day-of-month from the first occurrence
 *                forward
 *    - custom  → falls back to the literal interval (custom rule editing
 *                is a follow-up; once the rule shape is decided, expand
 *                the match here)
 *  Recurrence has no end-date concept yet; events recur indefinitely.
 */
export function eventsOnDay(
  events: CalendarEvent[],
  day: Date,
): CalendarEvent[] {
  const dayStart = startOfDay(day);
  const dayStartMs = dayStart.getTime();
  const dayEndMs = addDays(dayStart, 1).getTime();
  return events.filter((e) => {
    const first = new Date(e.startsAt);
    const firstDay = startOfDay(first);
    // Pre-rule: a recurrence never produces an occurrence before its
    // first instance, regardless of pattern.
    if (e.recurrence !== "none" && dayStart.getTime() < firstDay.getTime()) {
      return false;
    }
    switch (e.recurrence) {
      case "daily":
        return true;
      case "weekly":
        return day.getDay() === first.getDay();
      case "monthly": {
        // Clamp the day-of-month to the queried month's last day so a
        // 31st-of-month event still surfaces in shorter months on their
        // last day. Without this clamp Feb / 30-day months would skip.
        const targetDom = first.getDate();
        const monthLen = new Date(
          day.getFullYear(),
          day.getMonth() + 1,
          0,
        ).getDate();
        return day.getDate() === Math.min(targetDom, monthLen);
      }
      case "yearly":
        return (
          day.getDate() === first.getDate() &&
          day.getMonth() === first.getMonth()
        );
      case "custom": {
        const rule = e.recurrenceRule;
        if (!rule) return false;
        const occ = nextOccurrenceAtOrAfter(
          e.startsAt,
          "custom",
          dayStartMs,
          rule,
        );
        return occ != null && occ < dayEndMs;
      }
      case "none":
      default: {
        if (e.allDay) {
          // All-day events: compare DATE strings, not timestamps.
          // Storing an all-day event as `2026-06-25T00:00:00` /
          // `2026-06-25T23:59:59` then displaying in Israel (UTC+3)
          // would make the event stretch from 03:00 on the 25th to
          // 02:59 on the 26th in local time — so the overlap check
          // says it's on the 26th too. Slicing the date portion off
          // the raw ISO string sidesteps that timezone shift; we
          // also pull the date from `day` via local components so
          // the comparison stays in the user's calendar reality.
          const startStr = e.startsAt.slice(0, 10);
          const endStr = e.endsAt.slice(0, 10);
          const dayStr = `${day.getFullYear()}-${String(
            day.getMonth() + 1,
          ).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
          return dayStr >= startStr && dayStr <= endStr;
        }
        const s = first.getTime();
        const en = new Date(e.endsAt).getTime();
        return s < dayEndMs && en > dayStartMs;
      }
    }
  });
}

/** Render an event's HH:MM start label for chip display. */
export function eventTimeLabel(e: CalendarEvent): string {
  if (e.allDay) return "";
  const d = new Date(e.startsAt);
  return `${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes(),
  ).padStart(2, "0")}`;
}
