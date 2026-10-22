/**
 * Label-side calendar writes that keep Google in step (BUG-014). Server-only.
 *
 * Every write is decided by the event's CALENDAR (see sync-plan.ts):
 *   - Google calendar → mirrored to that Google calendar (create / edit /
 *     move / delete / restore);
 *   - local calendar  → stays in Label.
 * The Label write always happens first and is never rolled back because
 * Google failed.
 *
 * Removing a whole calendar is different on purpose: for a connected Google
 * calendar it is "Remove from Label" — the Label copy goes to the Recycle Bin
 * and that Google calendar is excluded from the import; nothing is ever
 * deleted in Google (see removeCalendarFromLabel).
 */

import {
  createCalendarEvent,
  deleteCalendar,
  deleteCalendarEvent,
  listCalendarEvents,
  listCalendars,
  updateCalendarEvent,
  type Calendar,
  type CalendarEvent,
  type CalendarEventInput,
} from "@/lib/db/calendars";
import { syncEventToGoogle } from "@/lib/google-calendar/event-sync";
import {
  clearRemovedGoogleCalendars,
  recordRemovedGoogleCalendar,
} from "@/lib/google-calendar/removed-calendars";
import { patchRecycleBinMeta } from "@/lib/recycle-bin/server";

async function eventRow(id: string): Promise<CalendarEvent | null> {
  const events = await listCalendarEvents();
  const row = events.find((e) => e.id === id);
  // A copy: the "before" state must not change when the row is updated.
  return row ? { ...row } : null;
}

async function stampIfNeeded(
  saved: CalendarEvent,
  stamp: Partial<CalendarEventInput> | null,
): Promise<CalendarEvent> {
  if (!stamp || Object.keys(stamp).length === 0) return saved;
  const res = await updateCalendarEvent(saved.id, stamp);
  return res.data ?? saved;
}

export async function createEventSynced(
  input: CalendarEventInput,
  opts: { addMeet?: boolean } = {},
): Promise<{ data?: CalendarEvent; error?: string }> {
  const res = await createCalendarEvent(input);
  if (res.error || !res.data) return res;
  try {
    const calendars = await listCalendars();
    const out = await syncEventToGoogle(null, res.data, calendars, {
      requestMeet: opts.addMeet === true,
    });
    return { data: await stampIfNeeded(res.data, out.stamp) };
  } catch {
    return res;
  }
}

export async function updateEventSynced(
  id: string,
  patch: Partial<CalendarEventInput>,
  opts: { addMeet?: boolean } = {},
): Promise<{ data?: CalendarEvent; error?: string }> {
  const before = await eventRow(id);
  const res = await updateCalendarEvent(id, patch);
  if (res.error || !res.data) return res;
  try {
    const calendars = await listCalendars();
    // Only ask for a Meet room when the user asked AND there isn't one.
    const requestMeet = opts.addMeet === true && !res.data.meetLink;
    const out = await syncEventToGoogle(before, res.data, calendars, { requestMeet });
    return { data: await stampIfNeeded(res.data, out.stamp) };
  } catch {
    return res;
  }
}

/**
 * Recycle Bin + Google: the event moves to the bin FIRST (if that fails
 * nothing else happens), then — only for an event of a Google calendar — its
 * Google copy is deleted. The bin entry records `meta.googleDeleted`, so a
 * restore re-creates it in Google.
 */
export async function deleteEventSynced(
  id: string,
): Promise<{ error?: string; binIds?: string[] }> {
  const snapshot = await eventRow(id);
  const res = await deleteCalendarEvent(id, { meta: { googleDeleted: false } });
  if (res.error || !snapshot) return res;
  try {
    const calendars = await listCalendars();
    const out = await syncEventToGoogle(snapshot, null, calendars);
    if (out.googleDeleted && res.binIds?.length) {
      await patchRecycleBinMeta(res.binIds, { googleDeleted: true });
    }
  } catch {
    /* Google is best-effort; the event is in the bin. */
  }
  return res;
}

/** A Label calendar that mirrors a Google calendar (or Google Tasks). */
export function isGoogleCalendar(cal: Pick<Calendar, "externalCalendarId">): boolean {
  return !!cal.externalCalendarId;
}

/**
 * Delete a local calendar / REMOVE a connected Google calendar from Label.
 *
 * Both go to the Recycle Bin as one entry. Neither ever calls Google: for a
 * Google calendar that would delete the user's real Google events. Instead
 * the Google calendar is recorded as removed for this team, and the importer
 * skips it until the bin entry is restored or Google is reconnected.
 */
export async function removeCalendarFromLabel(
  id: string,
): Promise<{ error?: string; binIds?: string[]; google?: boolean }> {
  const cal = (await listCalendars()).find((c) => c.id === id) ?? null;
  const external = cal?.externalCalendarId ?? null;
  // Record the exclusion BEFORE the calendar disappears, so a sync running
  // in between can't re-create its mirror; undo it if the removal fails.
  if (external) await recordRemovedGoogleCalendar({ externalCalendarId: external, calendarId: id });
  const res = await deleteCalendar(id);
  if (res.error) {
    if (external) await clearRemovedGoogleCalendars({ externalCalendarIds: [external] });
    return res;
  }
  return { ...res, google: !!external };
}
