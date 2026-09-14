import { IntegrationsView } from "@/components/dashboard/IntegrationsView";
import { billingReadAllowed } from "@/lib/billing/access";
import { listUserIntegrations } from "@/lib/db/integrations";
import {
  leadWebhooksState,
  mergeCatalogWithState,
} from "@/lib/db/integrations-catalog";
import { listLeadWebhooks } from "@/lib/db/lead-webhooks";

export default async function IntegrationsPage() {
  const canRead = await billingReadAllowed();
  const [states, webhooks] = canRead
    ? await Promise.all([listUserIntegrations(), listLeadWebhooks()])
    : [[], []];
  // The landing-page webhooks card has no user_integrations row; its state
  // comes from the team's webhooks. Appended last so it wins the merge.
  const integrations = mergeCatalogWithState([
    ...states,
    {
      integrationId: "lead-webhooks",
      state: leadWebhooksState(webhooks.map((w) => w.status)),
      config: {},
      connectedAt: null,
    },
  ]);
  return <IntegrationsView initial={integrations} />;
}
