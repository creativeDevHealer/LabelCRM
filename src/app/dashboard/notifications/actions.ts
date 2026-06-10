"use server";

import { revalidatePath } from "next/cache";
import {
  countUnreadNotifications,
  createNotification,
  deleteAllNotifications,
  deleteNotification,
  getNotificationPreferenceMap,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  markNotificationUnread,
  setNotificationPreference,
  type Notification,
  type NotificationInput,
} from "@/lib/db/notifications";
import type { NotificationDomain } from "@/lib/db/notification-types";

const touch = () => revalidatePath("/dashboard", "layout");

/** Spec 14 — list the current user's notifications (newest first). */
export async function listNotificationsAction(): Promise<Notification[]> {
  try {
    return await listNotifications();
  } catch {
    return [];
  }
}

/** Spec 14 — cheap badge count for the bell. */
export async function countUnreadNotificationsAction(): Promise<number> {
  try {
    return await countUnreadNotifications();
  } catch {
    return 0;
  }
}

export async function markNotificationReadAction(
  id: string,
): Promise<{ data?: Notification; error?: string }> {
  const res = await markNotificationRead(id);
  if (!res.error) touch();
  return res;
}

export async function markNotificationUnreadAction(
  id: string,
): Promise<{ data?: Notification; error?: string }> {
  const res = await markNotificationUnread(id);
  if (!res.error) touch();
  return res;
}

export async function markAllNotificationsReadAction(): Promise<{
  error?: string;
}> {
  const res = await markAllNotificationsRead();
  if (!res.error) touch();
  return res;
}

export async function deleteNotificationAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await deleteNotification(id);
  if (!res.error) touch();
  return res;
}

export async function deleteAllNotificationsAction(): Promise<{
  error?: string;
}> {
  const res = await deleteAllNotifications();
  if (!res.error) touch();
  return res;
}

/**
 * Spec 14 — server-side fan-out. Event sources (task assigned,
 * document signed, pipeline stage moved) call this directly. Not
 * exposed to clients beyond the fan-out paths the dashboard itself
 * controls.
 */
export async function createNotificationAction(
  input: NotificationInput,
): Promise<{ data?: Notification; error?: string; muted?: boolean }> {
  const res = await createNotification(input);
  if (!res.error && res.data) touch();
  return res;
}

/* ---------------------- Preferences ---------------------- */

export async function getNotificationPreferencesAction(): Promise<
  Record<NotificationDomain, boolean>
> {
  try {
    return await getNotificationPreferenceMap();
  } catch {
    return {
      task: true,
      document: true,
      pipeline: true,
      calendar: true,
      contact: true,
      system: true,
    };
  }
}

export async function setNotificationPreferenceAction(
  category: NotificationDomain,
  enabled: boolean,
): Promise<{ error?: string }> {
  const res = await setNotificationPreference(category, enabled);
  if (res.error) return { error: res.error };
  // No `touch()` here — preferences live OUTSIDE the dashboard
  // revalidation surface; the UI re-fetches on demand.
  return {};
}
