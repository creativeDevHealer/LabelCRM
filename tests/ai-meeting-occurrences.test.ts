import { describe, it, expect } from "vitest";
import type { CalendarEvent } from "@/lib/db/calendar-types";
import {
  dateRangeBounds,
  meetingOccurrencesBetween,
} from "@/lib/ai/meeting-occurrences";
import { meetingRangeBounds, zonedDayStart } from "@/lib/ai/time-window";

/**
 * Client QA (2026-09-30) — meetings visible in the calendar, but the assistant
 * "couldn't answer about them". Besides the (intentional) Google exclusion,
 * `meetings_list` tested only a recurring event's FIRST occurrence and only a
 * meeting's start, so weekly meetings and meetings in progress went missing.
 */

function event(over: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: crypto.randomUUID(),
    calendarId: "cal-1",
    title: "פגישה",
    description: "",
    location: "",
    startsAt: "2026-09-01T07:00:00.000Z",
    endsAt: "2026-09-01T08:00:00.000Z",
    allDay: false,
    reminderMinutes: 0,
    linkedEntity: "",
    recurrence: "none",
    recurrenceRule: null,
    availability: "busy",
    externalId: null,
    source: "local",
    sourceCalendarId: null,
    isTask: false,
    meetLink: null,
    participants: [],
    createdAt: "2026-09-01T00:00:00.000Z",
    ...over,
  };
}

// Wednesday 30 Sep 2026, 12:00 in Israel (UTC+3).
const NOW = new Date("2026-09-30T09:00:00.000Z");
const today = meetingRangeBounds("today", NOW);

describe("meetingOccurrencesBetween", () => {
  it("finds a weekly meeting created weeks ago on today's weekday", () => {
    // Wed 2 Sep 2026 10:00 Israel, repeating weekly → also Wed 30 Sep.
    const weekly = event({
      startsAt: "2026-09-02T07:00:00.000Z",
      endsAt: "2026-09-02T08:00:00.000Z",
      recurrence: "weekly",
    });
    const hits = meetingOccurrencesBetween([weekly], today.start, today.end);
    expect(hits).toHaveLength(1);
    // The OCCURRENCE's time, not the first one's.
    expect(hits[0].startsAt).toBe("2026-09-30T07:00:00.000Z");
  });

  it("skips a weekly meeting on other weekdays", () => {
    const tuesday = event({
      startsAt: "2026-09-01T07:00:00.000Z",
      endsAt: "2026-09-01T08:00:00.000Z",
      recurrence: "weekly",
    });
    expect(meetingOccurrencesBetween([tuesday], today.start, today.end)).toEqual([]);
  });

  it("lists a daily meeting once per day across a week", () => {
    const daily = event({
      startsAt: "2026-09-01T05:00:00.000Z",
      endsAt: "2026-09-01T05:15:00.000Z",
      recurrence: "daily",
    });
    const week = meetingRangeBounds("this_week", NOW);
    expect(meetingOccurrencesBetween([daily], week.start, week.end)).toHaveLength(7);
  });

  it("counts a meeting already in progress at the window's start", () => {
    // Started yesterday 23:00 Israel, runs to 01:00 today.
    const overnight = event({
      startsAt: "2026-09-29T20:00:00.000Z",
      endsAt: "2026-09-29T22:00:00.000Z",
    });
    expect(meetingOccurrencesBetween([overnight], today.start, today.end)).toHaveLength(1);
  });

  it("does not leak an all-day event into the next Israel day", () => {
    // Stored the way the calendar stores all-day rows: the UTC date.
    const allDay = event({
      allDay: true,
      startsAt: "2026-09-29T00:00:00.000Z",
      endsAt: "2026-09-29T23:59:59.000Z",
    });
    expect(meetingOccurrencesBetween([allDay], today.start, today.end)).toEqual([]);
    const yesterday = dateRangeBounds("2026-09-29", "2026-09-29")!;
    expect(meetingOccurrencesBetween([allDay], yesterday.start, yesterday.end)).toHaveLength(1);
  });

  it("returns occurrences earliest first", () => {
    const later = event({ startsAt: "2026-09-30T12:00:00.000Z", endsAt: "2026-09-30T13:00:00.000Z" });
    const earlier = event({ startsAt: "2026-09-30T06:00:00.000Z", endsAt: "2026-09-30T07:00:00.000Z" });
    const hits = meetingOccurrencesBetween([later, earlier], today.start, today.end);
    expect(hits.map((h) => h.event.id)).toEqual([earlier.id, later.id]);
  });
});

describe("dateRangeBounds", () => {
  it("covers whole Israel days, `to` inclusive", () => {
    const r = dateRangeBounds("2026-09-27", "2026-09-28")!;
    expect(r.start).toBe(zonedDayStart("2026-09-27").getTime());
    expect(r.end).toBe(zonedDayStart("2026-09-29").getTime());
  });

  it("rejects malformed or reversed ranges", () => {
    expect(dateRangeBounds("27/09/2026", "2026-09-28")).toBeNull();
    expect(dateRangeBounds("2026-09-28", "2026-09-27")).toBeNull();
  });
});
