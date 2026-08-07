import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { billingReadAllowed } from "@/lib/billing/access";
import { getCurrentProfile } from "@/lib/db/profile";
import { getDashboardSnapshot, defaultDashboardRange } from "@/lib/db/dashboard";
import { getDashboardLayout } from "@/lib/db/dashboard-layout";
import { DashboardView } from "@/components/dashboard/DashboardView";

/**
 * Spec 15 — Dashboard.
 *
 * Server component: enforces auth + onboarding redirects, then fetches
 * the dashboard snapshot in a single round-trip and hands it to the
 * client-side `DashboardView` for rendering + customization.
 *
 * The page used to render a profile-info card; that's been replaced
 * with the full CRM dashboard (KPIs, charts, urgent tasks, upcoming
 * meetings, active pipeline, AI insights).
 */
export default async function DashboardPage() {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  if (!claims?.sub) redirect("/login");

  const userMetadata = claims.user_metadata as
    | { onboarding_completed?: boolean }
    | undefined;
  // Routing check uses user_metadata to stay in sync with the proxy
  // (which also reads from there). The `profiles` row is the data
  // source — its own `onboarding_completed` column is informational,
  // not the routing key.
  if (userMetadata?.onboarding_completed !== true) {
    redirect("/onboarding");
  }

  const userEmail = (claims.email as string | undefined) ?? "";
  const profile = await getCurrentProfile();
  const canRead = await billingReadAllowed();
  // Read with the snapshot, not from the client after mount: a layout that
  // arrives later means hidden widgets render on every reload and then vanish.
  const layout = canRead ? await getDashboardLayout() : null;
  const snapshot = canRead
    ? await getDashboardSnapshot()
    : {
        kpis: [],
        leadSources: [],
        monthlyRevenue: [],
        urgentTasks: [],
        upcomingMeetings: [],
        activePipelineItems: [],
        aiInsights: [],
        range: defaultDashboardRange(),
      };

  // Greeting uses the profile's first name when set, otherwise falls
  // back to the email's local part. Avoids "Hello, undefined!" on
  // accounts that haven't filled in their profile yet.
  const greetingName =
    extractFirstName(profile?.full_name) ?? userEmail.split("@")[0] ?? "";

  return (
    <DashboardView
      greetingName={greetingName}
      snapshot={snapshot}
      initialLayout={layout}
    />
  );
}

function extractFirstName(fullName: string | null | undefined): string | null {
  if (!fullName) return null;
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return parts[0] ?? null;
}
