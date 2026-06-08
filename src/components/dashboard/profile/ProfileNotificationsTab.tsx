"use client";

import { NotificationsTab } from "@/components/dashboard/settings/NotificationsTab";
import type { NotificationPreferences } from "@/lib/db/settings-types";

/**
 * Thin wrapper around the existing `NotificationsTab` so the personal
 * profile and the system settings surfaces share the exact same
 * toggle/checkbox UI, save flow, and DB pipeline. Notification prefs
 * are workspace-scoped and the personal-profile page is the workspace
 * owner's own view of them.
 */
export function ProfileNotificationsTab({
  initial,
}: {
  initial: NotificationPreferences;
}) {
  return <NotificationsTab initial={initial} />;
}
