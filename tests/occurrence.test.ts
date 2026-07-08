import { describe, it, expect } from "vitest";
import {
  nextOccurrenceAtOrAfter,
  dueRecurringOccurrence,
} from "@/lib/reminders/occurrence";

const iso = (s: string) => Date.parse(s);

describe("nextOccurrenceAtOrAfter", () => {
  it("returns the single start for non-recurring events (when still ahead)", () => {
    const first = "2026-01-10T09:00:00.000Z";
    expect(nextOccurrenceAtOrAfter(first, "none", iso("2026-01-01T00:00:00Z"))).toBe(
      iso(first),
    );
  });

  it("returns null for a past non-recurring event", () => {
    const first = "2026-01-10T09:00:00.000Z";
    expect(
      nextOccurrenceAtOrAfter(first, "none", iso("2026-02-01T00:00:00Z")),
    ).toBeNull();
  });

  it("advances custom daily rules by interval", () => {
    const first = "2026-01-10T09:00:00.000Z";
    const rule = {
      interval: 2,
      unit: "day" as const,
      days: [],
      endType: "forever" as const,
      endDate: null,
      endCount: null,
    };
    const from = iso("2026-01-13T10:00:00Z");
    const next = nextOccurrenceAtOrAfter(first, "custom", from, rule)!;
    expect(new Date(next).toISOString()).toBe("2026-01-14T09:00:00.000Z");
  });

  it("returns null for custom without a rule payload", () => {
    const first = "2026-01-10T09:00:00.000Z";
    expect(
      nextOccurrenceAtOrAfter(first, "custom", iso("2026-02-01T00:00:00Z")),
    ).toBeNull();
  });

  it("advances daily events to the next day at the same time", () => {
    const first = "2026-01-10T09:00:00.000Z";
    const from = iso("2026-01-12T10:00:00Z"); // after that day's 09:00
    const next = nextOccurrenceAtOrAfter(first, "daily", from)!;
    expect(new Date(next).toISOString()).toBe("2026-01-13T09:00:00.000Z");
  });

  it("returns the same day's occurrence when still before its time", () => {
    const first = "2026-01-10T09:00:00.000Z";
    const from = iso("2026-01-12T08:00:00Z");
    const next = nextOccurrenceAtOrAfter(first, "daily", from)!;
    expect(new Date(next).toISOString()).toBe("2026-01-12T09:00:00.000Z");
  });

  it("advances weekly events by 7-day steps", () => {
    const first = "2026-01-05T09:00:00.000Z"; // a Monday
    const from = iso("2026-01-13T00:00:00Z");
    const next = nextOccurrenceAtOrAfter(first, "weekly", from)!;
    expect(new Date(next).toISOString()).toBe("2026-01-19T09:00:00.000Z");
  });

  it("advances monthly events keeping day-of-month", () => {
    const first = "2026-01-15T09:00:00.000Z";
    const from = iso("2026-03-01T00:00:00Z");
    const next = nextOccurrenceAtOrAfter(first, "monthly", from)!;
    expect(new Date(next).toISOString()).toBe("2026-03-15T09:00:00.000Z");
  });
});

describe("dueRecurringOccurrence", () => {
  const first = "2026-01-10T09:00:00.000Z";

  it("fires inside the lead window and returns the occurrence iso", () => {
    const now = iso("2026-01-12T08:45:00Z"); // 15 min before that day's 09:00
    const res = dueRecurringOccurrence({
      firstStartIso: first,
      recurrence: "daily",
      reminderMinutes: 30,
      nowMs: now,
      lastRemindedIso: null,
    });
    expect(res).toBe("2026-01-12T09:00:00.000Z");
  });

  it("does not fire before the lead window opens", () => {
    const now = iso("2026-01-12T08:00:00Z"); // 60 min before, lead is 30
    const res = dueRecurringOccurrence({
      firstStartIso: first,
      recurrence: "daily",
      reminderMinutes: 30,
      nowMs: now,
      lastRemindedIso: null,
    });
    expect(res).toBeNull();
  });

  it("does not fire twice for the same occurrence", () => {
    const now = iso("2026-01-12T08:45:00Z");
    const res = dueRecurringOccurrence({
      firstStartIso: first,
      recurrence: "daily",
      reminderMinutes: 30,
      nowMs: now,
      lastRemindedIso: "2026-01-12T09:00:00.000Z",
    });
    expect(res).toBeNull();
  });

  it("ignores events with no reminder lead", () => {
    const now = iso("2026-01-12T08:45:00Z");
    const res = dueRecurringOccurrence({
      firstStartIso: first,
      recurrence: "daily",
      reminderMinutes: 0,
      nowMs: now,
      lastRemindedIso: null,
    });
    expect(res).toBeNull();
  });
});
