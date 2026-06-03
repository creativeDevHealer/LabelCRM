"use server";

import { revalidatePath } from "next/cache";
import {
  createCalendar,
  createCalendarEvent,
  deleteCalendar,
  deleteCalendarEvent,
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
