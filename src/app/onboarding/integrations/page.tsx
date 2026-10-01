import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { listOwnIntegrationsForConnect } from "@/lib/db/integrations";
import { googleSignInEmail } from "@/lib/auth/google-identity";
import { IntegrationsStepClient } from "./IntegrationsStepClient";

/**
 * Onboarding integrations step — Dev Corrections §32–§35.
 *
 * Sits between the data-import steps and the plan step, so the three
 * connections are offered while the user is still setting the workspace up
 * rather than after they have landed in an empty dashboard.
 *
 * The connected-state is resolved here rather than in the client so a returning
 * OAuth bounce renders the "connected" card on first paint, with no flash of
 * the connect CTA for something the user has just finished connecting.
 */
export default async function OnboardingIntegrationsPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) redirect("/login");

  // Ungated — the user has no subscription yet at this step, and the gated
  // list would show every card as unconnected, even straight after an OAuth
  // bounce (see listOwnIntegrationsForConnect).
  const integrations = await listOwnIntegrationsForConnect();
  const isConnected = (id: string) =>
    integrations.some((i) => i.integrationId === id && i.state === "connected");

  return (
    <IntegrationsStepClient
      connected={{
        facebook: isConnected("facebook-lead-forms"),
        google: isConnected("google-calendar"),
        whatsapp: isConnected("whatsapp-waha"),
      }}
      googleAccount={googleSignInEmail(data?.claims)}
    />
  );
}
