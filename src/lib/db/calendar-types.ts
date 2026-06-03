/** Client-safe calendar + event types (no server imports). */

export type Calendar = {
  id: string;
  name: string;
  /** Hex color used for the chip / mini-list swatch. */
  color: string;
  teamLabel: string;
  isVisible: boolean;
  position: number;
  createdAt: string;
};

export type CalendarInput = {
  name?: string;
  color?: string;
  teamLabel?: string;
  isVisible?: boolean;
  position?: number;
};

export type CalendarEvent = {
  id: string;
  calendarId: string;
  title: string;
  description: string;
  location: string;
  /** ISO with timezone. */
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  reminderMinutes: number;
  linkedEntity: string;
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
  { value: "daily", label: "כל יום" },
  { value: "weekly", label: "כל שבוע" },
  { value: "monthly", label: "כל חודש" },
  { value: "yearly", label: "כל שנה" },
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

/** Return all events that fall on `day` — i.e. their date range overlaps
 *  with the [startOfDay, endOfDay) interval. */
export function eventsOnDay(
  events: CalendarEvent[],
  day: Date,
): CalendarEvent[] {
  const dayStart = startOfDay(day).getTime();
  const dayEnd = addDays(startOfDay(day), 1).getTime();
  return events.filter((e) => {
    const s = new Date(e.startsAt).getTime();
    const en = new Date(e.endsAt).getTime();
    return s < dayEnd && en > dayStart;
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
