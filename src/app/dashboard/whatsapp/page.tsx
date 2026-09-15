import { WhatsAppView } from "@/components/dashboard/WhatsAppView";
import { listContactStatuses } from "@/lib/db/contact-statuses";
import { hasFeature } from "@/lib/entitlements/server";
import { FeatureUpgradeState } from "@/components/dashboard/FeatureUpgradeState";

/**
 * Spec 8 / 10.1 — WhatsApp module.
 *
 * The route was feature-flagged off while the backend was undecided. WAHA is
 * now that backend (docs/waha-setup.md), so the page renders the real inbox:
 * conversations persisted by the WAHA webhook, with replies sent through the
 * same provider the broadcast worker uses.
 *
 * On the client's original ask for "WhatsApp Web inside the system": embedding
 * web.whatsapp.com remains impossible — it serves `X-Frame-Options: DENY` and
 * `frame-ancestors 'none'`. We render our own inbox over the WAHA session
 * instead, which also satisfies the harder half of the request (several team
 * members sharing one number) because the conversation rows are team-scoped
 * rather than bound to a single linked device.
 *
 * The view self-gates: with no connected session it shows the QR connect panel
 * rather than an empty inbox, so the route is safe to reach at any time.
 */
export default async function WhatsAppPage() {
  // Dev Corrections §1/§2 — the conversation list paints a CRM status chip on
  // every row and filters by status, so it needs the team's configured status
  // list (names AND colours). Fetched here rather than from the client so the
  // first paint already has them: chips that appear a beat after the rows do
  // read as the list jumping.
  //
  // Spec 8 §21 — fetched alongside the plan check instead of after it; the
  // statuses read is tiny, gates itself, and is simply unused on the upgrade
  // screen.
  const [included, statuses] = await Promise.all([
    hasFeature("whatsapp"),
    listContactStatuses(),
  ]);

  // §7 usage table — וואטסאפ is "לא כלול" on בסיסי and "כלול" on צמיחה and
  // מתקדם. The view's own QR panel gates on the SESSION, which is a different
  // question from whether the plan includes the feature at all.
  if (!included) {
    return (
      <FeatureUpgradeState
        featureName="צ'אט וואטסאפ"
        description="ניהול שיחות וואטסאפ מתוך Label זמין בחבילת צמיחה ומעלה."
        requiredPlanId="growth"
        highlights={[
          "שיחות עם לקוחות ישירות מתוך המערכת",
          "מספר אחד משותף לכל חברי הצוות",
          "תפוצות בוואטסאפ לקבוצות אנשי קשר",
        ]}
      />
    );
  }
  return <WhatsAppView statuses={statuses} />;
}
