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
import { TASKS_CALENDAR_TAG, googleTargetFor } from "@/lib/google-calendar/sync-plan";
import {
  crmEventToGoogleBody,
  extractMeetLink,
  isEmailLike,
} from "@/lib/google-calendar/event-mapper";

export { TASKS_CALENDAR_TAG };

type PushTarget =
  | { kind: "event"; googleCalendarId: string }
  | { kind: "task"; taskListId: string };

/**
 * Resolve where a CRM row should be pushed on Google — or null when it must
 * not be. BUG-014: decided by the event's CALENDAR (`googleTargetFor`): only
 * an event in a connected Google calendar is pushed, and to THAT calendar.
 * A local calendar's events never reach Google, connected user or not (this
 * used to fall back to the user's primary calendar).
 */
export async function resolvePushTarget(
  event: CalendarEvent,
  calendars: Calendar[],
): Promise<PushTarget | null> {
  const target = googleTargetFor(event, calendars);
  if (!target) return null;
  const cfg = await getGoogleCalendarConfig();
  if (!cfg) return null;
  if (target.kind === "task") {
    let taskListId = target.taskListId;
    if (!taskListId) {
      const lists = await listGoogleTaskLists();
      taskListId = lists[0]?.id ?? null;
    }
    return taskListId ? { kind: "task", taskListId } : null;
  }
  return target;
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
