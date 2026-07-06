/**
 * Shared CRM ↔ Google Calendar / Tasks field mapping.
 * Used by pull sync and push sync so both directions agree on shapes.
 */

import type { CalendarEvent } from "@/lib/db/calendar-types";
import type { GoogleEvent } from "@/lib/google-calendar/client";

/** Add `days` to a `YYYY-MM-DD` string (UTC-safe). */
export function shiftDateByDays(yyyyMmDd: string, days: number): string {
  const [y, m, d] = yyyyMmDd.split("-").map(Number);
  const t = Date.UTC(y, (m ?? 1) - 1, d ?? 1) + days * 24 * 60 * 60 * 1000;
  const dt = new Date(t);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/** Resolve a Google `dateTime` to an absolute ISO string with offset. */
export function ensureAbsoluteIso(dateTime: string, timeZone?: string): string {
  if (/Z$|[+-]\d{2}:?\d{2}$/.test(dateTime)) return dateTime;
  if (!timeZone) return `${dateTime}Z`;
  const offset = offsetForZoneAt(dateTime, timeZone);
  return `${dateTime}${offset}`;
}

function offsetForZoneAt(localIso: string, zone: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(
    localIso,
  );
  if (!m) return "Z";
  const [, y, mo, d, h, mi, s] = m;
  const utcMs = Date.UTC(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
    Number(s ?? "0"),
  );
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = fmt.formatToParts(new Date(utcMs));
  const pick = (t: string): number =>
    Number(parts.find((p) => p.type === t)?.value ?? "0");
  const tzAsUtcMs = Date.UTC(
    pick("year"),
    pick("month") - 1,
    pick("day"),
    pick("hour"),
    pick("minute"),
    pick("second"),
  );
  const offsetMin = Math.round((tzAsUtcMs - utcMs) / 60000);
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${sign}${hh}:${mm}`;
}

export type ParsedGoogleEventTimes = {
  startsAt: string;
  endsAt: string;
  allDay: boolean;
};

/** Normalize a task/event title for cross-source matching. */
export function normalizeTaskTitle(title?: string): string {
  return (title?.trim() || "(ללא כותרת)").toLowerCase();
}

/** Stable key for matching Tasks API rows with Events API rows. */
export function taskMatchKey(
  due: string | undefined,
  title?: string,
): string | null {
  if (!due) return null;
  return `${due.slice(0, 10)}|${normalizeTaskTitle(title)}`;
}

/** True when a CRM event falls on the given calendar date (YYYY-MM-DD). */
export function eventOnDate(
  event: Pick<CalendarEvent, "startsAt" | "endsAt" | "allDay">,
  yyyyMmDd: string,
): boolean {
  if (event.allDay) {
    const start = event.startsAt.slice(0, 10);
    const end = event.endsAt.slice(0, 10);
    return yyyyMmDd >= start && yyyyMmDd <= end;
  }
  return (
    event.startsAt.slice(0, 10) === yyyyMmDd ||
    event.endsAt.slice(0, 10) === yyyyMmDd
  );
}

/** Match a CRM/Google event to a Tasks-API due date, allowing ±1 day
 *  drift from timezone conversion bugs during sync. */
export function eventMatchesTaskDate(
  event: Pick<CalendarEvent, "startsAt" | "endsAt" | "allDay">,
  taskDue: string,
): boolean {
  const taskDate = taskDue.slice(0, 10);
  if (eventOnDate(event, taskDate)) return true;
  return (
    eventOnDate(event, shiftDateByDays(taskDate, -1)) ||
    eventOnDate(event, shiftDateByDays(taskDate, 1))
  );
}

type CompletedTaskRef = { title?: string; due?: string };

/** True when a Google Calendar event corresponds to a completed Task. */
export function googleEventMatchesCompletedTask(
  summary: string | undefined,
  times: ParsedGoogleEventTimes | null,
  completedTasks: CompletedTaskRef[],
): boolean {
  const titleNorm = normalizeTaskTitle(summary);
  for (const t of completedTasks) {
    if (normalizeTaskTitle(t.title) !== titleNorm) continue;
    if (!t.due) return true;
    if (!times) return true;
    if (
      eventMatchesTaskDate(
        {
          startsAt: times.startsAt,
          endsAt: times.endsAt,
          allDay: times.allDay,
        },
        t.due,
      )
    ) {
      return true;
    }
  }
  return false;
}

/** Find CRM row ids that mirror a completed Google Task. */
export function crmIdsMatchingCompletedTask(
  task: CompletedTaskRef & { id?: string },
  crmEvents: CalendarEvent[],
  crmByExternalId: Map<string, string>,
): Set<string> {
  const ids = new Set<string>();
  const titleNorm = normalizeTaskTitle(task.title);

  if (task.id) {
    const byTaskId = crmByExternalId.get(task.id);
    if (byTaskId) ids.add(byTaskId);
  }

  for (const e of crmEvents) {
    if (normalizeTaskTitle(e.title) !== titleNorm) continue;
    if (task.due && !eventMatchesTaskDate(e, task.due)) continue;
    ids.add(e.id);
  }
  return ids;
}

/**
 * Google Tasks API `due` is date-only at midnight UTC even when the
 * Calendar UI shows a timed chip — timed placement usually comes from
 * the Events API first. On re-sync, preserve an existing timed row
 * instead of downgrading it to all-day.
 */
export function parseGoogleTaskDue(
  due: string,
  existing?: Pick<CalendarEvent, "startsAt" | "endsAt" | "allDay"> | null,
): { startsAt: string; endsAt: string; allDay: boolean } {
  const isDateOnlyDue = /T00:00:00(\.\d+)?Z?$/.test(due);

  if (!isDateOnlyDue) {
    const startsAt = due;
    const endDate = new Date(new Date(due).getTime() + 60 * 60 * 1000);
    return { startsAt, endsAt: endDate.toISOString(), allDay: false };
  }

  if (existing && !existing.allDay) {
    const startPart = existing.startsAt.slice(11, 19);
    if (startPart && startPart !== "00:00:00" && !startPart.startsWith("00:00:00")) {
      return {
        startsAt: existing.startsAt,
        endsAt: existing.endsAt,
        allDay: false,
      };
    }
  }

  const dueDate = due.slice(0, 10);
  return {
    startsAt: `${dueDate}T00:00:00`,
    endsAt: `${dueDate}T23:59:59`,
    allDay: true,
  };
}

/** Google Calendar API event → CRM timestamps. */
export function parseGoogleEventTimes(ge: GoogleEvent): ParsedGoogleEventTimes | null {
  if (ge.start.dateTime) {
    const startsAt = ensureAbsoluteIso(ge.start.dateTime, ge.start.timeZone);
    const endRaw = ge.end?.dateTime ?? ge.start.dateTime;
    const endsAt = ensureAbsoluteIso(
      endRaw,
      ge.end?.timeZone ?? ge.start.timeZone,
    );
    return { startsAt, endsAt, allDay: false };
  }
  if (ge.start.date) {
    const startsAt = `${ge.start.date}T00:00:00`;
    const endsAt = ge.end?.date
      ? `${shiftDateByDays(ge.end.date, -1)}T23:59:59`
      : `${ge.start.date}T23:59:59`;
    return { startsAt, endsAt, allDay: true };
  }
  return null;
}

/** Extract the Google Meet URL from an event Google returned. Google
 *  mirrors it into `hangoutLink`; older responses only carry it as a
 *  "video" entry point under `conferenceData`. Returns null when the
 *  event has no Meet room. */
export function extractMeetLink(ge: GoogleEvent): string | null {
  if (ge.hangoutLink) return ge.hangoutLink;
  const video = ge.conferenceData?.entryPoints?.find(
    (e) => e.entryPointType === "video" && e.uri,
  );
  return video?.uri ?? null;
}

/** CRM event → Google Calendar API insert/patch body (no id).
 *
 *  When `opts.requestMeet` is set, attaches a `conferenceData.create
 *  Request` so Google provisions a Meet room on write. The caller MUST
 *  also pass `conferenceDataVersion=1` on the request or Google ignores
 *  it silently. */
/** A naive but effective email test — Google only accepts attendees that
 *  are valid email addresses, so participant chips that are plain names
 *  (no "@") are dropped from the attendee list. */
export function isEmailLike(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/** Google attendees → CRM participant chips (email or display name). */
export function extractParticipants(ge: GoogleEvent): string[] {
  if (!ge.attendees?.length) return [];
  const out: string[] = [];
  for (const a of ge.attendees) {
    // Skip the calendar owner ("self") — they're the organizer, not a guest.
    if (a.self) continue;
    const label = a.email?.trim() || a.displayName?.trim();
    if (label) out.push(label);
  }
  return out;
}

export function crmEventToGoogleBody(
  event: Pick<
    CalendarEvent,
    | "title"
    | "description"
    | "location"
    | "startsAt"
    | "endsAt"
    | "allDay"
    | "participants"
  >,
  opts?: { requestMeet?: boolean },
): Omit<GoogleEvent, "id"> {
  const body: Omit<GoogleEvent, "id"> = {
    summary: event.title || "(ללא כותרת)",
    description: event.description || undefined,
    location: event.location || undefined,
    start: {},
    end: {},
  };
  const emails = (event.participants ?? [])
    .map((p) => p.trim())
    .filter((p) => isEmailLike(p));
  if (emails.length > 0) {
    body.attendees = emails.map((email) => ({ email }));
  }
  if (opts?.requestMeet) {
    body.conferenceData = {
      createRequest: {
        // Unique per request — Google dedupes retries by this id. A
        // random uuid-ish string is sufficient.
        requestId: `meet-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        conferenceSolutionKey: { type: "hangoutsMeet" },
      },
    };
  }
  if (event.allDay) {
    const startDate = event.startsAt.slice(0, 10);
    const endInclusive = event.endsAt.slice(0, 10);
    body.start = { date: startDate };
    body.end = { date: shiftDateByDays(endInclusive, 1) };
  } else {
    body.start = { dateTime: event.startsAt };
    body.end = { dateTime: event.endsAt };
  }
  return body;
}

/** Compare pull-side Google fields with an existing CRM row. */
export function googleEventDiffersFromCrm(
  ge: GoogleEvent,
  existing: CalendarEvent,
): boolean {
  const times = parseGoogleEventTimes(ge);
  if (!times) return false;
  return (
    (ge.summary ?? "(ללא כותרת)") !== (existing.title ?? "") ||
    (ge.description ?? "") !== (existing.description ?? "") ||
    (ge.location ?? "") !== (existing.location ?? "") ||
    times.startsAt !== existing.startsAt ||
    times.endsAt !== existing.endsAt ||
    times.allDay !== existing.allDay
  );
}
