"use server";

import { revalidatePath } from "next/cache";
import {
  createCalendar,
  createCalendarEvent,
  deleteCalendar,
  deleteCalendarEvent,
  listCalendars,
  listCalendarEvents,
  updateCalendar,
  updateCalendarEvent,
  type Calendar,
  type CalendarEvent,
  type CalendarEventInput,
  type CalendarInput,
} from "@/lib/db/calendars";
import {
  getGoogleCalendarConfig,
  saveGoogleCalendarConfig,
} from "@/lib/google-calendar/client";
import {
  pushCalendarMetadataToGoogle,
  pushCreateToGoogle,
  pushDeleteToGoogle,
  pushUpdateToGoogle,
} from "@/lib/google-calendar/push";

const touch = () => revalidatePath("/dashboard/calendar");

async function getEventRow(id: string): Promise<CalendarEvent | null> {
  const events = await listCalendarEvents();
  return events.find((e) => e.id === id) ?? null;
}

export async function createCalendarAction(
  input: CalendarInput,
): Promise<{ data?: Calendar; error?: string }> {
  const res = await createCalendar(input);
  if (!res.error) touch();
  return res;
}

/**
 * Server-action wrapper around `listCalendars`. Used by the contact
 * drawer's "Schedule Meeting" quick action so the inline `NewEventDialog`
 * can be populated without the contact page having to load every
 * calendar up-front. Returns whatever the DB layer returns — empty
 * array on error so the dialog can still render.
 */
export async function listCalendarsAction(): Promise<Calendar[]> {
  try {
    return await listCalendars();
  } catch {
    return [];
  }
}

/** Server-action wrapper around `listCalendarEvents`. Used by the
 *  contact drawer's "Attach existing meeting" picker. */
export async function listCalendarEventsAction(): Promise<CalendarEvent[]> {
  try {
    return await listCalendarEvents();
  } catch {
    return [];
  }
}

export async function updateCalendarAction(
  id: string,
  patch: Partial<CalendarInput>,
): Promise<{ data?: Calendar; error?: string }> {
  const before = (await listCalendars()).find((c) => c.id === id);
  const res = await updateCalendar(id, patch);
  if (!res.error && res.data && before?.externalCalendarId) {
    try {
      await pushCalendarMetadataToGoogle(res.data, {
        name: patch.name,
        color: patch.color,
      });
    } catch {
      /* Google push failure mustn't roll back the CRM edit. */
    }
  }
  if (!res.error) touch();
  return res;
}

export async function deleteCalendarAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await deleteCalendar(id);
  if (!res.error) touch();
  return res;
}

export async function createCalendarEventAction(
  input: CalendarEventInput,
): Promise<{ data?: CalendarEvent; error?: string }> {
  const res = await createCalendarEvent(input);
  if (res.error || !res.data) return res;

  try {
    const cfg = await getGoogleCalendarConfig();
    if (cfg) {
      const calendars = await listCalendars();
      const pushed = await pushCreateToGoogle(res.data, calendars);
      if (pushed) {
        const stamped = await updateCalendarEvent(res.data.id, {
          externalId: pushed.externalId,
          source: "google",
          sourceCalendarId: pushed.sourceCalendarId,
        });
        if (stamped.data) {
          touch();
          return { data: stamped.data };
        }
      }
    }
  } catch {
    /* CRM row exists; Google push can retry on next edit. */
  }

  touch();
  return res;
}

export async function updateCalendarEventAction(
  id: string,
  patch: Partial<CalendarEventInput>,
): Promise<{ data?: CalendarEvent; error?: string }> {
  const res = await updateCalendarEvent(id, patch);
  if (res.error || !res.data) return res;

  try {
    const cfg = await getGoogleCalendarConfig();
    if (cfg) {
      const calendars = await listCalendars();
      if (res.data.externalId) {
        await pushUpdateToGoogle(res.data, calendars);
      } else {
        const pushed = await pushCreateToGoogle(res.data, calendars);
        if (pushed) {
          const stamped = await updateCalendarEvent(res.data.id, {
            externalId: pushed.externalId,
            source: "google",
            sourceCalendarId: pushed.sourceCalendarId,
          });
          if (stamped.data) {
            touch();
            return { data: stamped.data };
          }
        }
      }
    }
  } catch {
    /* CRM update succeeded; Google push is best-effort. */
  }

  touch();
  return res;
}

/**
 * Re-create a previously-deleted event (used by the right-click
 * context-menu undo toast). Takes the original event payload back +
 * the original `external_id` / `source` so:
 *   - For local events: insert a fresh row with the same data.
 *   - For Google-sourced events: insert + REMOVE the external_id
 *     from the tombstones list so the next sync also re-imports
 *     correctly. Without the tombstone removal an undo would leave
 *     the next auto-sync skipping the event indefinitely.
 *
 * The new row has a new id (DB-generated) — the caller should
 * replace the in-memory copy with what we return here.
 */
export async function undeleteCalendarEventAction(input: {
  event: CalendarEventInput;
}): Promise<{ data?: CalendarEvent; error?: string }> {
  // Pull the tombstone (if any) BEFORE the insert. If the insert
  // fails we don't want to clear the tombstone — we'd resurrect the
  // event on the next sync without it actually being back in the CRM.
  let restoreTombstone: (() => Promise<void>) | null = null;
  if (input.event.source === "google" && input.event.externalId) {
    try {
      const cfg = await getGoogleCalendarConfig();
      if (cfg) {
        const existing = cfg.deleted_external_ids ?? [];
        if (existing.includes(input.event.externalId)) {
          const filtered = existing.filter(
            (id) => id !== input.event.externalId,
          );
          await saveGoogleCalendarConfig({
            ...cfg,
            deleted_external_ids: filtered,
          });
          // Capture a rollback in case the insert below fails.
          restoreTombstone = async () => {
            const snap = await getGoogleCalendarConfig();
            if (!snap) return;
            const ids = new Set(snap.deleted_external_ids ?? []);
            if (input.event.externalId) {
              ids.add(input.event.externalId);
            }
            await saveGoogleCalendarConfig({
              ...snap,
              deleted_external_ids: Array.from(ids),
            });
          };
        }
      }
    } catch {
      /* Best-effort tombstone removal — proceed with the insert. */
    }
  }

  const res = await createCalendarEvent(input.event);
  if (res.error || !res.data) {
    if (restoreTombstone) await restoreTombstone();
    return { error: res.error ?? "שחזור האירוע נכשל" };
  }
  touch();
  return { data: res.data };
}

export async function deleteCalendarEventAction(
  id: string,
): Promise<{ error?: string }> {
  const snapshot = await getEventRow(id);
  const calendars = await listCalendars();

  // Delete on Google first while we still have external ids.
  if (snapshot?.externalId) {
    try {
      const cfg = await getGoogleCalendarConfig();
      if (cfg) {
        await pushDeleteToGoogle(snapshot, calendars);
      }
    } catch {
      /* Fall through — CRM delete still proceeds; tombstone below. */
    }
  }

  const res = await deleteCalendarEvent(id);
  if (res.error) return res;

  // Tombstone when Google delete may have failed so pull won't resurrect.
  if (snapshot?.externalId) {
    try {
      const cfg = await getGoogleCalendarConfig();
      if (cfg) {
        const existing = new Set(cfg.deleted_external_ids ?? []);
        if (!existing.has(snapshot.externalId)) {
          existing.add(snapshot.externalId);
          await saveGoogleCalendarConfig({
            ...cfg,
            deleted_external_ids: Array.from(existing),
          });
        }
      }
    } catch {
      /* Best-effort tombstone. */
    }
  }

  touch();
  return res;
}
