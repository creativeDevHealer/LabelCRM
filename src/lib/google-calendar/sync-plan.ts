/**
 * BUG-014 — what a Label event change must do on Google, decided by the
 * event's CALENDAR, never by "does this user have Google connected".
 *
 * Two kinds of Label calendar:
 *   · Google calendar — `external_calendar_id` set (a mirror the Google sync
 *     created, or the "Tasks" mirror tagged TASKS_CALENDAR_TAG). Two-way:
 *     creates / edits / deletes / restores here are pushed to THAT Google
 *     calendar (its own id — not 'primary').
 *   · Local calendar — no `external_calendar_id`. Never touches Google.
 *
 * The old resolver fell back to `cfg.calendar_id || "primary"` for a local
 * calendar, so every Label meeting of a connected user was pushed to their
 * primary Google calendar — and every edit of a never-pushed local meeting
 * created it there too.
 *
 * Moving an event between calendars follows from the same rule: local →
 * Google creates it in Google, Google → local removes it from Google, Google
 * A → Google B moves it.
 *
 * Pure (no I/O) so the decision table is unit-tested on its own.
 */

import type { Calendar, CalendarEvent } from "@/lib/db/calendar-types";

/** Synthetic external id of the Label calendar mirroring Google Tasks. */
export const TASKS_CALENDAR_TAG = "__google_tasks__";

export type GoogleTarget =
  | { kind: "event"; googleCalendarId: string }
  | { kind: "task"; taskListId: string | null };

/** Where a linked event currently lives in Google. */
export type GoogleLocation = {
  kind: "event" | "task";
  externalId: string;
  /** Google calendar id (events) or task list id (tasks); null = unknown. */
  containerId: string | null;
};

export type SyncPlan =
  | { op: "none" }
  | { op: "create"; to: GoogleTarget }
  | { op: "update"; at: GoogleLocation }
  | { op: "move"; from: GoogleLocation; to: { kind: "event"; googleCalendarId: string } }
  | { op: "delete"; from: GoogleLocation }
  | { op: "recreate"; from: GoogleLocation; to: GoogleTarget };

type EventLike = Pick<
  CalendarEvent,
  "calendarId" | "externalId" | "source" | "sourceCalendarId"
>;

/** The Google calendar / task list this Label calendar syncs with, or null
 *  for a local calendar. */
export function googleTargetFor(
  event: Pick<CalendarEvent, "calendarId" | "sourceCalendarId">,
  calendars: Pick<Calendar, "id" | "externalCalendarId">[],
): GoogleTarget | null {
  const cal = calendars.find((c) => c.id === event.calendarId);
  const ext = cal?.externalCalendarId;
  if (!ext) return null;
  if (ext === TASKS_CALENDAR_TAG) {
    return { kind: "task", taskListId: event.sourceCalendarId ?? null };
  }
  return { kind: "event", googleCalendarId: ext };
}

/** Where the event currently lives in Google (null = not linked). */
export function googleLocationOf(
  event: EventLike,
  calendars: Pick<Calendar, "id" | "externalCalendarId">[],
): GoogleLocation | null {
  if (!event.externalId || event.source !== "google") return null;
  const target = googleTargetFor(event, calendars);
  if (target?.kind === "task") {
    return {
      kind: "task",
      externalId: event.externalId,
      containerId: event.sourceCalendarId ?? target.taskListId,
    };
  }
  return {
    kind: "event",
    externalId: event.externalId,
    containerId:
      event.sourceCalendarId ??
      (target?.kind === "event" ? target.googleCalendarId : null),
  };
}

/**
 * The Google side of one Label change. `before` null = create, `after` null
 * = delete, both = edit (possibly a move between calendars).
 *
 * A linked event sitting in a LOCAL calendar (pushed to 'primary' by the old
 * resolver) is left alone: local calendars never touch Google, and that
 * Google copy may be a real Google event the user moved here.
 */
export function planGoogleSync(
  before: EventLike | null,
  after: EventLike | null,
  calendars: Pick<Calendar, "id" | "externalCalendarId">[],
): SyncPlan {
  const to = after ? googleTargetFor(after, calendars) : null;
  const wasGoogle = before ? !!googleTargetFor(before, calendars) : false;
  const from = before ? googleLocationOf(before, calendars) : null;

  if (!to) {
    // Delete, or moved into a local calendar: remove the Google copy — but
    // only one that belongs to a Google calendar.
    return from && wasGoogle ? { op: "delete", from } : { op: "none" };
  }
  if (!from) return { op: "create", to };
  if (from.kind !== to.kind) return { op: "recreate", from, to };
  if (
    to.kind === "event" &&
    from.containerId &&
    from.containerId !== to.googleCalendarId
  ) {
    // Google A → Google B (or a legacy 'primary' copy into a Google
    // calendar): move keeps the Google event id; the executor falls back
    // to delete + create if Google refuses.
    return { op: "move", from, to };
  }
  return { op: "update", at: from };
}
