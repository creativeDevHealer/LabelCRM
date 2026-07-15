import { BroadcastView } from "@/components/dashboard/BroadcastView";
import { billingReadAllowed } from "@/lib/billing/access";
import { listUserIntegrations } from "@/lib/db/integrations";

/**
 * Dev Corrections §8/§9 — Broadcast (תפוצות) screen.
 *
 * Server side we only resolve the Gmail connection state (needed for the
 * email channel card); everything else — contacts, WhatsApp status, running
 * broadcasts, history — is fetched by the client view through the broadcast
 * server actions, which do their own billing gating.
 */
export default async function BroadcastPage() {
  const canRead = await billingReadAllowed();
  const integrations = canRead ? await listUserIntegrations() : [];
  const gmail = integrations.find((i) => i.integrationId === "gmail");
  const gmailEmail =
    typeof gmail?.config?.email === "string" ? gmail.config.email : "";

  return (
    <BroadcastView
      gmailConnected={gmail?.state === "connected"}
      gmailEmail={gmailEmail}
      qaBypass={process.env.BROADCAST_QA_BYPASS === "1"}
    />
  );
}
