import { describe, expect, it } from "vitest";
import {
  defaultEventStart,
  isValidTimeRange,
  minutesToTime,
  parseTimeInput,
  shiftEndForNewStart,
  timeToMinutes,
} from "@/lib/calendar/event-time";

// Local-time constructors throughout: the helpers read wall-clock values in
// the runtime's zone, so these tests hold in any TZ.
const at = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) =>
  new Date(y, mo - 1, d, h, mi, s, 0);
const hm = (d: Date) =>
  `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

describe("parseTimeInput", () => {
  it.each([
    ["10:15", "10:15"],
    ["11:35", "11:35"],
    ["14:47", "14:47"],
    ["9:05", "09:05"],
    ["9:5", "09:05"],
    ["09.30", "09:30"],
    ["9,30", "09:30"],
    ["1015", "10:15"],
    ["915", "09:15"],
    ["9", "09:00"],
    ["14", "14:00"],
    ["0", "00:00"],
    ["23:59", "23:59"],
    [" 7:45 ", "07:45"],
  ])("%s → %s", (raw, expected) => {
    expect(parseTimeInput(raw)).toBe(expected);
  });

  it.each(["", "24:00", "12:60", "25", "abc", "1:2:3", "12345", "7pm", "-1"])(
    "rejects %j",
    (raw) => {
      expect(parseTimeInput(raw)).toBeNull();
    },
  );
});

describe("time conversion", () => {
  it("round-trips and clamps into the day", () => {
    expect(timeToMinutes("10:15")).toBe(615);
    expect(minutesToTime(615)).toBe("10:15");
    expect(minutesToTime(24 * 60 + 30)).toBe("23:59");
    expect(minutesToTime(-5)).toBe("00:00");
    expect(timeToMinutes("bad")).toBeNull();
  });
});

describe("shiftEndForNewStart", () => {
  it("keeps the previous duration when the start moves", () => {
    expect(shiftEndForNewStart("10:00", "11:00", "14:00")).toBe("15:00");
    expect(shiftEndForNewStart("10:00", "10:45", "13:20")).toBe("14:05");
    expect(shiftEndForNewStart("09:30", "11:00", "08:00")).toBe("09:30");
  });

  it("never leaves the end before the start (the reported bug)", () => {
    const end = shiftEndForNewStart("10:00", "11:00", "14:47");
    expect(isValidTimeRange("14:47", end)).toBe(true);
  });

  it("falls back to one hour when the previous range was invalid", () => {
    expect(shiftEndForNewStart("12:00", "11:00", "13:00")).toBe("14:00");
    expect(shiftEndForNewStart("12:00", "12:00", "13:00")).toBe("14:00");
  });

  it("clamps to the end of the same day", () => {
    expect(shiftEndForNewStart("10:00", "12:00", "23:00")).toBe("23:59");
  });

  it("ignores a malformed new start", () => {
    expect(shiftEndForNewStart("10:00", "11:00", "nope")).toBe("11:00");
  });
});

describe("isValidTimeRange", () => {
  it("requires end strictly after start", () => {
    expect(isValidTimeRange("10:15", "11:35")).toBe(true);
    expect(isValidTimeRange("10:15", "10:15")).toBe(false);
    expect(isValidTimeRange("14:00", "11:00")).toBe(false);
  });
});

describe("defaultEventStart", () => {
  const now = at(2026, 10, 22, 14, 37, 12);

  it("turns today's bare-day seed into the next full hour, not 00:00", () => {
    expect(hm(defaultEventStart(at(2026, 10, 22), now))).toBe("15:00");
  });

  it("uses 09:00 for a bare day that isn't today", () => {
    const d = defaultEventStart(at(2026, 10, 25), now);
    expect(d.getDate()).toBe(25);
    expect(hm(d)).toBe("09:00");
  });

  it("keeps a clicked grid slot", () => {
    expect(hm(defaultEventStart(at(2026, 10, 23, 11, 0), now))).toBe("11:00");
    expect(hm(defaultEventStart(at(2026, 10, 23, 11, 30), now))).toBe("11:30");
  });

  it("rounds a 'now' seed up to the next full hour", () => {
    expect(hm(defaultEventStart(now, now))).toBe("15:00");
  });

  it("does not wrap past midnight late in the evening", () => {
    const late = at(2026, 10, 22, 23, 20, 5);
    const d = defaultEventStart(late, late);
    expect(d.getDate()).toBe(22);
    expect(hm(d)).toBe("23:00");
  });
});
