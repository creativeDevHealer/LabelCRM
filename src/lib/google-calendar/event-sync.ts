/**
 * BUG-014 — Label → Google propagation for one event change, by calendar.
 * Server-only.
 *
 * `planGoogleSync` (pure) decides; this module executes the plan against
 * Google and tells the caller what to stamp back on the Label row. Google
 * failures never undo the Label change — the row is saved either way, and a
 * Google copy we could not remove is tombstoned so the importer doesn't pull
 * it back.
 *
 * Used by the calendar server actions and by the assistant's meeting tools,
 * so every Label write path follows the same rule.
 */

import type {
  Calendar,
  CalendarEvent,
  CalendarEventInput,
} from "@/lib/db/calendar-types";
import {
  deleteGoogleCalendarEvent,
  deleteGoogleTask,
  getGoogleCalendarConfig,
  listGoogleTaskLists,
  moveGoogleCalendarEvent,
  saveGoogleCalendarConfig,
} from "@/lib/google-calendar/client";
import {
  pushCreateToGoogle,
  pushUpdateToGoogle,
} from "@/lib/google-calendar/push";
import {
  planGoogleSync,
  type GoogleLocation,
  type SyncPlan,
} from "@/lib/google-calendar/sync-plan";

export type SyncOutcome = {
  /** Fields to write back on the Label row (null = nothing). */
  stamp: Partial<CalendarEventInput> | null;
  /** The event's Google copy was removed. */
  googleDeleted: boolean;
  /** Google ids the importer must not resurrect. */
  tombstones: string[];
};

const NONE: SyncOutcome = { stamp: null, googleDeleted: false, tombstones: [] };

/** Remove an event / task from wherever it lives in Google. */
export async function deleteAtGoogleLocation(loc: GoogleLocation): Promise<void> {
  if (loc.kind === "task") {
    let list = loc.containerId;
    if (!list) list = (await listGoogleTaskLists())[0]?.id ?? null;
    if (!list) return;
    await deleteGoogleTask({ taskListId: list, taskId: loc.externalId });
    return;
  }
  await deleteGoogleCalendarEvent({
    calendarId: loc.containerId ?? "primary",
    eventId: loc.externalId,
  });
}

const UNLINK: Partial<CalendarEventInput> = {
  externalId: null,
  source: "local",
  sourceCalendarId: null,
};

async function createIn(
  after: CalendarEvent,
  calendars: Calendar[],
  requestMeet: boolean,
): Promise<Partial<CalendarEventInput> | null> {
  const pushed = await pushCreateToGoogle(after, calendars, { requestMeet });
  if (!pushed) return null;
  return {
    externalId: pushed.externalId,
    source: "google",
    sourceCalendarId: pushed.sourceCalendarId,
    ...(pushed.meetLink ? { meetLink: pushed.meetLink } : {}),
  };
}

/** Execute a plan. Never throws. */
export async function applyGooglePlan(
  plan: SyncPlan,
  after: CalendarEvent | null,
  calendars: Calendar[],
  opts: { requestMeet?: boolean } = {},
): Promise<SyncOutcome> {
  const requestMeet = opts.requestMeet === true;
  try {
    switch (plan.op) {
      case "none":
        return NONE;

      case "create": {
        if (!after) return NONE;
        return { ...NONE, stamp: await createIn(after, calendars, requestMeet) };
      }

      case "update": {
        if (!after) return NONE;
        const res = await pushUpdateToGoogle(
          { ...after, sourceCalendarId: plan.at.containerId ?? after.sourceCalendarId },
          calendars,
          { requestMeet },
        );
        return {
          ...NONE,
          stamp: res && res.meetLink ? { meetLink: res.meetLink } : null,
        };
      }

      case "move": {
        if (!after) return NONE;
        try {
          await moveGoogleCalendarEvent({
            calendarId: plan.from.containerId ?? "primary",
            eventId: plan.from.externalId,
            destination: plan.to.googleCalendarId,
          });
          await pushUpdateToGoogle(
            { ...after, sourceCalendarId: plan.to.googleCalendarId },
            calendars,
            { requestMeet },
          );
          return { ...NONE, stamp: { sourceCalendarId: plan.to.googleCalendarId } };
        } catch {
          // Google refused the move — fall back to delete + create.
          return applyGooglePlan(
            { op: "recreate", from: plan.from, to: plan.to },
            after,
            calendars,
            opts,
          );
        }
      }

      case "delete": {
        let googleDeleted = false;
        try {
          await deleteAtGoogleLocation(plan.from);
          googleDeleted = true;
        } catch {
          /* tombstoned below */
        }
        return {
          stamp: after ? UNLINK : null,
          googleDeleted,
          tombstones: [plan.from.externalId],
        };
      }

      case "recreate": {
        try {
          await deleteAtGoogleLocation(plan.from);
        } catch {
          /* tombstoned below */
        }
        if (!after) return { ...NONE, tombstones: [plan.from.externalId] };
        const created = await createIn(
          { ...after, externalId: null, source: "local", sourceCalendarId: null },
          calendars,
          requestMeet,
        );
        return {
          stamp: created ?? UNLINK,
          googleDeleted: false,
          tombstones: [plan.from.externalId],
        };
      }
    }
  } catch {
    // Google push is best-effort; the Label write already happened.
  }
  return NONE;
}

/** Plan + execute for a Label change. */
export async function syncEventToGoogle(
  before: CalendarEvent | null,
  after: CalendarEvent | null,
  calendars: Calendar[],
  opts: { requestMeet?: boolean } = {},
): Promise<SyncOutcome> {
  const plan = planGoogleSync(before, after, calendars);
  if (plan.op === "none") return NONE;
  const outcome = await applyGooglePlan(plan, after, calendars, opts);
  if (outcome.tombstones.length > 0) await addTombstones(outcome.tombstones);
  return outcome;
}

/** Remember Google ids the importer must skip (the user removed them from
 *  Label; the Google copy may still exist). Best-effort. */
export async function addTombstones(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    const cfg = await getGoogleCalendarConfig();
    if (!cfg) return;
    const existing = new Set(cfg.deleted_external_ids ?? []);
    const before = existing.size;
    for (const id of ids) existing.add(id);
    if (existing.size === before) return;
    await saveGoogleCalendarConfig({
      ...cfg,
      deleted_external_ids: Array.from(existing),
    });
  } catch {
    /* best-effort */
  }
}
