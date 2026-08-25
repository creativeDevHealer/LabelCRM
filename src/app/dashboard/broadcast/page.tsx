import { BroadcastView } from "@/components/dashboard/BroadcastView";
import { billingReadAllowed } from "@/lib/billing/access";
import { listUserIntegrations } from "@/lib/db/integrations";
import { hasFeature } from "@/lib/entitlements/server";
import { FeatureUpgradeState } from "@/components/dashboard/FeatureUpgradeState";

/**
 * Dev Corrections §8/§9 — Broadcast (תפוצות) screen.
 *
 * Server side we only resolve the Gmail connection state (needed for the
 * email channel card); everything else — contacts, WhatsApp status, running
 * broadcasts, history — is fetched by the client view through the broadcast
 * server actions, which do their own billing gating.
 */
export default async function BroadcastPage() {
  // §8.5 — "Broadcasts unavailable" on בסיסי. Same upgrade state the projects
  // screen uses, for the same reason: an empty composer would invite the user
  // to build a campaign the plan will refuse to send.
  if (!(await hasFeature("broadcasts"))) {
    return (
      <FeatureUpgradeState
        featureName="תפוצות"
        description="שליחת תפוצות באימייל ובוואטסאפ זמינה בחבילת צמיחה ומעלה."
        requiredPlanId="growth"
        highlights={[
          "שליחה לקבוצות אנשי קשר שיצרתם במערכת",
          "תפוצות באימייל ובוואטסאפ מאותו מסך",
          "מכסה חודשית מורחבת בחבילת צמיחה",
        ]}
      />
    );
  }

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
