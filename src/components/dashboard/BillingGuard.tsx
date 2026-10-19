"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { reconcileStripeCheckoutAction } from "@/app/dashboard/settings/stripe-billing-actions";
import type { BillingGrace, BillingSubscription } from "@/lib/db/billing-types";
import { graceRemaining, subscriptionGrantsAccess } from "@/lib/db/billing-types";
import { BillingSuccessDialog } from "@/components/dashboard/BillingSuccessDialog";
import { trackStripeSubscribe } from "@/lib/tracking/meta/client";

function daysUntil(iso: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return Math.max(0, Math.ceil((ms - Date.now()) / (24 * 60 * 60 * 1000)));
}

/**
 * In-shell billing status strip for users who DO have access.
 *
 * Two countdowns — a trial's days remaining, and a "pay later" grant's actions
 * remaining — plus the celebration dialog shown on returning from a successful
 * Tranzila checkout.
 *
 * It no longer renders the paywall. A gated team never reaches the shell at
 * all: the dashboard layout returns `BillingPaywall` in place of it, so there
 * is no blurred-dashboard overlay to render here. The `hasAccess` check below
 * is only a belt-and-braces mirror of that decision.
 */
export function BillingGuard({
  subscription,
  enforced,
  grace = null,
}: {
  subscription: BillingSubscription | null;
  enforced: boolean;
  grace?: BillingGrace | null;
}) {
  const [successVariant, setSuccessVariant] = React.useState<
    "trial" | "paid" | null
  >(null);
  const router = useRouter();
  const trialActive = subscription?.trialActive === true;

  // Landing back from a successful checkout. Two params because two providers
  // are live during the Dev Corrections §1 cutover: `?tranzila=success` from
  // the legacy hosted-fields flow, `?stripe=success` from Stripe Checkout.
  // Only on the main dashboard page — the settings page has its own handler
  // for the same params (upgrade / card-update flows) and must see them.
  //
  // The subscription this reads was resolved server-side before the redirect
  // was processed, so on a brand-new Stripe checkout `trialActive` can still
  // be false while the webhook lands. That only picks the celebration copy,
  // and the settings page reconciles the real state.
  React.useEffect(() => {
    if (window.location.pathname !== "/dashboard") return;
    const url = new URL(window.location.href);
    const stripeStatus = url.searchParams.get("stripe");
    const status = url.searchParams.get("tranzila") ?? stripeStatus;
    if (!status) return;
    const sessionId = url.searchParams.get("session");
    url.searchParams.delete("tranzila");
    url.searchParams.delete("stripe");
    url.searchParams.delete("session");
    window.history.replaceState({}, "", url.toString());
    if (status === "success") {
      setSuccessVariant(trialActive ? "trial" : "paid");
      // A checkout started from settings by a team that already has access
      // lands here, not on the paywall that would otherwise reconcile it — so
      // the new plan only appeared once the webhook arrived (and never on a
      // machine Stripe cannot reach). Reconcile, then re-read the layout.
      if (stripeStatus === "success" && sessionId) {
        // Subscribe only once the session is confirmed: this URL is also
        // where Stripe returns a 3-D Secure attempt that failed.
        void reconcileStripeCheckoutAction(sessionId).then((res) => {
          if (res.confirmed) trackStripeSubscribe(sessionId);
          router.refresh();
        });
      }
    }
  }, [trialActive, router]);

  if (!enforced) return null;

  const graceActive = grace?.active === true;
  // A live grant is access in its own right — the server already decided this
  // (resolveBillingGate); mirroring it keeps the two in step.
  const hasAccess = subscriptionGrantsAccess(subscription) || graceActive;
  if (!hasAccess) return null;

  const successDialog = successVariant && (
    <BillingSuccessDialog
      variant={successVariant}
      trialDays={daysUntil(subscription?.trialEndsAt ?? null)}
      onClose={() => setSuccessVariant(null)}
    />
  );

  if (graceActive && grace) {
    const left = graceRemaining(grace);
    return (
      <>
        <div
          dir="rtl"
          className="flex items-center justify-center gap-2 bg-[var(--color-primary)]/10 px-4 py-1.5 text-[12.5px] font-medium text-[var(--color-primary)]"
        >
          <span>
            {left > 0
              ? `נותרו ${left} פעולות לפני הוספת אמצעי תשלום`
              : "יש להוסיף אמצעי תשלום כדי להמשיך"}
          </span>
          <a href="/dashboard/settings?tab=billing" className="underline">
            הוספת אמצעי תשלום
          </a>
        </div>
        {successDialog}
      </>
    );
  }

  // The trial countdown strip ("נותרו X ימים לתקופת הניסיון · שדרוג עכשיו")
  // is intentionally not shown — removed at the client's request. Trial days
  // remaining are still visible on the settings billing tab.
  return successDialog || null;
}
