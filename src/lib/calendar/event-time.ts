/**
 * Start/end time helpers for the event dialog ("אירוע חדש" / "עריכת פגישה").
 *
 * Pure and clock-injected so they can be unit-tested. Times are "HH:MM"
 * strings on a single calendar day — the dialog edits one date plus a start
 * and an end time, so an end can never roll past 23:59.
 *
 * Wall-clock values are read in the browser's local zone, the same zone the
 * calendar grids position events in (they use Date#getHours). The dialog is
 * client-only — it mounts after a click — so this cannot cause the SSR
 * hydration mismatch DISPLAY_TIME_ZONE exists to prevent.
 */

export const DEFAULT_EVENT_DURATION_MIN = 60;
/** Default start for a picked day that isn't today. */
export const DEFAULT_DAY_START_HOUR = 9;
const LAST_MINUTE_OF_DAY = 23 * 60 + 59;

/**
 * Parse whatever a person types into a time field into "HH:MM", or null when
 * it isn't a valid time. Forgiving on purpose — the iOS numeric keypad has no
 * colon, so "1015" must work as well as "10:15":
 *   "10:15" "9:05" "09.05" "9,05" "1015" "915" "9" "14" → "10:15" "09:05" … "14:00"
 */
export function parseTimeInput(raw: string): string | null {
  const s = raw.trim().replace(/[.,\s]/g, ":");
  if (!s) return null;
  let h: number;
  let m: number;
  const colon = /^(\d{1,2}):(\d{1,2})$/.exec(s);
  if (colon) {
    h = Number(colon[1]);
    // "9:5" reads as 09:05, matching how people abbreviate.
    m = Number(colon[2]);
  } else if (/^\d{1,2}$/.test(s)) {
    h = Number(s);
    m = 0;
  } else if (/^\d{3,4}$/.test(s)) {
    // Last two digits are minutes: "915" → 9:15, "1015" → 10:15.
    h = Number(s.slice(0, -2));
    m = Number(s.slice(-2));
  } else {
    return null;
  }
  if (!Number.isInteger(h) || !Number.isInteger(m)) return null;
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return minutesToTime(h * 60 + m);
}

/** "HH:MM" → minutes since midnight, or null when malformed. */
export function timeToMinutes(t: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(t);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** Minutes since midnight → "HH:MM" (clamped into the day). */
export function minutesToTime(total: number): string {
  const clamped = Math.min(Math.max(Math.round(total), 0), LAST_MINUTE_OF_DAY);
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * New end time after the start moves from `prevStart` to `nextStart`.
 * Keeps the previous duration (so a 45-minute meeting stays 45 minutes);
 * when the previous range was empty or inverted, falls back to an hour. The
 * result is clamped to 23:59 because the dialog edits a single day — if
 * that clamp leaves end ≤ start, the dialog's submit validation still
 * refuses to save, so nothing invalid can be persisted.
 */
export function shiftEndForNewStart(
  prevStart: string,
  prevEnd: string,
  nextStart: string,
): string {
  const ns = timeToMinutes(nextStart);
  if (ns === null) return prevEnd;
  const ps = timeToMinutes(prevStart);
  const pe = timeToMinutes(prevEnd);
  const duration =
    ps !== null && pe !== null && pe > ps ? pe - ps : DEFAULT_EVENT_DURATION_MIN;
  return minutesToTime(ns + duration);
}

/** True when the range is a valid same-day range (end strictly after start). */
export function isValidTimeRange(start: string, end: string): boolean {
  const s = timeToMinutes(start);
  const e = timeToMinutes(end);
  return s !== null && e !== null && e > s;
}

/**
 * Default start for a NEW event, from the date the caller seeded the dialog
 * with. Callers seed three kinds of value:
 *   - a clicked time slot (week/day grid) → kept as is;
 *   - a bare day at 00:00 (month-grid click, the "יצירת אירוע" buttons) →
 *     today gets the next full hour, any other day gets 09:00;
 *   - "now" with arbitrary minutes/seconds → the next full hour.
 * Previously every bare-day seed opened the dialog at 00:00–01:00.
 */
export function defaultEventStart(seed: Date, now: Date = new Date()): Date {
  const isMidnight =
    seed.getHours() === 0 &&
    seed.getMinutes() === 0 &&
    seed.getSeconds() === 0 &&
    seed.getMilliseconds() === 0;
  const onSlot =
    seed.getSeconds() === 0 &&
    seed.getMilliseconds() === 0 &&
    seed.getMinutes() % 15 === 0;

  if (!isMidnight) {
    if (onSlot) return new Date(seed);
    return nextFullHourSameDay(seed);
  }

  const sameDay =
    seed.getFullYear() === now.getFullYear() &&
    seed.getMonth() === now.getMonth() &&
    seed.getDate() === now.getDate();
  if (sameDay) return nextFullHourSameDay(now);
  const d = new Date(seed);
  d.setHours(DEFAULT_DAY_START_HOUR, 0, 0, 0);
  return d;
}

/** Next full hour on the same calendar day; 23:00 when that would wrap. */
function nextFullHourSameDay(d: Date): Date {
  const out = new Date(d);
  const nextHour = d.getHours() + 1;
  out.setHours(Math.min(nextHour, 23), 0, 0, 0);
  return out;
}
