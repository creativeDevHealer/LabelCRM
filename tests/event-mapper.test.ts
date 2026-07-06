import { describe, it, expect } from "vitest";
import {
  isEmailLike,
  extractParticipants,
  crmEventToGoogleBody,
  shiftDateByDays,
} from "@/lib/google-calendar/event-mapper";
import type { GoogleEvent } from "@/lib/google-calendar/client";

describe("isEmailLike", () => {
  it("accepts real addresses and rejects plain names", () => {
    expect(isEmailLike("dana@example.com")).toBe(true);
    expect(isEmailLike("דנה כהן")).toBe(false);
    expect(isEmailLike("no-at-sign")).toBe(false);
  });
});

describe("crmEventToGoogleBody attendees", () => {
  const base = {
    title: "פגישה",
    description: "",
    location: "",
    startsAt: "2026-02-01T09:00:00.000Z",
    endsAt: "2026-02-01T10:00:00.000Z",
    allDay: false,
  };

  it("sends only email-like participants as attendees", () => {
    const body = crmEventToGoogleBody({
      ...base,
      participants: ["dana@example.com", "משה", "avi@corp.co"],
    });
    expect(body.attendees).toEqual([
      { email: "dana@example.com" },
      { email: "avi@corp.co" },
    ]);
  });

  it("omits attendees when there are no valid emails", () => {
    const body = crmEventToGoogleBody({ ...base, participants: ["משה", "דנה"] });
    expect(body.attendees).toBeUndefined();
  });
});

describe("extractParticipants", () => {
  it("returns guests, skipping self, preferring email", () => {
    const ge = {
      id: "x",
      start: { dateTime: "2026-02-01T09:00:00Z" },
      end: { dateTime: "2026-02-01T10:00:00Z" },
      attendees: [
        { email: "me@x.com", self: true },
        { email: "guest@x.com" },
        { displayName: "No Email Guest" },
      ],
    } as GoogleEvent;
    expect(extractParticipants(ge)).toEqual(["guest@x.com", "No Email Guest"]);
  });

  it("returns empty array when there are no attendees", () => {
    const ge = {
      id: "x",
      start: { dateTime: "2026-02-01T09:00:00Z" },
      end: { dateTime: "2026-02-01T10:00:00Z" },
    } as GoogleEvent;
    expect(extractParticipants(ge)).toEqual([]);
  });
});

describe("shiftDateByDays", () => {
  it("shifts across month boundaries", () => {
    expect(shiftDateByDays("2026-01-31", 1)).toBe("2026-02-01");
    expect(shiftDateByDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});
