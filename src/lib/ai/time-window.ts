/**
 * Day and week windows for the assistant's tools — Spec 8 §4.3.
 *
 * Every window is computed on the ISRAEL calendar, never the server's. The
 * server runs on Vercel in UTC, so "today" built from `setHours(0)` started at
 * 02:00/03:00 Israel time: tasks due today vanished from "this week" after that
 * hour, meetings at 01:00 were filed under yesterday, and the overnight
 * Facebook lead import landed outside "this week" on Sunday morning.
 *
 * Pure (no I/O) so the boundaries are pinned by tests at fixed instants rather
 * than by whatever timezone the test machine happens to be in.
 */

import { shiftDateByDays } from "@/lib/google-calendar/event-mapper";

/** The workspace calendar. The product is Israel-only; if that ever changes
 *  this becomes a per-team setting, and it is the only line to touch. */
export const ASSISTANT_TIME_ZONE = "Asia/Jerusalem";

const PARTS_FMT = new Intl.DateTimeFormat("en-US", {
  timeZone: ASSISTANT_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** Israel wall-clock fields of an instant. */
function zonedParts(at: Date) {
  const parts = PARTS_FMT.formatToParts(at);
  const pick = (t: string) =>
    Number(parts.find((p) => p.type === t)?.value ?? "0");
  return {
    year: pick("year"),
    month: pick("month"),
    day: pick("day"),
    hour: pick("hour"),
    minute: pick("minute"),
    second: pick("second"),
  };
}

/** Israel's UTC offset at an instant, in minutes (120 or 180). */
function offsetMinutesAt(utcMs: number): number {
  const p = zonedParts(new Date(utcMs));
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

/**
 * The instant an Israel wall-clock time happens.
 *
 * Two passes, deliberately. The one-pass version (event-mapper's
 * `ensureAbsoluteIso`) reads the offset at the wall time taken as UTC — which
 * on a DST-change day is already past the 02:00 switch, so it put midnight on
 * 27 Mar at +03:00 instead of +02:00 and made that day 24 hours long.
 * Re-reading the offset at the first guess lands on the right side.
 */
function wallTimeToUtcMs(
  y: number,
  mo: number,
  d: number,
  h = 0,
  mi = 0,
  s = 0,
): number {
  const naive = Date.UTC(y, mo - 1, d, h, mi, s);
  const guess = naive - offsetMinutesAt(naive) * 60000;
  return naive - offsetMinutesAt(guess) * 60000;
}

/** `YYYY-MM-DD` of `at` on the Israel calendar. */
export function zonedDateIso(at: Date = new Date()): string {
  const p = zonedParts(at);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** The instant Israel's midnight begins on `dateIso`. Israel's DST switches
 *  at 02:00, so midnight always exists and is never ambiguous. */
export function zonedDayStart(dateIso: string): Date {
  const [y, m, d] = dateIso.split("-").map(Number);
  return new Date(wallTimeToUtcMs(y, m ?? 1, d ?? 1));
}

/** 0 = Sunday … 6 = Saturday, for a calendar date (no timezone involved). */
function weekdayOf(dateIso: string): number {
  const [y, m, d] = dateIso.split("-").map(Number);
  return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1)).getUTCDay();
}

/**
 * A naive wall-clock datetime from the model ("2026-06-15T14:00:00") pinned to
 * Israel time. The column is `timestamptz`, and Postgres reads an offset-less
 * value as UTC — so without this a meeting booked for 14:00 showed at 17:00.
 * Values that already carry `Z` or an offset pass through untouched.
 */
export function toZonedInstantIso(dateTime: string): string {
  const value = dateTime.trim();
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(value)) return value;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(
    value,
  );
  // Unparseable: hand it on untouched and let the DAL reject it, rather than
  // inventing a time.
  if (!m) return value;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  const utcMs = wallTimeToUtcMs(y, mo, d, h || 0, mi || 0, s || 0);
  const offset = offsetMinutesAt(utcMs);
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  const wall = `${m[1]}-${m[2]}-${m[3]}T${m[4] ?? "00"}:${m[5] ?? "00"}:${m[6] ?? "00"}`;
  return `${wall}${sign}${hh}:${mm}`;
}

/**
 * Does a task due on `dueDate` fall in "this week" — today through the next
 * seven days, inclusive?
 *
 * Compared as calendar-date strings. `due_date` is a `date`, and turning it
 * into `new Date("YYYY-MM-DD")` yields UTC midnight, which in Israel is
 * already 02:00/03:00 — after that hour every task due TODAY compared as
 * "in the past" and dropped out of the user's upcoming list.
 */
export function isDueWithinWeek(
  dueDate: string | null | undefined,
  todayIso: string,
): boolean {
  if (!dueDate) return false;
  const due = dueDate.slice(0, 10);
  return due >= todayIso && due <= shiftDateByDays(todayIso, 7);
}

/** [start, end) instants for `meetings_list`'s ranges, on the Israel day. */
export function meetingRangeBounds(
  range: string,
  now: Date = new Date(),
): { start: number; end: number } {
  const today = zonedDateIso(now);
  const dayStart = (offset: number) =>
    zonedDayStart(shiftDateByDays(today, offset)).getTime();
  switch (range) {
    case "today":
      return { start: dayStart(0), end: dayStart(1) };
    case "tomorrow":
      return { start: dayStart(1), end: dayStart(2) };
    case "this_week":
      return { start: dayStart(0), end: dayStart(7) };
    case "upcoming":
      // From this moment, not from midnight: a meeting that already ended
      // this morning is not "upcoming".
      return { start: now.getTime(), end: now.getTime() + 7 * 86_400_000 };
    default:
      return { start: -Infinity, end: Infinity };
  }
}

/**
 * [since, until) instants for `contacts_list`'s `created` filter. `since` is
 * null for "all". The week starts on Sunday, as it does in Israel.
 */
export function createdWindowBounds(
  window: string,
  now: Date = new Date(),
): { since: number; until: number } | null {
  const today = zonedDateIso(now);
  const dayStart = (dateIso: string) => zonedDayStart(dateIso).getTime();
  switch (window) {
    case "today":
      return { since: dayStart(today), until: Infinity };
    case "yesterday":
      // The only bounded window — the rest run up to now.
      return {
        since: dayStart(shiftDateByDays(today, -1)),
        until: dayStart(today),
      };
    case "this_week":
      return {
        since: dayStart(shiftDateByDays(today, -weekdayOf(today))),
        until: Infinity,
      };
    case "this_month":
      return { since: dayStart(`${today.slice(0, 7)}-01`), until: Infinity };
    default:
      return null;
  }
}
