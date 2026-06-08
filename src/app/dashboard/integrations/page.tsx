import { IntegrationsView } from "@/components/dashboard/IntegrationsView";
import { listUserIntegrations } from "@/lib/db/integrations";
import { mergeCatalogWithState } from "@/lib/db/integrations-catalog";

export default async function IntegrationsPage() {
  const states = await listUserIntegrations();
  const integrations = mergeCatalogWithState(states);
  return <IntegrationsView initial={integrations} />;
}
