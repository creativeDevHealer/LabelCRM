"use client";

import * as React from "react";
import type { BillingGrace } from "@/lib/db/billing-types";
import type { PaywallContext } from "@/lib/billing/paywall-context";
import { switchTeamAction } from "@/app/dashboard/teams/actions";
import {
  PlanPicker,
  type Cadence,
  type PaidPlanId,
} from "@/components/dashboard/PlanPicker";
import {
  createHostedFieldsCheckoutAction,
  type HostedFieldsCheckoutResult,
} from "@/app/dashboard/settings/hosted-fields-actions";
import { reconcileTranzilaCheckoutAction } from "@/app/dashboard/settings/billing-actions";
import { HostedFieldsCheckoutModal } from "@/components/dashboard/HostedFieldsCheckoutModal";
import { StripeCheckoutDialog } from "@/components/dashboard/StripeCheckoutDialog";
import { TrialPaywall } from "@/components/dashboard/TrialPaywall";
import {
  createStripeCheckoutAction,
  reconcileStripeCheckoutAction,
  stripeIsActiveAction,
} from "@/app/dashboard/settings/stripe-billing-actions";
import { LockIcon } from "@/components/icons";
import {
  captureAttribution,
  trackPlanCheckout,
  trackStripeSubscribe,
} from "@/lib/tracking/meta/client";
import { Spinner } from "@/components/ui/Spinner";

/**
 * The hard paywall, rendered as a PAGE rather than an overlay.
 *
 * The dashboard layout returns this INSTEAD of the shell — no sidebar, no
 * header, no blurred app behind it — whenever enforcement is on and the team
 * has no access. That is deliberate: the previous version floated a card over
 * a blurred dashboard, which reads as an ad popup rather than a wall, and it
 * covered every route including the settings page a lapsed user is told to go
 * to. Since it now owns the whole viewport it is also the only billing UI a
 * gated user can reach, so it has to be self-sufficient: plans, checkout, and
 * a way out (sign out).
 *
 * Three screens, mirroring `resolveBillingGate`:
 *   - `canStartTrial` (owner) — the one free trial is still unclaimed, so the
 *     wall is `TrialPaywall`, the same Basic-plan trial offer onboarding ends
 *     on (Dev Corrections (10) §1). Typically someone who skipped past
 *     onboarding's offer, or who joined another team first and has now
 *     switched into one of their own.
 *   - otherwise (owner) — `PlanPicker`, the same block Settings → Billing
 *     shows behind "שדרוג", to buy a plan outright. Its headline names a spent
 *     "pay later" grant (`graceSpent`) when that is why they are here: they
 *     never lapsed, so the copy names what they got rather than implying
 *     something expired on them.
 *   - a non-owner — who to ask, since only the owner can pay.
 */
export function BillingPaywall({
  canStartTrial = false,
  grace = null,
  context,
}: {
  canStartTrial?: boolean;
  grace?: BillingGrace | null;
  context: PaywallContext;
}) {
  const [checkout, setCheckout] = React.useState<Extract<
    HostedFieldsCheckoutResult,
    { ok: true }
  > | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** Client secret of an open Embedded Checkout session, or null. */
  const [stripeSecret, setStripeSecret] = React.useState<string | null>(null);
  /** True while a just-completed checkout is being written to the team. */
  const [reconciling, setReconciling] = React.useState(false);

  // Had a grant, no longer live: budget spent or window closed.
  const graceSpent = grace != null && !grace.active;

  // §1 — resolved once on mount rather than read from a build flag, so the
  // Tranzila → Stripe cutover happens the moment the keys land in the
  // environment, with no redeploy of the client.
  const [stripeActive, setStripeActive] = React.useState(false);
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      const active = await stripeIsActiveAction();
      if (!cancelled) setStripeActive(active);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const startCheckout = async (plan: PaidPlanId, cadence: Cadence) => {
    setBusy(true);
    setError(null);

    // §1.4 — Stripe Checkout is a redirect. The gated user leaves for Stripe
    // and comes back to /dashboard, where the layout re-evaluates access and
    // renders the real shell instead of this wall.
    if (stripeActive) {
      // Immediate: a trial-eligible owner never reaches the plan picker (they
      // get `TrialPaywall` above), so every purchase from here is a paid one.
      const res = await createStripeCheckoutAction({
        plan,
        cadence,
        mode: "immediate",
        tracking: captureAttribution(),
      });
      setBusy(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      trackPlanCheckout(res.sessionId, plan, cadence);
      // Embedded when a publishable key is configured — the payment form opens
      // in a dialog over the wall. Hosted is the fallback and still redirects.
      if (res.kind === "embedded") setStripeSecret(res.clientSecret);
      else window.location.assign(res.url);
      return;
    }

    try {
      const res = await createHostedFieldsCheckoutAction({
        plan,
        cadence,
        // Explicit, never left undefined: that would let TRANZILA_TRIAL_ENABLED
        // pick "trial" for someone who already spent theirs, and the server
        // would then refuse the checkout outright rather than selling them
        // the plan.
        mode: "immediate",
      });
      if (res.ok) setCheckout(res);
      else setError(res.error);
    } finally {
      setBusy(false);
    }
  };

  /**
   * Reconcile a Stripe checkout that completed while this wall was up.
   *
   * The customer has paid and landed back on `/dashboard`, but the layout
   * decides access from the subscription row — which only exists once the
   * webhook arrives. Until then it renders this wall again, over a
   * subscription they just paid for.
   *
   * `BillingGuard` cannot cover this: it returns null without access, so on
   * the paywall path it never mounts. The webhook is still the authority and
   * writes the same row; `persistSubscription` writes current truth rather
   * than a delta, so doing it twice is safe.
   */
  React.useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("stripe") !== "success") return;
    const sessionId = url.searchParams.get("session");
    if (!sessionId) return;

    setReconciling(true);
    void (async () => {
      const res = await reconcileStripeCheckoutAction(sessionId);
      // Not on landing: Stripe returns failed 3-D Secure attempts here too.
      if (res.confirmed) trackStripeSubscribe(sessionId);
      if (res.error) {
        setError(res.error);
        setReconciling(false);
        return;
      }
      // A full navigation, not router.refresh(): access is decided in the
      // dashboard LAYOUT, above this component, and only a fresh request
      // re-runs it. The params are dropped so a reload cannot re-reconcile.
      url.searchParams.delete("stripe");
      url.searchParams.delete("session");
      window.location.replace(url.toString());
    })();
  }, []);

  // The Hosted Fields modal verified + provisioned server-side. Reconcile, then
  // full-navigate so the server re-evaluates access and renders the real shell;
  // the param triggers the success celebration dialog there.
  const onCheckoutComplete = async () => {
    const sessionId = checkout?.sessionId ?? "";
    setCheckout(null);
    if (sessionId) await reconcileTranzilaCheckoutAction(sessionId);
    window.location.assign("/dashboard?tranzila=success");
  };

  // Plan-picker copy only: a trial-eligible owner gets `TrialPaywall` instead.
  const title = graceSpent
    ? "זה הזמן להוסיף אמצעי תשלום"
    : "נדרש מנוי פעיל כדי להמשיך";

  const subtitle = graceSpent
    ? "השתמשת בתקופת ההתנסות ללא כרטיס. בחרו מסלול כדי להמשיך — הנתונים שייבאת נשארים במקומם."
    : "המנוי שלך אינו פעיל. בחרו מסלול כדי להמשיך להשתמש במערכת.";

  // The wall must never be shown to someone whose payment is mid-write: this
  // is the one moment it is actively wrong, and it is also the moment a
  // customer is most likely to pay a second time.
  if (reconciling) {
    return (
      <div
        dir="rtl"
        className="grid min-h-dvh place-items-center bg-[#F3F3F9] px-4"
      >
        <div className="flex flex-col items-center gap-4 text-center">
          <Spinner />
          <div>
            <p className="text-[16px] font-semibold text-[var(--color-fg)]">
              {/* QA 29-09 §4.4 — about preparing the account, never about
                  a payment: a trial charges nothing at this point. */}
              מכינים את המערכת עבורך...
            </p>
            <p className="mt-1 text-[13.5px] text-[var(--color-fg-muted)]">
              תכף מתחילים
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Dev Corrections (10) §1 — whoever can still start the trial is sold the
  // trial, not a plan grid: the same screen onboarding ends on, so an owner
  // who reaches the wall a click after onboarding meets the same offer. The
  // plan picker below stays for everyone who has already had their trial.
  if (context.isOwner && canStartTrial) {
    return (
      <TrialPaywall
        notice={
          graceSpent
            ? `השתמשת ב-${grace?.actionLimit ?? 0} הפעולות הראשונות ללא כרטיס. הנתונים שייבאת נשארים במקומם.`
            : null
        }
        footer={
          <div
            dir="rtl"
            className="flex flex-col items-center gap-6 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
          >
            {error && (
              <p
                role="alert"
                className="text-center text-[13px] font-medium text-[var(--color-error)]"
              >
                {error}
              </p>
            )}
            {context.teams.length > 1 && (
              <TeamSwitchPanel
                teams={context.teams}
                currentTeamId={context.teamId}
                isOwner
              />
            )}
            <SignOutLink />
          </div>
        }
      />
    );
  }

  return (
    <div dir="rtl" className="min-h-dvh bg-[#F3F3F9]">
      <div className="mx-auto flex min-h-dvh w-full max-w-[1240px] flex-col px-4 py-8 sm:px-6 sm:py-10">
        <header className="flex shrink-0 items-center">
          <img
            src="/assets/logo.svg"
            alt="Label"
            width={120}
            height={30}
            className="select-none"
            draggable={false}
          />
        </header>

        <div className="flex flex-1 flex-col justify-center py-10">
          {context.isOwner ? (
            <PlanPicker
              title={title}
              subtitle={subtitle}
              // No live subscription, so the free plan is what they are on —
              // and every paid plan stays selectable, which is the whole point
              // of this screen. Passing a lapsed subscription's plan id here
              // would grey out the very plan they need to renew.
              currentPlanId={null}
              paidCta="select"
              busy={busy}
              onSelect={(plan, cadence) => void startCheckout(plan, cadence)}
            />
          ) : (
            <MemberNotice context={context} />
          )}

          {error && (
            <p
              role="alert"
              className="mt-6 text-center text-[13px] font-medium text-[var(--color-error)]"
            >
              {error}
            </p>
          )}

          {/* The header's team switcher is gone with the shell, so a member of
              several workspaces would otherwise be locked inside the one that
              lapsed — even with a paid team a click away. */}
          {context.teams.length > 1 && (
            <TeamSwitchPanel
              teams={context.teams}
              currentTeamId={context.teamId}
              isOwner={context.isOwner}
            />
          )}
        </div>

        {/* A paywall with no exit is a trap: the account menu lives in the
            header we are replacing, so sign-out has to be offered here. */}
        <footer className="flex shrink-0 items-center justify-center pt-4">
          <SignOutLink />
        </footer>
      </div>

      <StripeCheckoutDialog
        clientSecret={stripeSecret}
        // Closing is a cancel, nothing more: the session stays open at Stripe
        // and no subscription exists yet, so the wall simply stays up. Payment
        // completion navigates via the session's return_url instead.
        onClose={() => setStripeSecret(null)}
      />

      {checkout && (
        <HostedFieldsCheckoutModal
          session={checkout}
          heading={
            checkout.mode === "trial" ? "התחלת תקופת ניסיון" : "תשלום מאובטח"
          }
          submitLabel={
            checkout.mode === "trial" ? "התחל ניסיון חינם" : "אישור תשלום"
          }
          onClose={() => setCheckout(null)}
          onComplete={() => void onCheckoutComplete()}
          // The message matters here more than anywhere else. Besides a plain
          // decline, the modal reports the "stranded" case — card verified but
          // provisioning failed — whose whole point is telling the customer
          // NOT to enter their card again. Dropping it would leave them
          // staring at the paywall with no explanation and every reason to
          // retry a card that already went through.
          onError={(message) => {
            setCheckout(null);
            setError(message);
          }}
        />
      )}
    </div>
  );
}

function SignOutLink() {
  return (
    <form action="/auth/signout" method="post">
      <button
        type="submit"
        className="text-[13px] font-medium text-[var(--color-fg-muted)] underline underline-offset-4 transition-colors hover:text-[var(--color-fg)]"
      >
        התנתקות
      </button>
    </form>
  );
}

/**
 * What an invited member sees instead of a pricing table.
 *
 * `resolveBillingTeam` refuses any purchase by a non-owner, so plan cards here
 * would be buttons whose only possible outcome is an error. Naming the person
 * who CAN renew turns a dead end into an action.
 */
function MemberNotice({ context }: { context: PaywallContext }) {
  const owner = context.owner;
  const ownerLabel = owner?.name || owner?.email || "";

  return (
    <div dir="rtl" className="mx-auto w-full max-w-[560px] text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--color-primary)]/10 text-[var(--color-primary)]">
        <LockIcon size={22} />
      </div>
      <h1 className="mt-5 text-[26px] font-bold leading-tight tracking-tight text-[#1E1B4B] sm:text-[32px]">
        המנוי של הצוות אינו פעיל
      </h1>
      <p className="mx-auto mt-4 text-[15px] leading-relaxed text-[var(--color-fg-muted)]">
        {context.teamName
          ? `הגישה ל״${context.teamName}״ מושהית עד שהמנוי יחודש.`
          : "הגישה לצוות מושהית עד שהמנוי יחודש."}{" "}
        רק בעל הצוות יכול לרכוש או לחדש מנוי.
      </p>

      {ownerLabel && (
        <div className="mx-auto mt-6 rounded-2xl bg-white p-5 ring-1 ring-[var(--color-border-soft)]">
          <div className="text-[12.5px] font-semibold text-[var(--color-fg-muted)]">
            בעל הצוות
          </div>
          <div className="mt-1 text-[15px] font-bold text-[var(--color-fg)]">
            {ownerLabel}
          </div>
          {owner?.email && (
            <a
              href={`mailto:${owner.email}?subject=${encodeURIComponent("חידוש המנוי ב-Label")}`}
              className="mt-3 inline-flex h-11 items-center justify-center rounded-full bg-[var(--color-primary)] px-6 text-[14px] font-semibold text-white transition-opacity hover:opacity-90"
            >
              שליחת בקשה לחידוש
            </a>
          )}
        </div>
      )}
    </div>
  );
}

/** Switch to another workspace without going through the (absent) header. */
function TeamSwitchPanel({
  teams,
  currentTeamId,
  isOwner,
}: {
  teams: PaywallContext["teams"];
  currentTeamId: string | null;
  isOwner: boolean;
}) {
  const [switching, setSwitching] = React.useState<string | null>(null);
  const others = teams.filter((t) => t.id !== currentTeamId);
  if (others.length === 0) return null;

  const go = async (teamId: string) => {
    setSwitching(teamId);
    const res = await switchTeamAction(teamId);
    if (res.ok) {
      // Full navigation, not a router push: the layout resolves billing
      // server-side and has to re-run against the newly selected team.
      window.location.assign("/dashboard");
      return;
    }
    setSwitching(null);
  };

  return (
    <div
      dir="rtl"
      className={[
        "mx-auto w-full max-w-[560px] text-center",
        // Sits closer under the member notice than under the wide plan grid.
        isOwner ? "mt-10" : "mt-8",
      ].join(" ")}
    >
      <div className="text-[13px] text-[var(--color-fg-muted)]">
        או עברו לחשבון אחר שלכם:
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
        {others.map((t) => (
          <button
            key={t.id}
            type="button"
            disabled={switching !== null}
            onClick={() => void go(t.id)}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-white px-4 text-[13.5px] font-semibold text-[var(--color-fg)] ring-1 ring-[var(--color-border-soft)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-60"
          >
            <span>{t.name}</span>
            {switching === t.id && (
              <span className="text-[12px] font-normal text-[var(--color-fg-muted)]">
                מעבר…
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
