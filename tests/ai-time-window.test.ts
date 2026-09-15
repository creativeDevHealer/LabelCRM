import { describe, it, expect } from "vitest";
import {
  createdWindowBounds,
  isDueWithinWeek,
  meetingRangeBounds,
  toZonedInstantIso,
  zonedDateIso,
  zonedDayStart,
} from "@/lib/ai/time-window";

/**
 * Spec 8 §4.3 — the assistant's day/week windows run on the Israel calendar.
 *
 * Every instant here is fixed and written in UTC, so the tests mean the same
 * thing on a developer laptop in any timezone and on a UTC CI runner — which
 * is exactly the gap the old `setHours(0)` code fell into on Vercel.
 */

// 01:30 Tuesday 15 Sep in Israel (IDT, UTC+3) — still Monday in UTC.
const EARLY_TUESDAY = new Date("2026-09-14T22:30:00Z");

describe("zonedDateIso", () => {
  it("returns the Israel date, not the UTC one", () => {
    expect(zonedDateIso(EARLY_TUESDAY)).toBe("2026-09-15");
  });

  it("rolls over at Israel midnight in winter (UTC+2)", () => {
    expect(zonedDateIso(new Date("2026-12-01T21:59:00Z"))).toBe("2026-12-01");
    expect(zonedDateIso(new Date("2026-12-01T22:00:00Z"))).toBe("2026-12-02");
  });
});

describe("zonedDayStart", () => {
  it("is Israel midnight in summer and in winter", () => {
    expect(zonedDayStart("2026-09-15").toISOString()).toBe(
      "2026-09-14T21:00:00.000Z",
    );
    expect(zonedDayStart("2026-12-02").toISOString()).toBe(
      "2026-12-01T22:00:00.000Z",
    );
  });
});

describe("toZonedInstantIso", () => {
  it("pins a naive wall-clock time to Israel", () => {
    expect(toZonedInstantIso("2026-09-20T14:00:00")).toBe(
      "2026-09-20T14:00:00+03:00",
    );
    expect(toZonedInstantIso("2026-12-20T14:00:00")).toBe(
      "2026-12-20T14:00:00+02:00",
    );
  });

  it("uses the offset in force at that wall time on a DST-change day", () => {
    // 01:00 on 27 Mar is before the 02:00 switch (+02); 10:00 is after (+03).
    expect(toZonedInstantIso("2026-03-27T01:00:00")).toBe(
      "2026-03-27T01:00:00+02:00",
    );
    expect(toZonedInstantIso("2026-03-27T10:00:00")).toBe(
      "2026-03-27T10:00:00+03:00",
    );
  });

  it("accepts a time without seconds", () => {
    expect(toZonedInstantIso("2026-09-20T09:30")).toBe(
      "2026-09-20T09:30:00+03:00",
    );
  });

  it("leaves values that already carry an offset alone", () => {
    expect(toZonedInstantIso("2026-09-20T14:00:00Z")).toBe(
      "2026-09-20T14:00:00Z",
    );
    expect(toZonedInstantIso("2026-09-20T14:00:00+03:00")).toBe(
      "2026-09-20T14:00:00+03:00",
    );
  });
});

describe("isDueWithinWeek", () => {
  const today = "2026-09-15";

  it("includes a task due today", () => {
    // The reported bug: `new Date("2026-09-15")` is UTC midnight, already in
    // the past by 03:00 Israel time, so today's tasks fell out of the list.
    expect(isDueWithinWeek("2026-09-15", today)).toBe(true);
  });

  it("includes the seventh day and excludes the eighth", () => {
    expect(isDueWithinWeek("2026-09-22", today)).toBe(true);
    expect(isDueWithinWeek("2026-09-23", today)).toBe(false);
  });

  it("excludes overdue and undated tasks", () => {
    expect(isDueWithinWeek("2026-09-14", today)).toBe(false);
    expect(isDueWithinWeek(null, today)).toBe(false);
    expect(isDueWithinWeek("", today)).toBe(false);
  });

  it("tolerates a timestamp-shaped due date", () => {
    expect(isDueWithinWeek("2026-09-15T00:00:00", today)).toBe(true);
  });
});

describe("meetingRangeBounds", () => {
  it("'today' is the Israel day even when UTC is still on yesterday", () => {
    const { start, end } = meetingRangeBounds("today", EARLY_TUESDAY);
    expect(new Date(start).toISOString()).toBe("2026-09-14T21:00:00.000Z");
    expect(new Date(end).toISOString()).toBe("2026-09-15T21:00:00.000Z");
  });

  it("'tomorrow' is the following Israel day", () => {
    const { start, end } = meetingRangeBounds("tomorrow", EARLY_TUESDAY);
    expect(new Date(start).toISOString()).toBe("2026-09-15T21:00:00.000Z");
    expect(new Date(end).toISOString()).toBe("2026-09-16T21:00:00.000Z");
  });

  it("follows DST: the day clocks go forward is 23 hours long", () => {
    // Israel moves to summer time at 02:00 on Friday 27 Mar 2026.
    const { start, end } = meetingRangeBounds(
      "today",
      new Date("2026-03-27T10:00:00Z"),
    );
    expect((end - start) / 3_600_000).toBe(23);
    // Midnight that day is still winter time.
    expect(new Date(start).toISOString()).toBe("2026-03-26T22:00:00.000Z");
  });

  it("follows DST: the day clocks go back is 25 hours long", () => {
    // Israel returns to winter time at 02:00 on Sunday 25 Oct 2026.
    const { start, end } = meetingRangeBounds(
      "today",
      new Date("2026-10-25T10:00:00Z"),
    );
    expect((end - start) / 3_600_000).toBe(25);
  });

  it("'upcoming' starts now, not at midnight", () => {
    const { start } = meetingRangeBounds("upcoming", EARLY_TUESDAY);
    expect(start).toBe(EARLY_TUESDAY.getTime());
  });
});

describe("createdWindowBounds", () => {
  it("'this_week' starts at Israel midnight on Sunday", () => {
    // 01:30 Sunday 13 Sep in Israel; still Saturday in UTC.
    const w = createdWindowBounds("this_week", new Date("2026-09-12T22:30:00Z"));
    expect(new Date(w!.since).toISOString()).toBe("2026-09-12T21:00:00.000Z");
    expect(w!.until).toBe(Infinity);
  });

  it("'this_week' mid-week reaches back to Sunday", () => {
    const w = createdWindowBounds("this_week", EARLY_TUESDAY);
    expect(new Date(w!.since).toISOString()).toBe("2026-09-12T21:00:00.000Z");
  });

  it("'yesterday' is bounded on both sides", () => {
    const w = createdWindowBounds("yesterday", EARLY_TUESDAY);
    expect(new Date(w!.since).toISOString()).toBe("2026-09-13T21:00:00.000Z");
    expect(new Date(w!.until).toISOString()).toBe("2026-09-14T21:00:00.000Z");
  });

  it("'this_month' starts on the 1st in Israel", () => {
    const w = createdWindowBounds(
      "this_month",
      new Date("2026-08-31T22:30:00Z"),
    );
    expect(new Date(w!.since).toISOString()).toBe("2026-08-31T21:00:00.000Z");
  });

  it("'all' has no window", () => {
    expect(createdWindowBounds("all", EARLY_TUESDAY)).toBeNull();
  });
});
