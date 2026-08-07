"use client";

import * as React from "react";
import { BILLING_PLANS } from "@/lib/db/settings-types";
import type { BillingGrace, BillingSubscription } from "@/lib/db/billing-types";
import { graceRemaining, subscriptionGrantsAccess } from "@/lib/db/billing-types";
import { reconcileTranzilaCheckoutAction } from "@/app/dashboard/settings/billing-actions";
import {
  createHostedFieldsCheckoutAction,
  type HostedFieldsCheckoutResult,
} from "@/app/dashboard/settings/hosted-fields-actions";
import { HostedFieldsCheckoutModal } from "@/components/dashboard/HostedFieldsCheckoutModal";
import { BillingSuccessDialog } from "@/components/dashboard/BillingSuccessDialog";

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
 *
 * When `canStartTrial` is set the paywall leads with the free trial rather
 * than the price. That is the path a member who joined someone else's team
 * takes on first entering a team of their own: they never saw the onboarding
 * plan step, so this is the only place their one trial is ever offered.
 *
 * `grace` covers the third state: a team that imported its CRM at onboarding
 * and chose to pay later. While the grant is live they see a countdown of the
 * actions left, not a paywall; once it is spent the paywall returns with copy
 * that explains why, rather than the generic "your subscription lapsed".
 */
export function BillingGuard({
  subscription,
  enforced,
  canStartTrial = false,
  grace = null,
}: {
  subscription: BillingSubscription | null;
  enforced: boolean;
  canStartTrial?: boolean;
  grace?: BillingGrace | null;
}) {
  const [checkout, setCheckout] = React.useState<Extract<
    HostedFieldsCheckoutResult,
    { ok: true }
  > | null>(
    null,
  );
  const [pendingPlan, setPendingPlan] = React.useState<PaidPlanId | null>(null);
  const [successVariant, setSuccessVariant] = React.useState<
    "trial" | "paid" | null
  >(null);
  const trialActive = subscription?.trialActive === true;

  // Landing back from a successful Tranzila checkout (?tranzila=success).
  // Only on the main dashboard page — the settings page has its own handler
  // for the same params (upgrade / card-update flows) and must see them.
  React.useEffect(() => {
    if (window.location.pathname !== "/dashboard") return;
    const url = new URL(window.location.href);
    const status = url.searchParams.get("tranzila");
    if (!status) return;
    url.searchParams.delete("tranzila");
    url.searchParams.delete("session");
    window.history.replaceState({}, "", url.toString());
    if (status === "success") {
      setSuccessVariant(trialActive ? "trial" : "paid");
    }
  }, [trialActive]);

  if (!enforced) return null;

  const graceActive = grace?.active === true;
  // A live grant is access in its own right — the server already decided this
  // (resolveBillingGate); mirroring it here keeps the overlay off the screen.
  const hasAccess = subscriptionGrantsAccess(subscription) || graceActive;
  // Had a grant, no longer live: budget spent or window closed.
  const graceSpent = grace != null && !grace.active;

  const successDialog = successVariant && (
    <BillingSuccessDialog
      variant={successVariant}
      trialDays={daysUntil(subscription?.trialEndsAt ?? null)}
      onClose={() => setSuccessVariant(null)}
    />
  );

  const startCheckout = async (plan: PaidPlanId) => {
    setPendingPlan(plan);
    try {
      const res = await createHostedFieldsCheckoutAction({
        plan,
        cadence: "monthly",
        // Trial checkout only tokenises the card; the first charge lands when
        // the trial ends. The server re-checks eligibility, so a stale page
        // cannot mint a second trial.
        mode: canStartTrial ? "trial" : undefined,
      });
      if (res.ok) setCheckout(res);
    } finally {
      setPendingPlan(null);
    }
  };

  // The Hosted Fields modal verified + provisioned server-side. Reconcile, then
  // full-navigate so the server re-evaluates access; the param triggers the
  // success celebration dialog.
  const onCheckoutComplete = async () => {
    const sessionId = checkout?.sessionId ?? "";
    setCheckout(null);
    if (sessionId) await reconcileTranzilaCheckoutAction(sessionId);
    window.location.assign("/dashboard?tranzila=success");
  };

  if (hasAccess) {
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
    if (subscription?.trialActive) {
      const days = daysUntil(subscription.trialEndsAt);
      return (
        <>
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
          {successDialog}
        </>
      );
    }
    return successDialog || null;
  }

  // No access → hard paywall.
  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div className="max-h-[92dvh] w-full max-w-[560px] overflow-y-auto rounded-3xl bg-white p-5 shadow-[0_20px_60px_rgba(15,17,21,0.3)] sm:p-8">
        <h2 className="text-center text-[18px] font-extrabold text-[var(--color-fg)] sm:text-[20px]">
          {graceSpent
            ? "זה הזמן להוסיף אמצעי תשלום"
            : canStartTrial
              ? "התחילו 30 ימים חינם"
              : "נדרש מנוי פעיל"}
        </h2>
        <p className="mt-2 text-center text-[13.5px] text-[var(--color-fg-muted)]">
          {/* A "pay later" user never lapsed — they reached an agreed limit.
              Naming what they got keeps the return of the paywall from feeling
              like a bait-and-switch. */}
          {graceSpent
            ? canStartTrial
              ? `השתמשת ב-${grace?.actionLimit ?? 0} הפעולות הראשונות ללא כרטיס. הוסיפו כרטיס לאימות כדי להמשיך — 30 הימים הראשונים ללא עלות, והנתונים שייבאת נשארים במקומם.`
              : "השתמשת בתקופת ההתנסות ללא כרטיס. בחרו מסלול כדי להמשיך — הנתונים שייבאת נשארים במקומם."
            : canStartTrial
              ? "בחרו מסלול והתחילו תקופת ניסיון של 30 ימים. לא תחויבו היום."
              : "המנוי שלך אינו פעיל. בחר מסלול כדי להמשיך להשתמש במערכת."}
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
              {canStartTrial && (
                <div className="mt-1 text-[12px] font-medium text-[var(--color-primary)]">
                  30 ימים ראשונים ללא עלות
                </div>
              )}
              <button
                type="button"
                disabled={pendingPlan !== null}
                onClick={() => void startCheckout(plan.id)}
                className="mt-4 inline-flex h-[44px] items-center justify-center rounded-xl bg-[var(--color-primary)] text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-70"
              >
                {pendingPlan === plan.id
                  ? "טוען…"
                  : canStartTrial
                    ? "התחלת ניסיון חינם"
                    : "בחירת מסלול"}
              </button>
            </div>
          ))}
        </div>
      </div>

      {checkout && (
        <HostedFieldsCheckoutModal
          session={checkout}
          heading={checkout.mode === "trial" ? "התחלת תקופת ניסיון" : "תשלום מאובטח"}
          submitLabel={checkout.mode === "trial" ? "התחל ניסיון חינם" : "אישור תשלום"}
          onClose={() => setCheckout(null)}
          onComplete={() => void onCheckoutComplete()}
          onError={() => setCheckout(null)}
        />
      )}
    </div>
  );
}
