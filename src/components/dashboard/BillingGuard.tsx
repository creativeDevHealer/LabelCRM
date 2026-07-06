"use client";

import * as React from "react";
import { BILLING_PLANS } from "@/lib/db/settings-types";
import type { BillingSubscription } from "@/lib/db/billing-types";
import { subscriptionGrantsAccess } from "@/lib/db/billing-types";
import {
  createTranzilaCheckoutAction,
  reconcileTranzilaCheckoutAction,
  type CheckoutActionResult,
} from "@/app/dashboard/settings/billing-actions";
import { TranzilaCheckoutModal } from "@/components/dashboard/TranzilaCheckoutModal";

type PaidPlanId = "growth" | "advanced";

const PAID_PLANS = BILLING_PLANS.filter(
  (p): p is (typeof BILLING_PLANS)[number] & { id: PaidPlanId } =>
    p.id === "growth" || p.id === "advanced",
);

function daysUntil(iso: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return Math.max(0, Math.ceil((ms - Date.now()) / (24 * 60 * 60 * 1000)));
}

/**
 * Client-side access enforcement.
 *
 * The server decides whether Tranzila is even configured (dev installs
 * without keys are never gated). When it is, a lapsed/absent subscription
 * renders a blocking full-screen paywall over the dashboard; an in-trial
 * subscription renders a slim countdown banner instead.
 */
export function BillingGuard({
  subscription,
  enforced,
}: {
  subscription: BillingSubscription | null;
  enforced: boolean;
}) {
  const [checkout, setCheckout] = React.useState<CheckoutActionResult | null>(
    null,
  );
  const [pendingPlan, setPendingPlan] = React.useState<PaidPlanId | null>(null);

  if (!enforced) return null;

  const hasAccess = subscriptionGrantsAccess(subscription);

  const startCheckout = async (plan: PaidPlanId) => {
    setPendingPlan(plan);
    try {
      const res = await createTranzilaCheckoutAction({
        plan,
        cadence: "monthly",
        redirectPath: "/dashboard?tranzila=success",
      });
      if (res.ok) setCheckout(res);
    } finally {
      setPendingPlan(null);
    }
  };

  const onModalReturn = async (status: "success" | "fail", sessionId: string) => {
    setCheckout(null);
    if (status === "success" && sessionId) {
      await reconcileTranzilaCheckoutAction(sessionId);
    }
    // Reload so the server re-evaluates access with the fresh subscription.
    window.location.reload();
  };

  if (hasAccess) {
    if (subscription?.trialActive) {
      const days = daysUntil(subscription.trialEndsAt);
      return (
        <div
          dir="rtl"
          className="flex items-center justify-center gap-2 bg-[var(--color-primary)]/10 px-4 py-1.5 text-[12.5px] font-medium text-[var(--color-primary)]"
        >
          <span>
            {days != null && days > 0
              ? `נותרו ${days} ימים לתקופת הניסיון`
              : "תקופת הניסיון מסתיימת היום"}
          </span>
          <a href="/dashboard/settings?tab=billing" className="underline">
            שדרוג עכשיו
          </a>
        </div>
      );
    }
    return null;
  }

  // No access → hard paywall.
  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-[560px] rounded-3xl bg-white p-8 shadow-[0_20px_60px_rgba(15,17,21,0.3)]">
        <h2 className="text-center text-[20px] font-extrabold text-[var(--color-fg)]">
          נדרש מנוי פעיל
        </h2>
        <p className="mt-2 text-center text-[13.5px] text-[var(--color-fg-muted)]">
          המנוי שלך אינו פעיל. בחר מסלול כדי להמשיך להשתמש במערכת.
        </p>
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
          {PAID_PLANS.map((plan) => (
            <div
              key={plan.id}
              className={[
                "flex flex-col rounded-2xl p-5 ring-1",
                plan.highlight
                  ? "ring-2 ring-[var(--color-primary)]"
                  : "ring-[var(--color-border-soft)]",
              ].join(" ")}
            >
              <div className="text-[15px] font-bold text-[var(--color-fg)]">
                {plan.name}
              </div>
              <div className="mt-1 text-[13px] text-[var(--color-fg-muted)]">
                {plan.description}
              </div>
              <div className="mt-3 text-[22px] font-extrabold text-[var(--color-fg)]">
                {plan.priceMonthly.toFixed(2)} ₪
                <span className="text-[12px] font-medium text-[var(--color-fg-muted)]">
                  {" "}
                  / חודש
                </span>
              </div>
              <button
                type="button"
                disabled={pendingPlan !== null}
                onClick={() => void startCheckout(plan.id)}
                className="mt-4 inline-flex h-[44px] items-center justify-center rounded-xl bg-[var(--color-primary)] text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-70"
              >
                {pendingPlan === plan.id ? "טוען…" : "בחירת מסלול"}
              </button>
            </div>
          ))}
        </div>
      </div>

      {checkout && checkout.ok && (
        <TranzilaCheckoutModal
          iframeUrl={checkout.iframeUrl}
          formFields={checkout.formFields}
          useIframeSrc={checkout.useIframeSrc}
          isTrial={checkout.mode === "trial"}
          onClose={() => setCheckout(null)}
          onReturn={(status, sessionId) => void onModalReturn(status, sessionId)}
        />
      )}
    </div>
  );
}
