import * as React from "react";
import { Sidebar } from "@/components/dashboard/Sidebar";
import { Header } from "@/components/dashboard/Header";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { BillingGuard } from "@/components/dashboard/BillingGuard";
import { BillingPaywall } from "@/components/dashboard/BillingPaywall";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/db/profile";
import { getCurrentTeam, getMyTeamPermissions } from "@/lib/db/teams";
import { PermissionsProvider } from "@/lib/permissions/PermissionsProvider";
import { fullPermissions } from "@/lib/permissions/types";
import { occupationLabel } from "@/lib/occupations";
import { resolveBillingGate } from "@/lib/billing/access";
import { resolvePaywallContext } from "@/lib/billing/paywall-context";
import { getCurrentSubscription } from "@/lib/db/billing";
import { subscriptionGrantsAccess } from "@/lib/db/billing-types";
import { canSeeSuperAdminLink } from "@/lib/superadmin/access";
import { getActiveImpersonation } from "@/lib/superadmin/impersonation";
import { activeAnnouncementFor } from "@/lib/superadmin/announcements";
import { ImpersonationBanner } from "@/components/dashboard/ImpersonationBanner";
import { AnnouncementBanner } from "@/components/dashboard/AnnouncementBanner";
import { UpgradeLimitDialog } from "@/components/dashboard/UpgradeLimitDialog";
import { WalkthroughHost } from "@/components/walkthrough/WalkthroughHost";
import { AssistantWidget } from "@/components/dashboard/AssistantWidget";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Auth is already enforced by middleware before /dashboard renders, so we
  // can trust that claims.sub exists here. Fall back to empty string just in
  // case — Sidebar will then skip localStorage persistence.
  const supabase = await createClient();
  // Access enforcement is opt-in (BILLING_ENFORCE=true) and only meaningful
  // when Tranzila is configured — otherwise there's no way to pay, so we
  // never gate. This prevents a config-less deploy from locking everyone out.
  //
  // Resolved before the profile / team / permissions / announcement fan-out
  // below, none of which the paywall renders, so a gated team skips it. It
  // does run alongside the claims read (Spec 8 §21) — neither needs the other.
  const [
    { data },
    {
      enforced: enforceBilling,
      hasAccess,
      subscription,
      canStartTrial,
      grace,
    },
  ] = await Promise.all([supabase.auth.getClaims(), resolveBillingGate()]);
  const userId = data?.claims?.sub ?? "";
  const email = (data?.claims?.email as string | undefined) ?? "";

  // No access → the paywall REPLACES the shell rather than overlaying it.
  // Returning early is what makes that true: no sidebar, no header, no
  // protected page fetched or streamed server-side, and nothing of the app
  // visible behind the wall. It also applies uniformly to every dashboard
  // route, /dashboard/settings included — a gated user has exactly one screen
  // and one action, so there is no half-open UI to navigate around.
  //
  // Because the header goes with the shell, the paywall inherits two of its
  // jobs: telling a non-owner who can actually pay, and offering the team
  // switcher so a member of several workspaces isn't locked inside the one
  // that lapsed. `resolvePaywallContext` supplies both.
  if (enforceBilling && !hasAccess) {
    return (
      <BillingPaywall
        canStartTrial={canStartTrial}
        grace={grace}
        context={await resolvePaywallContext(userId)}
      />
    );
  }

  // Spec 8 §21 — these used to run one after another; none needs another's
  // result. getCurrentSubscription is memoized, so when enforcement is on it
  // reuses the gate's read instead of repeating it.
  const [
    profile,
    currentTeam,
    // §23/§24 — is this user a Super Admin currently inside a customer
    // workspace? Returns null immediately for everyone else, which is every
    // request except a handful.
    impersonation,
    // §3 — whether the sidebar offers a way back into the console. Whitelist
    // check only; /admin still runs the full guard, so this is presentation.
    isSuperAdmin,
    currentSubscription,
  ] = await Promise.all([
    getCurrentProfile(),
    getCurrentTeam(),
    getActiveImpersonation(userId),
    canSeeSuperAdminLink(),
    getCurrentSubscription(),
  ]);

  // Role-based UI gating (Phase 2). RLS is the enforcement boundary; this
  // just tells client components which controls to render.
  //
  // A Super Admin holds no membership row in the customer's team, so
  // `getMyTeamPermissions()` correctly resolves them to read-only — which is
  // exactly right for §23's "View Workspace" and exactly wrong for §24's
  // "Login as Admin", where the point is to be able to fix something. The
  // override matches the UI to what `writable_team_ids` already permits, so
  // the buttons that render are the buttons that work.
  //
  // §30 — the system announcement banner, if one targets this user right
  // now. Needs the team, so it pairs with the permissions lookup.
  const [permissions, announcement] = await Promise.all([
    impersonation?.mode === "admin" && currentTeam
      ? fullPermissions(currentTeam.id)
      : getMyTeamPermissions(),
    activeAnnouncementFor({
      userId,
      teamId: currentTeam?.id ?? null,
    }),
  ]);

  // Dev Corrections §16 + client request (2026-07-17): the sidebar upgrade
  // upsell is fully hidden for now. The card/pill components and the
  // trial/subscription logic below are kept so re-enabling is a one-line
  // change (drop the `&& false`).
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
      className="flex h-dvh flex-col overflow-hidden bg-[var(--color-bg-soft)]"
    >
      <PermissionsProvider value={permissions}>
      {/* §23/§24 — spans the full viewport width above both the sidebar and
          the header, which is why the root is a column and the app row below
          it is its own flex container. An admin must not be able to miss which
          workspace they are operating in. */}
      {impersonation && <ImpersonationBanner impersonation={impersonation} />}
      <div className="flex min-h-0 flex-1 overflow-hidden">
      <DashboardShell
        sidebar={
          <Sidebar
            userId={userId}
            showUpgrade={showUpgrade}
            // Client request — the "עזרה" link opens the team's Monday form
            // pre-filled with the requester's details. Phone comes from the
            // profile; email falls back to the auth claim, which is always
            // present even when the profile's cached copy is blank.
            helpPhone={profile?.phone ?? ""}
            helpEmail={profile?.email?.trim() || email}
            isSuperAdmin={isSuperAdmin}
          />
        }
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
        {/* Status strip only (trial / "pay later" countdowns + the post-
            checkout celebration). Reaching this point means access was
            granted; the no-access case returned the paywall above. */}
        <BillingGuard
          subscription={subscription}
          enforced={enforceBilling}
          grace={grace}
        />
        <main className="scrollbar-modern flex-1 overflow-y-auto bg-white">
          {/* §30 — inside the scroll container so the banner scrolls away
              instead of permanently occupying vertical space. */}
          {announcement && <AnnouncementBanner announcement={announcement} />}
          {children}
        </main>
        {/* Dev Corrections §9 — one listener for the whole dashboard. A quota
            can be hit from any view, so the dialog lives here rather than
            being repeated in each of them. */}
        <UpgradeLimitDialog />
        {/* Dev Corrections §17 — both walkthrough layers. Mounted at the shell
            so every dashboard route is covered without opting in page by
            page, and so the initial tour can spotlight the sidebar from
            whichever screen the user happens to land on first. */}
        <WalkthroughHost />
        {/* Dev Corrections §36/§37 — floating assistant, bottom-left, on every
            dashboard screen except the dedicated assistant page (the widget
            hides itself there). */}
        <AssistantWidget
          firstName={profile?.full_name?.trim().split(/\s+/)[0] ?? ""}
        />
      </DashboardShell>
      </div>
      </PermissionsProvider>
    </div>
  );
}
