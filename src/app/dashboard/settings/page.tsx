import { SettingsView } from "@/components/dashboard/SettingsView";
import { billingReadAllowed } from "@/lib/billing/access";
import {
  getSystemSettings,
  listActivityLog,
  listApiKeys,
} from "@/lib/db/settings";
import { EMPTY_SYSTEM_SETTINGS } from "@/lib/db/settings-types";

// Activity log is volatile (every signin / signout appends a row).
// Default Next caching would stale the list aggressively — force
// dynamic rendering so each navigation fetches the latest rows.
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const canRead = await billingReadAllowed();
  const [settings, apiKeys, activity] = canRead
    ? await Promise.all([
        getSystemSettings(),
        listApiKeys(),
        listActivityLog(50),
      ])
    : [EMPTY_SYSTEM_SETTINGS, [], []];
  return (
    <SettingsView
      initialSettings={settings}
      initialApiKeys={apiKeys}
      initialActivity={activity}
    />
  );
}
