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
  // Spec 8 §21 — one round. Each read gates itself and falls back to exactly
  // what the page used to substitute without read access (empty settings, no
  // keys, no activity), so the separate billing await is gone.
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
