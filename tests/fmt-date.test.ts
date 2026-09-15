import { describe, expect, it } from "vitest";
import { fmtDate, fmtDateTime } from "@/lib/dashboard-utils";

/** The he-IL "DD.MM.YYYY" text for a calendar day, zone-independent. */
const heDay = (y: number, m: number, d: number) =>
  new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("he-IL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });

describe("fmtDate — Spec 8 §23 day rule (matches the group headers)", () => {
  it("keeps the literal day of a date-only value", () => {
    expect(fmtDate("2026-09-15")).toBe(heDay(2026, 9, 15));
  });

  it("shows a timestamp's Israel day, not the UTC date it starts with", () => {
    // 22:30 UTC on 14/09 is 01:30 on 15/09 in Israel (IDT, UTC+3).
    expect(fmtDate("2026-09-14T22:30:00+00:00")).toBe(heDay(2026, 9, 15));
    expect(fmtDate("2026-09-14T12:00:00Z")).toBe(heDay(2026, 9, 14));
  });

  it("renders the placeholder for empty or invalid input", () => {
    expect(fmtDate(null)).toBe("—");
    expect(fmtDate("")).toBe("—");
    expect(fmtDate("nonsense")).toBe("—");
  });
});

describe("fmtDateTime", () => {
  it("pairs the Israel day with the Israel time", () => {
    const out = fmtDateTime("2026-09-14T22:30:00Z");
    expect(out.startsWith(heDay(2026, 9, 15))).toBe(true);
    expect(out).toContain("01:30");
  });
});
