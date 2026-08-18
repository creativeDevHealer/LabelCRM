"use client";

import * as React from "react";
import type { BillingGrace } from "@/lib/db/billing-types";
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
 * The plans themselves are `PlanPicker` — the same block Settings → Billing
 * shows behind "שדרוג". Only the headline changes, across three states that
 * mirror `resolveBillingGate`:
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
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Had a grant, no longer live: budget spent or window closed.
  const graceSpent = grace != null && !grace.active;

  const startCheckout = async (plan: PaidPlanId, cadence: Cadence) => {
    setBusy(true);
    setError(null);
    try {
      const res = await createHostedFieldsCheckoutAction({
        plan,
        cadence,
        // Explicit on both branches. Leaving it undefined would let
        // TRANZILA_TRIAL_ENABLED pick "trial" for someone who already spent
        // theirs, and the server would then refuse the checkout outright
        // rather than selling them the plan. Trial checkout only tokenises
        // the card; the first charge lands when the trial ends, and the
        // server re-checks eligibility so a stale page cannot mint a second.
        mode: canStartTrial ? "trial" : "immediate",
      });
      if (res.ok) setCheckout(res);
      else setError(res.error);
    } finally {
      setBusy(false);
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
      ? "יש לנו מסלול שמתאים לך!"
      : "נדרש מנוי פעיל כדי להמשיך";

  const subtitle = graceSpent
    ? canStartTrial
      ? `השתמשת ב-${grace?.actionLimit ?? 0} הפעולות הראשונות ללא כרטיס. הוסיפו כרטיס לאימות כדי להמשיך — 30 הימים הראשונים ללא עלות, והנתונים שייבאת נשארים במקומם.`
      : "השתמשת בתקופת ההתנסות ללא כרטיס. בחרו מסלול כדי להמשיך — הנתונים שייבאת נשארים במקומם."
    : canStartTrial
      ? "גישה מלאה לכל הכלים המתקדמים שלנו, והפכו את העסק שלך למכונת מכירות משומנת שעובדת בשבילך."
      : "המנוי שלך אינו פעיל. בחרו מסלול כדי להמשיך להשתמש במערכת.";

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
          <PlanPicker
            title={title}
            subtitle={subtitle}
            // No live subscription, so the free plan is what they are on —
            // and every paid plan stays selectable, which is the whole point
            // of this screen. Passing a lapsed subscription's plan id here
            // would grey out the very plan they need to renew.
            currentPlanId={null}
            paidCta={canStartTrial ? "trial" : "select"}
            busy={busy}
            onSelect={(plan, cadence) => void startCheckout(plan, cadence)}
          />

          {error && (
            <p
              role="alert"
              className="mt-6 text-center text-[13px] font-medium text-[var(--color-error)]"
            >
              {error}
            </p>
          )}
        </div>

        {/* A paywall with no exit is a trap: the account menu lives in the
            header we are replacing, so sign-out has to be offered here. */}
        <footer className="flex shrink-0 items-center justify-center pt-4">
          <form action="/auth/signout" method="post">
            <button
              type="submit"
              className="text-[13px] font-medium text-[var(--color-fg-muted)] underline underline-offset-4 transition-colors hover:text-[var(--color-fg)]"
            >
              התנתקות
            </button>
          </form>
        </footer>
      </div>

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
