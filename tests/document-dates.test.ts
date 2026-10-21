import { describe, expect, it } from "vitest";
import { fmtDocDateTime } from "@/lib/document-dates";

/**
 * QA BUG-008 — document timestamps (sent / signed / created) render in Israel
 * time, DST included, regardless of the machine's zone; zone-less picker
 * values (expires_at) keep their literal day and time.
 */

/** The he-IL "DD.MM.YYYY" text for a calendar day, zone-independent. */
const heDay = (y: number, m: number, d: number) =>
  new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("he-IL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });

describe("fmtDocDateTime", () => {
  it("shows a UTC timestamptz in Israel summer time (the QA case: 09:41Z → 12:41)", () => {
    expect(fmtDocDateTime("2026-10-21T09:41:00+00:00")).toBe(
      `${heDay(2026, 10, 21)} 12:41`,
    );
    expect(fmtDocDateTime("2026-10-21T09:41:00.123456+00:00")).toBe(
      `${heDay(2026, 10, 21)} 12:41`,
    );
    expect(fmtDocDateTime("2026-10-21T09:41:00Z")).toBe(
      `${heDay(2026, 10, 21)} 12:41`,
    );
  });

  it("applies winter time (UTC+2) after the DST change", () => {
    // Israel leaves DST on 25/10/2026.
    expect(fmtDocDateTime("2026-10-26T10:41:00+00:00")).toBe(
      `${heDay(2026, 10, 26)} 12:41`,
    );
    expect(fmtDocDateTime("2026-01-15T10:41:00Z")).toBe(
      `${heDay(2026, 1, 15)} 12:41`,
    );
  });

  it("rolls the DAY over with the Israel clock, not the UTC date", () => {
    // 22:30 UTC on 14/09 is 01:30 on 15/09 in Israel (IDT).
    expect(fmtDocDateTime("2026-09-14T22:30:00+00:00")).toBe(
      `${heDay(2026, 9, 15)} 01:30`,
    );
  });

  it("honours a non-UTC offset in the stored value", () => {
    expect(fmtDocDateTime("2026-10-21T12:41:00+03:00")).toBe(
      `${heDay(2026, 10, 21)} 12:41`,
    );
  });

  it("keeps zone-less picker values literal", () => {
    expect(fmtDocDateTime("2026-11-20T09:00")).toBe(`${heDay(2026, 11, 20)} 09:00`);
    expect(fmtDocDateTime("2026-11-20")).toBe(heDay(2026, 11, 20));
  });

  it("renders midnight as 00:00", () => {
    expect(fmtDocDateTime("2026-10-20T21:00:00Z")).toBe(
      `${heDay(2026, 10, 21)} 00:00`,
    );
  });

  it("returns the placeholder for empty or invalid input", () => {
    expect(fmtDocDateTime(null)).toBe("—");
    expect(fmtDocDateTime(undefined)).toBe("—");
    expect(fmtDocDateTime("")).toBe("—");
    expect(fmtDocDateTime("nonsense")).toBe("—");
  });
});
