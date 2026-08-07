import * as React from "react";
import { Sidebar } from "@/components/dashboard/Sidebar";
import { Header } from "@/components/dashboard/Header";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { BillingGuard } from "@/components/dashboard/BillingGuard";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/db/profile";
import { getCurrentTeam, getMyTeamPermissions } from "@/lib/db/teams";
import { PermissionsProvider } from "@/lib/permissions/PermissionsProvider";
import { occupationLabel } from "@/lib/occupations";
import { resolveBillingGate } from "@/lib/billing/access";
import { getCurrentSubscription } from "@/lib/db/billing";
import { subscriptionGrantsAccess } from "@/lib/db/billing-types";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Auth is already enforced by middleware before /dashboard renders, so we
  // can trust that claims.sub exists here. Fall back to empty string just in
  // case — Sidebar will then skip localStorage persistence.
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub ?? "";
  const email = (data?.claims?.email as string | undefined) ?? "";
  const profile = await getCurrentProfile();
  const currentTeam = await getCurrentTeam();
  // Role-based UI gating (Phase 2). RLS is the enforcement boundary; this
  // just tells client components which controls to render.
  const permissions = await getMyTeamPermissions();

  // Access enforcement is opt-in (BILLING_ENFORCE=true) and only meaningful
  // when Tranzila is configured — otherwise there's no way to pay, so we
  // never gate. This prevents a config-less deploy from locking everyone out.
  const {
    enforced: enforceBilling,
    hasAccess,
    subscription,
    canStartTrial,
    grace,
  } = await resolveBillingGate();

  // Dev Corrections §16 + client request (2026-07-17): the sidebar upgrade
  // upsell is fully hidden for now. The card/pill components and the
  // trial/subscription logic below are kept so re-enabling is a one-line
  // change (drop the `&& false`).
  const currentSubscription = await getCurrentSubscription();
  const showUpgrade =
    !(
      currentSubscription?.trialActive ||
      subscriptionGrantsAccess(currentSubscription)
    ) && false;

  // Name fallback chain: profiles.full_name (set during onboarding) →
  // OAuth metadata (Google etc. store the display name here) → email.
  const userMeta =
    (data?.claims?.user_metadata as
      | { full_name?: string; name?: string }
      | undefined) ?? {};
  const fullName =
    profile?.full_name?.trim() ||
    userMeta.full_name?.trim() ||
    userMeta.name?.trim() ||
    email;

  return (
    // Browser auto-translate is allowed on the dashboard tree (Chrome's
    // "Translate this page" works). `suppressHydrationWarning` is set on
    // the root because the translation extension rewrites text nodes
    // after the server-rendered HTML reaches the client but before React
    // hydrates — without the suppression React warns about a content
    // mismatch on every translated string. Specific data that must NOT
    // be translated (document numbers, brand identifiers, URLs) still
    // opts out via per-element `translate="no"`.
    <div
      dir="rtl"
      suppressHydrationWarning
      className="flex h-dvh overflow-hidden bg-[var(--color-bg-soft)]"
    >
      <PermissionsProvider value={permissions}>
      <DashboardShell
        sidebar={<Sidebar userId={userId} showUpgrade={showUpgrade} />}
        header={
          <Header
            fullName={fullName}
            // Role caption + avatar source come from the same profile row
            // the /dashboard/profile page edits. Falling back to occupation
            // (set during onboarding, stored as an English slug — resolved
            // to its Hebrew label) when no explicit role was saved yet.
            role={
              profile?.role?.trim() ||
              occupationLabel(profile?.occupation, profile?.occupation_other) ||
              undefined
            }
            avatarUrl={profile?.avatar_url || null}
            currentTeamName={currentTeam?.name ?? ""}
          />
        }
      >
        <BillingGuard
          subscription={subscription}
          enforced={enforceBilling}
          canStartTrial={canStartTrial}
          grace={grace}
        />
        {/* When enforcement is on and access has lapsed we deliberately do NOT
            render protected pages — BillingGuard's paywall overlays the empty
            area, and no page data is fetched/streamed server-side. */}
        <main className="scrollbar-modern flex-1 overflow-y-auto bg-white">
          {!enforceBilling || hasAccess ? children : null}
        </main>
      </DashboardShell>
      </PermissionsProvider>
    </div>
  );
}
