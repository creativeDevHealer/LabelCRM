/**
 * CRM → Google Calendar / Tasks push helpers.
 * Called from calendar server actions after local DB writes succeed.
 */

import type { Calendar, CalendarEvent } from "@/lib/db/calendar-types";
import {
  deleteGoogleCalendarEvent,
  deleteGoogleTask,
  getGoogleCalendarConfig,
  insertGoogleCalendarEvent,
  insertGoogleTask,
  listGoogleTaskLists,
  patchGoogleCalendarEvent,
  patchGoogleCalendarListEntry,
  patchGoogleTask,
} from "@/lib/google-calendar/client";
import {
  crmEventToGoogleBody,
  extractMeetLink,
  isEmailLike,
} from "@/lib/google-calendar/event-mapper";

export const TASKS_CALENDAR_TAG = "__google_tasks__";

type PushTarget =
  | { kind: "event"; googleCalendarId: string }
  | { kind: "task"; taskListId: string };

/** Resolve where a CRM row should be pushed on Google. */
export async function resolvePushTarget(
  event: CalendarEvent,
  calendars: Calendar[],
): Promise<PushTarget | null> {
  const cfg = await getGoogleCalendarConfig();
  if (!cfg) return null;

  const cal = calendars.find((c) => c.id === event.calendarId);
  if (!cal) return null;

  if (event.isTask || cal.externalCalendarId === TASKS_CALENDAR_TAG) {
    let taskListId = event.sourceCalendarId;
    if (!taskListId) {
      const lists = await listGoogleTaskLists();
      taskListId = lists[0]?.id;
    }
    if (!taskListId) return null;
    return { kind: "task", taskListId };
  }

  if (cal.externalCalendarId && cal.externalCalendarId !== TASKS_CALENDAR_TAG) {
    return { kind: "event", googleCalendarId: cal.externalCalendarId };
  }

  return { kind: "event", googleCalendarId: cfg.calendar_id || "primary" };
}

function crmTaskDue(event: CalendarEvent): string | undefined {
  if (event.allDay) {
    return `${event.startsAt.slice(0, 10)}T00:00:00.000Z`;
  }
  return event.startsAt;
}

/** Create a Google event/task for a new CRM row. Returns Google's id.
 *  When `opts.requestMeet` is set and the target is a calendar event,
 *  asks Google to provision a Meet room and returns its URL in
 *  `meetLink`. */
export async function pushCreateToGoogle(
  event: CalendarEvent,
  calendars: Calendar[],
  opts?: { requestMeet?: boolean },
): Promise<{
  externalId: string;
  sourceCalendarId: string;
  meetLink?: string | null;
} | null> {
  const target = await resolvePushTarget(event, calendars);
  if (!target) return null;

  if (target.kind === "task") {
    const created = await insertGoogleTask({
      taskListId: target.taskListId,
      title: event.title || "(ללא כותרת)",
      notes: event.description,
      due: crmTaskDue(event),
    });
    if (!created.id) return null;
    return {
      externalId: created.id,
      sourceCalendarId: target.taskListId,
    };
  }

  const requestMeet = opts?.requestMeet === true;
  const hasGuests = (event.participants ?? []).some(isEmailLike);
  const created = await insertGoogleCalendarEvent({
    calendarId: target.googleCalendarId,
    body: crmEventToGoogleBody(event, { requestMeet }),
    conferenceDataVersion: requestMeet ? 1 : undefined,
    sendUpdates: hasGuests ? "all" : undefined,
  });
  if (!created.id) return null;
  return {
    externalId: created.id,
    sourceCalendarId: target.googleCalendarId,
    meetLink: requestMeet ? extractMeetLink(created) : null,
  };
}

/** Update an existing Google event/task from CRM edits. When
 *  `opts.requestMeet` is set on a calendar event that has no Meet room
 *  yet, patches one in and returns its URL in `meetLink`. */
export async function pushUpdateToGoogle(
  event: CalendarEvent,
  calendars: Calendar[],
  opts?: { requestMeet?: boolean },
): Promise<{ meetLink?: string | null } | void> {
  if (!event.externalId) return;
  const target = await resolvePushTarget(event, calendars);
  if (!target) return;

  if (target.kind === "task") {
    await patchGoogleTask({
      taskListId: target.taskListId,
      taskId: event.externalId,
      title: event.title || "(ללא כותרת)",
      notes: event.description,
      due: crmTaskDue(event),
    });
    return;
  }

  const requestMeet = opts?.requestMeet === true;
  const hasGuests = (event.participants ?? []).some(isEmailLike);
  const patched = await patchGoogleCalendarEvent({
    calendarId: event.sourceCalendarId ?? target.googleCalendarId,
    eventId: event.externalId,
    body: crmEventToGoogleBody(event, { requestMeet }),
    conferenceDataVersion: requestMeet ? 1 : undefined,
    sendUpdates: hasGuests ? "all" : undefined,
  });
  if (requestMeet) {
    return { meetLink: extractMeetLink(patched) };
  }
}

/** Delete a Google event/task when the CRM row is removed. */
export async function pushDeleteToGoogle(
  event: Pick<
    CalendarEvent,
    | "externalId"
    | "sourceCalendarId"
    | "isTask"
    | "calendarId"
  >,
  calendars: Calendar[],
): Promise<void> {
  if (!event.externalId) return;
  const target = await resolvePushTarget(event as CalendarEvent, calendars);
  if (!target) return;

  if (target.kind === "task") {
    await deleteGoogleTask({
      taskListId: target.taskListId,
      taskId: event.externalId,
    });
    return;
  }

  const googleCalendarId =
    event.sourceCalendarId ?? target.googleCalendarId;
  await deleteGoogleCalendarEvent({
    calendarId: googleCalendarId,
    eventId: event.externalId,
  });
}

/** Push calendar rename / color to Google calendarList. */
export async function pushCalendarMetadataToGoogle(
  calendar: Calendar,
  patch: { name?: string; color?: string },
): Promise<void> {
  if (!calendar.externalCalendarId) return;
  if (calendar.externalCalendarId === TASKS_CALENDAR_TAG) return;
  const cfg = await getGoogleCalendarConfig();
  if (!cfg) return;
  await patchGoogleCalendarListEntry({
    calendarId: calendar.externalCalendarId,
    summaryOverride: patch.name,
    backgroundColor: patch.color,
  });
}
