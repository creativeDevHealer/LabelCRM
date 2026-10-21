import { describe, expect, it } from "vitest";
import {
  displayZoneParts,
  fmtDisplayShortDate,
  fmtDisplayTime,
  greetingAt,
  storedTimeLabel,
} from "@/lib/dates/display-zone";

/**
 * QA BUG-003 — /dashboard/assistant threw hydration error #418 outside UTC
 * because the greeting, the meetings card's date and the row times were read
 * with getHours()/getDate() — the runtime's zone, which is UTC on the server
 * and the browser's zone on the client. These helpers read Israel time, so
 * the result is the same whatever zone the code runs in (the test runner's
 * included).
 */

describe("display-zone clock (Israel time)", () => {
  it("reads an instant in Israel time, not the runtime's zone", () => {
    // 22:30 UTC on 21 Oct 2026 = 01:30 on 22 Oct in Israel (IDT, UTC+3).
    const d = new Date("2026-10-21T22:30:00Z");
    expect(displayZoneParts(d)).toEqual({
      year: 2026,
      month: 10,
      day: 22,
      hour: 1,
      minute: 30,
    });
    expect(fmtDisplayTime(d)).toBe("01:30");
    expect(fmtDisplayShortDate(d)).toBe("22.10.26");
  });

  it("follows Israel winter time (UTC+2)", () => {
    expect(fmtDisplayTime(new Date("2026-12-01T07:05:00Z"))).toBe("09:05");
  });

  it("prints midnight as 00, never 24", () => {
    expect(fmtDisplayTime(new Date("2026-12-01T22:00:00Z"))).toBe("00:00");
  });

  it("picks the greeting by the Israel clock", () => {
    // 06:00 UTC = 09:00 Israel (summer): morning, even though a UTC server
    // and a New York browser would disagree on the hour.
    expect(greetingAt(new Date("2026-07-01T06:00:00Z"))).toBe("בוקר טוב");
    expect(greetingAt(new Date("2026-07-01T10:00:00Z"))).toBe("צהריים טובים");
    expect(greetingAt(new Date("2026-07-01T15:00:00Z"))).toBe("ערב טוב");
    expect(greetingAt(new Date("2026-07-01T19:30:00Z"))).toBe("לילה טוב");
  });
});

describe("storedTimeLabel", () => {
  it("reads a zone-less due date's time literally", () => {
    expect(storedTimeLabel("2026-09-15T09:30")).toBe("09:30");
    expect(storedTimeLabel("2026-09-15 18:05:00")).toBe("18:05");
  });

  it("shows no time for a date-only value (it used to print UTC midnight)", () => {
    expect(storedTimeLabel("2026-09-15")).toBe("");
    expect(storedTimeLabel(null)).toBe("");
    expect(storedTimeLabel("")).toBe("");
  });

  it("resolves a zoned instant in Israel time", () => {
    expect(storedTimeLabel("2026-09-15T06:30:00+00:00")).toBe("09:30");
    expect(storedTimeLabel("2026-09-15T06:30:00Z")).toBe("09:30");
  });
});
