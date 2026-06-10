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

const touch = () => revalidatePath("/dashboard/calendar");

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
  const res = await updateCalendar(id, patch);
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
  if (!res.error) touch();
  return res;
}

export async function updateCalendarEventAction(
  id: string,
  patch: Partial<CalendarEventInput>,
): Promise<{ data?: CalendarEvent; error?: string }> {
  const res = await updateCalendarEvent(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deleteCalendarEventAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await deleteCalendarEvent(id);
  if (!res.error) touch();
  return res;
}
