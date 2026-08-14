import { describe, expect, it } from "vitest";
import { formatRangePill } from "@/lib/dates/range-pill";

/**
 * Client report (2026-08-14): the three-year range rendered on the picker's
 * trigger as "15/08 - 14/08" — a label that reads as a one-day range running
 * backwards.
 *
 * Both range pickers formatted this as bare DD/MM, which was unambiguous only
 * while the longest range was a quarter. The year is not decoration once ranges
 * can span years; without it the label actively misinforms.
 */

const TODAY = new Date(2026, 7, 14); // 2026-08-14

describe("formatRangePill", () => {
  it("shows the year on a range that spans years", () => {
    // The reported case.
    expect(formatRangePill("2023-08-15", "2026-08-14", TODAY)).toBe(
      "15/08/23 - 14/08/26",
    );
  });

  it("stays compact when both ends are in the current year", () => {
    // The common case — a preset like "30 days" — must not get longer.
    expect(formatRangePill("2026-07-16", "2026-08-14", TODAY)).toBe(
      "16/07 - 14/08",
    );
  });

  it("shows the year for a past year, even when the range sits inside it", () => {
    // "01/01 - 31/12" on its own is indistinguishable from this year.
    expect(formatRangePill("2025-01-01", "2025-12-31", TODAY)).toBe(
      "01/01/25 - 31/12/25",
    );
  });

  it("shows the year when only one end has left the current year", () => {
    expect(formatRangePill("2025-12-30", "2026-01-02", TODAY)).toBe(
      "30/12/25 - 02/01/26",
    );
  });

  it("keeps both halves symmetric — never one end with a year and one without", () => {
    const out = formatRangePill("2025-12-30", "2026-01-02", TODAY);
    const [left, right] = out.split(" - ");
    expect(left.split("/")).toHaveLength(right.split("/").length);
  });

  it("handles a single-day range", () => {
    expect(formatRangePill("2026-08-14", "2026-08-14", TODAY)).toBe(
      "14/08 - 14/08",
    );
  });
});
