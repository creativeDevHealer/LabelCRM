import { SettingsView } from "@/components/dashboard/SettingsView";
import {
  getSystemSettings,
  listActivityLog,
  listApiKeys,
} from "@/lib/db/settings";

// Activity log is volatile (every signin / signout appends a row).
// Default Next caching would stale the list aggressively — force
// dynamic rendering so each navigation fetches the latest rows.
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  // Notifications live on /dashboard/profile — they're per-user, not
  // system-wide — so this page loads only the general + security +
  // billing resources.
  const [settings, apiKeys, activity] = await Promise.all([
    getSystemSettings(),
    listApiKeys(),
    listActivityLog(50),
  ]);
  return (
    <SettingsView
      initialSettings={settings}
      initialApiKeys={apiKeys}
      initialActivity={activity}
    />
  );
}
