import { DISPLAY_TIME_ZONE } from "@/lib/grouping";

/**
 * Clock readings in Label's FIXED display zone (Israel), for anything a page
 * renders from "now" or from a stored instant.
 *
 * WHY THIS EXISTS
 * `Date#getHours()` / `getDate()` read the RUNTIME's zone: UTC on the server,
 * the browser's zone on the client. Any text built from them — a greeting, a
 * "today" date, a meeting's start time — therefore rendered differently on the
 * two sides for every visitor outside UTC, and React threw hydration error
 * #418 (QA BUG-003, /dashboard/assistant). Reading the clock in one named zone
 * makes the server HTML and the first client render identical.
 *
 * Pure and client-safe.
 */

const PARTS_FMT = new Intl.DateTimeFormat("en-US", {
  timeZone: DISPLAY_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export type DisplayZoneParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

/** The wall-clock reading of `date` in Israel time. */
export function displayZoneParts(date: Date): DisplayZoneParts {
  const parts = PARTS_FMT.formatToParts(date);
  const num = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: num("year"),
    month: num("month"),
    day: num("day"),
    // Some engines still print midnight as "24" even with h23.
    hour: num("hour") % 24,
    minute: num("minute"),
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "HH:MM" of an instant, in Israel time. */
export function fmtDisplayTime(date: Date): string {
  const { hour, minute } = displayZoneParts(date);
  return `${pad(hour)}:${pad(minute)}`;
}

/** "DD.MM.YY" of an instant, in Israel time. */
export function fmtDisplayShortDate(date: Date): string {
  const { year, month, day } = displayZoneParts(date);
  return `${pad(day)}.${pad(month)}.${String(year).slice(2)}`;
}

/** Time-of-day greeting for an instant, by the Israel clock. */
export function greetingAt(date: Date): string {
  const { hour } = displayZoneParts(date);
  if (hour < 12) return "בוקר טוב";
  if (hour < 17) return "צהריים טובים";
  if (hour < 21) return "ערב טוב";
  return "לילה טוב";
}

const LITERAL_TIME_RE = /^\d{4}-\d{2}-\d{2}[T ](\d{2}):(\d{2})/;
const HAS_ZONE_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/**
 * "HH:MM" of a stored date value, or "" when it carries no time.
 *
 * Task due dates are zone-less text — "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM", as
 * the pickers store them — so their time is read literally rather than
 * through `new Date()`, which treats a date-only string as UTC midnight (and
 * showed it as "03:00" in Israel, "20:00" in New York, "00:00" on the
 * server). Values that do carry a zone resolve in Israel time.
 */
export function storedTimeLabel(value: string | null | undefined): string {
  if (!value) return "";
  const s = value.trim();
  if (HAS_ZONE_RE.test(s) && s.includes("T")) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? "" : fmtDisplayTime(d);
  }
  const m = LITERAL_TIME_RE.exec(s);
  return m ? `${m[1]}:${m[2]}` : "";
}
