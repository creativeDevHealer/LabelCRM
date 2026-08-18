"use client";

import * as React from "react";
import { BILLING_PLANS } from "@/lib/db/settings-types";
import type { BillingGrace } from "@/lib/db/billing-types";
import { LockIcon, ShieldCheckIcon } from "@/components/icons";
import {
  createHostedFieldsCheckoutAction,
  type HostedFieldsCheckoutResult,
} from "@/app/dashboard/settings/hosted-fields-actions";
import { reconcileTranzilaCheckoutAction } from "@/app/dashboard/settings/billing-actions";
import { HostedFieldsCheckoutModal } from "@/components/dashboard/HostedFieldsCheckoutModal";

type PaidPlanId = "growth" | "advanced";

const PAID_PLANS = BILLING_PLANS.filter(
  (p): p is (typeof BILLING_PLANS)[number] & { id: PaidPlanId } =>
    p.id === "growth" || p.id === "advanced",
);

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
 * Three copy variants, matching `resolveBillingGate`:
 *   - `canStartTrial` — the one free trial is still unclaimed (typically a
 *     member who joined another team and has now switched into one of their
 *     own, which onboarding never showed a trial for).
 *   - `graceSpent` — the team imported its CRM and chose "pay later", and has
 *     now used up the granted actions. They never lapsed, so the copy names
 *     what they got rather than implying something expired on them.
 *   - otherwise — no active subscription.
 */
export function BillingPaywall({
  canStartTrial = false,
  grace = null,
}: {
  canStartTrial?: boolean;
  grace?: BillingGrace | null;
}) {
  const [checkout, setCheckout] = React.useState<Extract<
    HostedFieldsCheckoutResult,
    { ok: true }
  > | null>(null);
  const [pendingPlan, setPendingPlan] = React.useState<PaidPlanId | null>(null);

  // Had a grant, no longer live: budget spent or window closed.
  const graceSpent = grace != null && !grace.active;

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
  // full-navigate so the server re-evaluates access and renders the real shell;
  // the param triggers the success celebration dialog there.
  const onCheckoutComplete = async () => {
    const sessionId = checkout?.sessionId ?? "";
    setCheckout(null);
    if (sessionId) await reconcileTranzilaCheckoutAction(sessionId);
    window.location.assign("/dashboard?tranzila=success");
  };

  const title = graceSpent
    ? "זה הזמן להוסיף אמצעי תשלום"
    : canStartTrial
      ? "התחילו 30 ימים חינם"
      : "נדרש מנוי פעיל";

  const subtitle = graceSpent
    ? canStartTrial
      ? `השתמשת ב-${grace?.actionLimit ?? 0} הפעולות הראשונות ללא כרטיס. הוסיפו כרטיס לאימות כדי להמשיך — 30 הימים הראשונים ללא עלות, והנתונים שייבאת נשארים במקומם.`
      : "השתמשת בתקופת ההתנסות ללא כרטיס. בחרו מסלול כדי להמשיך — הנתונים שייבאת נשארים במקומם."
    : canStartTrial
      ? "בחרו מסלול והתחילו תקופת ניסיון של 30 ימים. לא תחויבו היום."
      : "המנוי שלך אינו פעיל. בחרו מסלול כדי להמשיך להשתמש במערכת.";

  return (
    <div dir="rtl" className="flex min-h-dvh flex-col bg-[var(--color-bg-soft)]">
      <header className="flex h-[64px] shrink-0 items-center px-5 sm:px-8">
        <img
          src="/assets/logo.svg"
          alt="Label"
          width={120}
          height={30}
          className="select-none"
          draggable={false}
        />
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pb-10">
        <div className="w-full max-w-[760px]">
          <div className="text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--color-primary)]/10 text-[var(--color-primary)]">
              <LockIcon size={22} />
            </div>
            <h1 className="mt-4 text-[24px] font-extrabold text-[var(--color-fg)] sm:text-[30px]">
              {title}
            </h1>
            <p className="mx-auto mt-3 max-w-[520px] text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
              {subtitle}
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {PAID_PLANS.map((plan) => (
              <div
                key={plan.id}
                className={[
                  "flex flex-col rounded-3xl bg-white p-6 ring-1",
                  plan.highlight
                    ? "shadow-[0_12px_40px_rgba(15,17,21,0.08)] ring-2 ring-[var(--color-primary)]"
                    : "ring-[var(--color-border-soft)]",
                ].join(" ")}
              >
                <div className="flex items-center gap-2">
                  <span className="text-[16px] font-bold text-[var(--color-fg)]">
                    {plan.name}
                  </span>
                  {plan.highlight && (
                    <span className="rounded-full bg-[var(--color-primary)]/10 px-2 py-0.5 text-[11px] font-semibold text-[var(--color-primary)]">
                      הפופולרי ביותר
                    </span>
                  )}
                </div>
                <div className="mt-1.5 text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
                  {plan.description}
                </div>
                <div className="mt-4 text-[26px] font-extrabold text-[var(--color-fg)]">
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
                {/* mt-auto so both cards' buttons align even when the two plan
                    descriptions wrap to different heights. */}
                <div className="mt-auto pt-5">
                  <button
                    type="button"
                    disabled={pendingPlan !== null}
                    onClick={() => void startCheckout(plan.id)}
                    className="inline-flex h-[46px] w-full items-center justify-center rounded-xl bg-[var(--color-primary)] text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-70"
                  >
                    {pendingPlan === plan.id
                      ? "טוען…"
                      : canStartTrial
                        ? "התחלת ניסיון חינם"
                        : "בחירת מסלול"}
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-6 flex items-center justify-center gap-1.5 text-[12px] text-[var(--color-fg-muted)]">
            <ShieldCheckIcon size={14} />
            <span>תשלום מאובטח. ניתן לבטל בכל עת.</span>
          </div>
        </div>
      </main>

      {/* A paywall with no exit is a trap: the account menu lives in the header
          we are replacing, so sign-out has to be offered here. */}
      <footer className="flex shrink-0 items-center justify-center pb-8">
        <form action="/auth/signout" method="post">
          <button
            type="submit"
            className="text-[13px] font-medium text-[var(--color-fg-muted)] underline underline-offset-4 transition-colors hover:text-[var(--color-fg)]"
          >
            התנתקות
          </button>
        </form>
      </footer>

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
          onError={() => setCheckout(null)}
        />
      )}
    </div>
  );
}
