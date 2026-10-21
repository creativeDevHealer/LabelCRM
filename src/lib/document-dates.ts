import { fmtDate } from "@/lib/dashboard-utils";
import { DISPLAY_TIME_ZONE } from "@/lib/grouping";

/**
 * QA BUG-008 — "DD.MM.YYYY HH:MM" for a document's date columns, in Israel
 * time (DISPLAY_TIME_ZONE, DST included) on every machine.
 *
 * The documents table rendered `sent_at` / `signed_at` through the shared
 * `fmtDateWithTime`, which splits the string on "T" and prints the first five
 * characters of the time part. Those columns are `timestamptz`, so Supabase
 * returns them in UTC ("2026-10-21T09:41:00+00:00") and a document sent at
 * 12:41 Israel time showed 09:41 — and, between midnight and 03:00, the UTC
 * DATE as well.
 *
 * Two kinds of value reach these columns, so both are handled:
 *   - instants that carry a zone (`sent_at`, `signed_at`, `created_at`) are
 *     converted to the Israel day and Israel clock time;
 *   - zone-less local values ("YYYY-MM-DD" / "YYYY-MM-DDTHH:MM", how the
 *     date picker stores `expires_at`) keep their literal day and time.
 *
 * A fixed zone rather than the browser's, for the same reason as `fmtDate`:
 * server-rendered and client-rendered text must be identical (hydration).
 */

const HAS_ZONE_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const HAS_TIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
const LITERAL_TIME_RE = /^\d{4}-\d{2}-\d{2}[T ](\d{2}):(\d{2})/;

const TIME_FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: DISPLAY_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const pad = (n: number) => String(n).padStart(2, "0");

/** "HH:MM" of an instant on the Israel clock. */
function israelTime(date: Date): string {
  const parts = TIME_FMT.formatToParts(date);
  const num = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  // Some engines print midnight as "24" even with h23.
  return `${pad(num("hour") % 24)}:${pad(num("minute"))}`;
}

export function fmtDocDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const s = value.trim();
  const day = fmtDate(s);
  if (day === "—") return "—";
  if (HAS_ZONE_RE.test(s) && HAS_TIME_RE.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? day : `${day} ${israelTime(d)}`;
  }
  const m = LITERAL_TIME_RE.exec(s);
  return m ? `${day} ${m[1]}:${m[2]}` : day;
}
