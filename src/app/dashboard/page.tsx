import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { billingReadAllowed } from "@/lib/billing/access";
import { getCurrentProfile } from "@/lib/db/profile";
import {
  defaultDashboardRange,
  emptyDashboardSnapshot,
  getDashboardSnapshot,
} from "@/lib/db/dashboard";
import {
  EMPTY_DASHBOARD_SETUP,
  getDashboardSetup,
} from "@/lib/db/dashboard-setup";
import { getDashboardLayout } from "@/lib/db/dashboard-layout";
import { DashboardView } from "@/components/dashboard/DashboardView";
import { canViewTeamAiInsightsHere } from "@/lib/db/ai-insights";
import { scopeSnapshotInsights } from "@/lib/ai/dashboard-insights-service";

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
  // Spec 8 §21 — everything below is independent, so it runs at once
  // instead of profile → billing → layout → snapshot in sequence. Each
  // data read gates itself (crmReadAllowed, memoized with the billing read
  // gate), and `canRead` still decides what is handed to the view, so a
  // gated team gets exactly the empty dashboard it got before.
  //
  // The layout is read with the snapshot, not from the client after mount:
  // a layout that arrives later means hidden widgets render on every reload
  // and then vanish.
  const [profile, canRead, savedLayout, liveSnapshot, liveSetup, canViewTeamAi] =
    await Promise.all([
      getCurrentProfile(),
      billingReadAllowed(),
      getDashboardLayout(),
      getDashboardSnapshot(),
      getDashboardSetup(),
      // Personal vs Team AI insights — the Team toggle + team-wide insight
      // content only for the owner / roles with "צפייה בתובנות AI של הצוות".
      canViewTeamAiInsightsHere(),
    ]);
  const layout = canRead ? savedLayout : null;
  const snapshot = canRead
    ? scopeSnapshotInsights(liveSnapshot, canViewTeamAi)
    : emptyDashboardSnapshot(defaultDashboardRange());
  const setup = canRead ? liveSetup : EMPTY_DASHBOARD_SETUP;

  // Greeting uses the profile's first name when set, otherwise falls
  // back to the email's local part. Avoids "Hello, undefined!" on
  // accounts that haven't filled in their profile yet.
  const greetingName =
    extractFirstName(profile?.full_name) ?? userEmail.split("@")[0] ?? "";

  return (
    <DashboardView
      greetingName={greetingName}
      currentUserName={profile?.full_name?.trim() || "אני"}
      snapshot={snapshot}
      canViewTeamInsights={canViewTeamAi}
      initialLayout={layout}
      setup={setup}
    />
  );
}

function extractFirstName(fullName: string | null | undefined): string | null {
  if (!fullName) return null;
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return parts[0] ?? null;
}
