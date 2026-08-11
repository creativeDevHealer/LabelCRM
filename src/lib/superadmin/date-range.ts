/**
 * §9 — the dashboard's global date filter.
 *
 * Client-safe (no server imports) so the filter control and the query layer
 * agree on exactly one definition of "this quarter".
 *
 * All ranges are inclusive on both ends and expressed as local calendar dates
 * (YYYY-MM-DD). Queries widen them to UTC instants at the boundary — see
 * `rangeBounds`.
 */

import type { DateRange, DateRangeKey, Grouping } from "@/lib/superadmin/types";

export function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDays(d: Date, n: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + n);
  return out;
}

/** Resolve a range key (plus optional custom bounds) into concrete dates. */
export function resolveRange(
  key: DateRangeKey,
  customFrom?: string,
  customTo?: string,
  now: Date = new Date(),
): DateRange {
  const today = isoDate(now);
  switch (key) {
    case "today":
      return { key, from: today, to: today };
    case "last7":
      // Inclusive of today, so 7 days total rather than 8.
      return { key, from: isoDate(addDays(now, -6)), to: today };
    case "last30":
      return { key, from: isoDate(addDays(now, -29)), to: today };
    case "this_month":
      return {
        key,
        from: isoDate(new Date(now.getFullYear(), now.getMonth(), 1)),
        to: today,
      };
    case "prev_month": {
      const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const last = new Date(now.getFullYear(), now.getMonth(), 0);
      return { key, from: isoDate(first), to: isoDate(last) };
    }
    case "this_quarter": {
      const q = Math.floor(now.getMonth() / 3);
      return {
        key,
        from: isoDate(new Date(now.getFullYear(), q * 3, 1)),
        to: today,
      };
    }
    case "custom":
      return {
        key,
        from: customFrom || isoDate(addDays(now, -29)),
        to: customTo || today,
      };
  }
}

/** The UTC instants a date range covers, for `gte` / `lte` on timestamptz. */
export function rangeBounds(range: DateRange): { fromIso: string; toIso: string } {
  return {
    fromIso: `${range.from}T00:00:00.000Z`,
    toIso: `${range.to}T23:59:59.999Z`,
  };
}

/** Whole days in the range, inclusive. Used to pick a sensible default
 *  grouping and to size the growth chart's buckets. */
export function rangeDays(range: DateRange): number {
  const ms = Date.parse(range.to) - Date.parse(range.from);
  return Math.max(1, Math.round(ms / 86_400_000) + 1);
}

/** §14 — a default grouping that keeps the chart readable at any range. */
export function defaultGrouping(range: DateRange): Grouping {
  const days = rangeDays(range);
  if (days <= 31) return "day";
  if (days <= 180) return "week";
  return "month";
}

/**
 * The bucket an instant falls into, as an ISO date.
 *
 * Weeks start on Sunday: this is an Israeli product and the working week runs
 * Sunday–Thursday, so a Monday-start week would split every business week
 * across two buckets.
 */
export function bucketKey(iso: string, grouping: Grouping): string {
  const d = new Date(iso);
  if (grouping === "day") return isoDate(d);
  if (grouping === "week") return isoDate(addDays(d, -d.getDay()));
  return isoDate(new Date(d.getFullYear(), d.getMonth(), 1));
}

/** Every bucket in the range, in order — so a chart shows empty days as zero
 *  rather than closing the gap and implying continuous activity. */
export function bucketsForRange(range: DateRange, grouping: Grouping): string[] {
  const out: string[] = [];
  const end = new Date(`${range.to}T00:00:00`);
  let cursor = new Date(`${bucketKey(`${range.from}T00:00:00`, grouping)}T00:00:00`);
  let guard = 0;
  while (cursor <= end && guard++ < 800) {
    out.push(isoDate(cursor));
    if (grouping === "day") cursor = addDays(cursor, 1);
    else if (grouping === "week") cursor = addDays(cursor, 7);
    else cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
  }
  return out;
}

/** Short Hebrew-locale axis label for a bucket. */
export function bucketLabel(iso: string, grouping: Grouping): string {
  const d = new Date(`${iso}T00:00:00`);
  if (grouping === "month") {
    return d.toLocaleDateString("he-IL", { month: "short", year: "2-digit" });
  }
  return d.toLocaleDateString("he-IL", { day: "numeric", month: "numeric" });
}

/**
 * The equally-long window immediately before `range` — the comparison basis
 * for the KPI cards' period-over-period deltas.
 */
export function previousRange(range: DateRange): DateRange {
  const days = rangeDays(range);
  const from = new Date(`${range.from}T00:00:00`);
  return {
    key: "custom",
    from: isoDate(addDays(from, -days)),
    to: isoDate(addDays(from, -1)),
  };
}
