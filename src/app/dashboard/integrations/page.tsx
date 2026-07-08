import { IntegrationsView } from "@/components/dashboard/IntegrationsView";
import { billingReadAllowed } from "@/lib/billing/access";
import { listUserIntegrations } from "@/lib/db/integrations";
import { mergeCatalogWithState } from "@/lib/db/integrations-catalog";

export default async function IntegrationsPage() {
  const canRead = await billingReadAllowed();
  const states = canRead ? await listUserIntegrations() : [];
  const integrations = mergeCatalogWithState(states);
  return <IntegrationsView initial={integrations} />;
}
