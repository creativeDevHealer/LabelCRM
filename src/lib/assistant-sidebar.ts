import { eventsOnDay, type CalendarEvent } from "@/lib/db/calendar-types";
import type { Task } from "@/lib/db/task-types";

/**
 * What the assistant page's side rail shows — pure, client-safe rules shared
 * by the server page (first paint) and AssistantSidebar (local updates after
 * an edit), so an edited row lands exactly where a reload would put it.
 *
 * Spec 8 §21 — the sidebar used to `router.refresh()` after every meeting or
 * task change, re-rendering the whole page on the server just to re-run these
 * two filters.
 */

const TASK_DONE = "הושלם";
const TASK_CANCELLED = "בוטל";

/** Statuses that take a task off the urgent list. */
export const CLOSED_TASK_STATUSES: readonly string[] = [TASK_DONE, TASK_CANCELLED];

/** Urgent = still open and due today or earlier (overdue). */
export function isUrgentTask(task: Task, now: Date = new Date()): boolean {
  if (CLOSED_TASK_STATUSES.includes(task.status)) return false;
  if (!task.dueDate) return false;
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);
  return new Date(task.dueDate).getTime() <= endOfToday.getTime();
}

const byDue = (a: Task, b: Task) =>
  new Date(a.dueDate ?? 0).getTime() - new Date(b.dueDate ?? 0).getTime();

const byStart = (a: CalendarEvent, b: CalendarEvent) =>
  new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime();

/** The urgent tasks among `tasks`, most pressing (earliest due) first. */
export function urgentTasks(tasks: readonly Task[], now: Date = new Date()): Task[] {
  return tasks.filter((t) => isUrgentTask(t, now)).sort(byDue);
}

/** Meetings on `day` (recurring events expanded), earliest first. */
export function meetingsOnDay(
  events: readonly CalendarEvent[],
  day: Date = new Date(),
): CalendarEvent[] {
  return eventsOnDay([...events], day).sort(byStart);
}

/* ---------------------------------------------------------------------------
 * Local edits. Only the row being edited is re-checked against the rule; the
 * other rows keep the server's verdict, so a server/browser timezone gap can
 * never make an untouched row vanish (and nothing is re-filtered at hydration).
 * ------------------------------------------------------------------------- */

/**
 * The urgent list after `fields` are applied to one task: the row is re-sorted
 * into place, or dropped when it no longer qualifies (closed, or due later).
 * `base` stands in when the task is not listed — it is new, or an earlier edit
 * took it off the list.
 */
export function placeTask(
  list: readonly Task[],
  base: Task,
  fields: Partial<Task> = {},
  now: Date = new Date(),
): Task[] {
  const current = list.find((t) => t.id === base.id) ?? base;
  const next = { ...current, ...fields };
  const rest = list.filter((t) => t.id !== base.id);
  return isUrgentTask(next, now) ? [...rest, next].sort(byDue) : rest;
}

/** The task's current values for exactly the fields `patch` touches — what a
 *  refused optimistic edit must put back (and nothing a later edit changed). */
export function snapshotFields(task: Task, patch: object): Partial<Task> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(patch)) {
    out[key] = (task as Record<string, unknown>)[key];
  }
  return out as Partial<Task>;
}

/** Today's meetings after one event was saved: kept (re-sorted) when it is
 *  still on `day`, dropped when the edit moved it to another day. */
export function placeMeeting(
  list: readonly CalendarEvent[],
  event: CalendarEvent,
  day: Date = new Date(),
): CalendarEvent[] {
  const rest = list.filter((e) => e.id !== event.id);
  return eventsOnDay([event], day).length > 0
    ? [...rest, event].sort(byStart)
    : rest;
}

/** Put back a meeting whose optimistic removal the server refused. It was on
 *  the list a moment ago, so it returns unconditionally, in time order. */
export function restoreMeeting(
  list: readonly CalendarEvent[],
  event: CalendarEvent,
): CalendarEvent[] {
  if (list.some((e) => e.id === event.id)) return [...list];
  return [...list, event].sort(byStart);
}
