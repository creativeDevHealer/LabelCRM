import { describe, expect, it } from "vitest";
import {
  bucketKey,
  bucketLabel,
  bucketsForRange,
  defaultGrouping,
  previousRange,
  rangeBounds,
  rangeDays,
  resolveRange,
} from "@/lib/superadmin/date-range";

/**
 * Super Admin §9 — the global date filter.
 *
 * Every KPI, chart and revenue figure in the console is scoped by these
 * functions, so an off-by-one here silently shifts every number on the
 * dashboard rather than failing visibly.
 *
 * A fixed clock is used throughout: Wednesday 2026-08-12, mid-August, Q3.
 */
const NOW = new Date(2026, 7, 12, 15, 30); // months are 0-indexed → August

describe("resolveRange", () => {
  it("scopes 'today' to a single day", () => {
    const r = resolveRange("today", undefined, undefined, NOW);
    expect(r.from).toBe("2026-08-12");
    expect(r.to).toBe("2026-08-12");
  });

  it("makes 'last 7 days' seven days INCLUDING today, not eight", () => {
    const r = resolveRange("last7", undefined, undefined, NOW);
    expect(r.from).toBe("2026-08-06");
    expect(r.to).toBe("2026-08-12");
    expect(rangeDays(r)).toBe(7);
  });

  it("makes 'last 30 days' thirty days inclusive", () => {
    const r = resolveRange("last30", undefined, undefined, NOW);
    expect(rangeDays(r)).toBe(30);
    expect(r.from).toBe("2026-07-14");
  });

  it("runs 'this month' from the 1st to today, not to month end", () => {
    const r = resolveRange("this_month", undefined, undefined, NOW);
    expect(r.from).toBe("2026-08-01");
    expect(r.to).toBe("2026-08-12");
  });

  it("covers the whole of the previous month", () => {
    const r = resolveRange("prev_month", undefined, undefined, NOW);
    expect(r.from).toBe("2026-07-01");
    expect(r.to).toBe("2026-07-31");
  });

  it("starts the quarter at the correct month", () => {
    // August is in Q3, which starts in July.
    const r = resolveRange("this_quarter", undefined, undefined, NOW);
    expect(r.from).toBe("2026-07-01");

    const q1 = resolveRange(
      "this_quarter",
      undefined,
      undefined,
      new Date(2026, 1, 20),
    );
    expect(q1.from).toBe("2026-01-01");
  });

  it("runs 'this year' from January 1st to today", () => {
    const r = resolveRange("this_year", undefined, undefined, NOW);
    expect(r.from).toBe("2026-01-01");
    expect(r.to).toBe("2026-08-12");
  });

  it("makes 'last 12 months' a rolling year inclusive of today", () => {
    // Not snapped to month boundaries: the window should read "a year up to
    // today" whichever day it is opened on.
    const r = resolveRange("last12m", undefined, undefined, NOW);
    expect(r.from).toBe("2025-08-13");
    expect(r.to).toBe("2026-08-12");
    expect(rangeDays(r)).toBe(365);
  });

  it("counts 366 days for 'last 12 months' across a leap day", () => {
    // 2024 is a leap year; a window ending 2024-08-12 contains 2024-02-29.
    const r = resolveRange("last12m", undefined, undefined, new Date(2024, 7, 12));
    expect(r.from).toBe("2023-08-13");
    expect(rangeDays(r)).toBe(366);
  });

  it("groups a twelve-month range by month rather than by day", () => {
    // 365 daily buckets would be unreadable and would blow past the chart's
    // bucket guard on a longer custom range.
    const r = resolveRange("last12m", undefined, undefined, NOW);
    expect(defaultGrouping(r)).toBe("month");
    expect(bucketsForRange(r, "month")).toHaveLength(13);
  });

  it("makes 'last 3 years' a rolling three-year window", () => {
    const r = resolveRange("last3y", undefined, undefined, NOW);
    expect(r.from).toBe("2023-08-13");
    expect(r.to).toBe("2026-08-12");
  });

  it("falls back to 30 days for a range key that isn't real", () => {
    // The key comes straight off the query string, so `?range=whatever` is
    // reachable by anyone. It must not return undefined and crash the page.
    const r = resolveRange(
      "nonsense" as never,
      undefined,
      undefined,
      NOW,
    );
    expect(r.from).toBe("2026-07-14");
    expect(rangeDays(r)).toBe(30);
  });

  it("honours explicit custom bounds", () => {
    const r = resolveRange("custom", "2026-03-01", "2026-03-15", NOW);
    expect(r.from).toBe("2026-03-01");
    expect(r.to).toBe("2026-03-15");
  });

  it("falls back to a sensible window when custom bounds are missing", () => {
    const r = resolveRange("custom", undefined, undefined, NOW);
    expect(rangeDays(r)).toBe(30);
  });
});

describe("rangeBounds", () => {
  it("covers the full final day so same-day events are not dropped", () => {
    const r = resolveRange("today", undefined, undefined, NOW);
    const { fromIso, toIso } = rangeBounds(r);
    expect(fromIso).toBe("2026-08-12T00:00:00.000Z");
    // The common bug is `toIso` landing at midnight, which excludes every
    // event that happened during the day being reported on.
    expect(toIso).toBe("2026-08-12T23:59:59.999Z");
  });
});

describe("defaultGrouping", () => {
  it("keeps short ranges daily and long ranges coarse", () => {
    expect(defaultGrouping(resolveRange("last7", undefined, undefined, NOW))).toBe(
      "day",
    );
    expect(
      defaultGrouping(resolveRange("last30", undefined, undefined, NOW)),
    ).toBe("day");
    expect(
      defaultGrouping(resolveRange("custom", "2026-01-01", "2026-05-01", NOW)),
    ).toBe("week");
    expect(
      defaultGrouping(resolveRange("custom", "2024-01-01", "2026-01-01", NOW)),
    ).toBe("month");
  });

  it("keeps three years monthly — coarser would throw away detail", () => {
    // ~37 points on a chart that labels only its endpoints is still legible,
    // and far more informative than four year-points. `year` is a grouping the
    // admin chooses, not one they get handed at three years.
    expect(
      defaultGrouping(resolveRange("last3y", undefined, undefined, NOW)),
    ).toBe("month");
  });

  it("goes yearly beyond what any preset offers", () => {
    expect(
      defaultGrouping(resolveRange("custom", "2018-01-01", "2026-01-01", NOW)),
    ).toBe("year");
  });
});

describe("bucketKey", () => {
  it("snaps weeks to Sunday, matching the Israeli working week", () => {
    // 2026-08-12 is a Wednesday; the Sunday before it is the 9th.
    expect(bucketKey("2026-08-12T10:00:00", "week")).toBe("2026-08-09");
    expect(bucketKey("2026-08-09T00:30:00", "week")).toBe("2026-08-09");
  });

  it("snaps months to the 1st", () => {
    expect(bucketKey("2026-08-31T23:00:00", "month")).toBe("2026-08-01");
  });

  it("snaps years to January 1st", () => {
    expect(bucketKey("2026-12-31T23:00:00", "year")).toBe("2026-01-01");
    expect(bucketKey("2026-01-01T00:00:00", "year")).toBe("2026-01-01");
  });
});

describe("bucketLabel", () => {
  it("labels a year bucket with the year alone", () => {
    // "אוג׳ 26" on a yearly axis would imply the point covers August only.
    expect(bucketLabel("2026-01-01", "year")).toBe("2026");
  });
});

describe("bucketsForRange", () => {
  it("emits every day so empty days render as zero rather than closing gaps", () => {
    const r = resolveRange("custom", "2026-08-01", "2026-08-05", NOW);
    expect(bucketsForRange(r, "day")).toEqual([
      "2026-08-01",
      "2026-08-02",
      "2026-08-03",
      "2026-08-04",
      "2026-08-05",
    ]);
  });

  it("emits one bucket per calendar year the range touches", () => {
    const r = resolveRange("last3y", undefined, undefined, NOW);
    // 2023-08-13 → 2026-08-12 spans four calendar years, partial at both ends.
    expect(bucketsForRange(r, "year")).toEqual([
      "2023-01-01",
      "2024-01-01",
      "2025-01-01",
      "2026-01-01",
    ]);
  });

  it("does not truncate the longest range the UI can request", () => {
    // The runaway guard used to sit at 800, below the ~1096 buckets a 3-year
    // range produces at daily grouping — which would have drawn a chart that
    // looked complete but silently stopped a year early.
    const r = resolveRange("last3y", undefined, undefined, NOW);
    expect(bucketsForRange(r, "day")).toHaveLength(rangeDays(r));
  });

  it("emits one bucket per month across a year boundary", () => {
    const r = resolveRange("custom", "2025-11-15", "2026-02-03", NOW);
    expect(bucketsForRange(r, "month")).toEqual([
      "2025-11-01",
      "2025-12-01",
      "2026-01-01",
      "2026-02-01",
    ]);
  });
});

describe("previousRange", () => {
  it("returns an equally long window ending the day before", () => {
    const r = resolveRange("last7", undefined, undefined, NOW);
    const prev = previousRange(r);
    expect(prev.to).toBe("2026-08-05");
    expect(prev.from).toBe("2026-07-30");
    expect(rangeDays(prev)).toBe(rangeDays(r));
  });
});
