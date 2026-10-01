/**
 * The meetings that actually happen inside a window — for the assistant's
 * `meetings_list`.
 *
 * Client QA (2026-09-30): "meetings are visible in Label but the assistant
 * can't answer about them." Part of that is by design (Google-synced events
 * never reach the model — see workspace-isolation). The rest was this tool:
 *
 *   · Recurring events were tested by their FIRST occurrence only, so a weekly
 *     meeting created last month was "not today" — while the calendar and the
 *     assistant's own side rail (which expand recurrences) showed it.
 *   · Only the start was tested, so a meeting already in progress, or a
 *     multi-day event that began yesterday, fell outside "today".
 *
 * Windows are instants ([startMs, endMs), from `meetingRangeBounds`), and the
 * expansion uses `nextOccurrenceAtOrAfter`, which also works on instants — so
 * nothing here depends on the server's timezone (UTC on Vercel), unlike the
 * calendar grid's `eventsOnDay`.
 *
 * Client-safe: pure.
 */

import type { CalendarEvent } from "@/lib/db/calendar-types";
import { zonedDayStart } from "@/lib/ai/time-window";
import { nextOccurrenceAtOrAfter } from "@/lib/reminders/occurrence";

export type MeetingOccurrence = {
  event: CalendarEvent;
  /** This occurrence's own start / end (the event's, when it doesn't repeat). */
  startsAt: string;
  endsAt: string;
};

/** A daily meeting across a month-long window is ~31; this only bounds the
 *  pathological case (a custom rule over years). */
const MAX_OCCURRENCES_PER_EVENT = 62;

const DAY_MS = 86_400_000;

/**
 * All-day rows hold a DATE, not an instant — stored as `…T00:00:00` /
 * `…T23:59:59` in UTC, which in Israel runs 03:00 → 02:59 the next day and
 * would count the event on two days. Read the date and take Israel's whole day.
 */
function allDaySpan(startIso: string, endIso: string): [number, number] {
  const start = zonedDayStart(startIso.slice(0, 10)).getTime();
  const lastDay = zonedDayStart(endIso.slice(0, 10)).getTime();
  // +1 day, then back to midnight: robust across a DST change that night.
  const end = zonedDayStart(
    new Date(lastDay + DAY_MS + 3 * 3_600_000).toISOString().slice(0, 10),
  ).getTime();
  return [start, Math.max(end, start + 1)];
}

function span(e: CalendarEvent, startMs: number, endMs: number): [number, number] {
  if (!e.allDay) return [startMs, endMs];
  return allDaySpan(new Date(startMs).toISOString(), new Date(endMs).toISOString());
}

/**
 * Occurrences overlapping [windowStart, windowEnd), earliest first.
 *
 * A meeting counts when any part of it falls in the window — so one still in
 * progress at the window's start is included. A repeating event contributes
 * one entry per occurrence.
 */
export function meetingOccurrencesBetween(
  events: readonly CalendarEvent[],
  windowStart: number,
  windowEnd: number,
): MeetingOccurrence[] {
  const out: MeetingOccurrence[] = [];

  for (const e of events) {
    const firstStart = Date.parse(e.startsAt);
    const firstEnd = Date.parse(e.endsAt);
    if (Number.isNaN(firstStart)) continue;
    const duration = Number.isNaN(firstEnd) ? 0 : Math.max(0, firstEnd - firstStart);

    const push = (occStart: number) => {
      const [s, en] = span(e, occStart, occStart + duration);
      // Overlap test. A zero-length event counts when it starts in the window.
      const inWindow = en > s ? s < windowEnd && en > windowStart : s >= windowStart && s < windowEnd;
      if (!inWindow) return false;
      out.push({
        event: e,
        startsAt: new Date(occStart).toISOString(),
        endsAt: new Date(occStart + duration).toISOString(),
      });
      return true;
    };

    if (!e.recurrence || e.recurrence === "none") {
      push(firstStart);
      continue;
    }

    // Start the search early enough to catch an occurrence that began before
    // the window and is still running (plus a day for the all-day shift).
    let from = windowStart - duration - DAY_MS;
    for (let i = 0; i < MAX_OCCURRENCES_PER_EVENT; i++) {
      const occ = nextOccurrenceAtOrAfter(e.startsAt, e.recurrence, from, e.recurrenceRule);
      if (occ == null || occ >= windowEnd + DAY_MS) break;
      push(occ);
      from = occ + 1;
    }
  }

  return out.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

/**
 * `YYYY-MM-DD` Israel dates → an instant window, `to` inclusive. Null when
 * either date is malformed, so the caller can say so instead of guessing.
 */
export function dateRangeBounds(
  from: string,
  to: string,
): { start: number; end: number } | null {
  const ok = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
  if (!ok(from) || !ok(to)) return null;
  const start = zonedDayStart(from).getTime();
  const end = allDaySpan(to, to)[1];
  if (end <= start) return null;
  return { start, end };
}
