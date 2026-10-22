/**
 * Calendar days in Israel time, as exact UTC instants.
 *
 * Israel is UTC+2 in winter and UTC+3 in summer, so "a day" is not a fixed
 * UTC window: 00:00 Israel is 22:00 or 21:00 UTC the evening before, and a
 * DST-change day is 23 or 25 hours long. The admin console's date filter
 * counts UTC days; the daily funnel report needs real Israel days, hence this.
 */

export const ISRAEL_TIME_ZONE = "Asia/Jerusalem";

const dateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: ISRAEL_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The Israel calendar date (YYYY-MM-DD) at an instant. */
export function israelDate(at: Date = new Date()): string {
  return dateFmt.format(at);
}

/** Minutes Israel is ahead of UTC at an instant (120 or 180). */
function israelOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ISRAEL_TIME_ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
}

/** The UTC instant of 00:00 Israel time on a YYYY-MM-DD date. Israel's DST
 *  switches happen at 02:00 local, so midnight's offset is unambiguous. */
function israelMidnight(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d));
  // The offset must be read AT Israel midnight, not at UTC midnight (which is
  // 02:00–03:00 Israel): on the spring-forward day UTC midnight is already
  // past the 02:00 switch. So: estimate, then re-read the offset there.
  const estimate = new Date(guess.getTime() - israelOffsetMinutes(guess) * 60000);
  return new Date(guess.getTime() - israelOffsetMinutes(estimate) * 60000);
}

/** The day before a YYYY-MM-DD date. */
export function previousDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** The Israel calendar day `date` as [start, end] UTC ISO instants, both
 *  inclusive (end is 1 ms before the next Israel midnight). */
export function israelDayBounds(date: string): { fromIso: string; toIso: string } {
  const [y, m, d] = date.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  return {
    fromIso: israelMidnight(date).toISOString(),
    toIso: new Date(israelMidnight(next).getTime() - 1).toISOString(),
  };
}

export function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}
