"use client";

import * as React from "react";
import { BILLING_PLANS } from "@/lib/db/settings-types";
import type { BillingInvoice, BillingSubscription } from "@/lib/db/billing-types";
import { subscriptionGrantsAccess } from "@/lib/db/billing-types";
import {
  getBillingOverviewAction,
  reconcileTranzilaCheckoutAction,
  resumeSubscriptionAction,
} from "@/app/dashboard/settings/billing-actions";
import {
  createHostedFieldsCheckoutAction,
  createHostedFieldsCardUpdateAction,
  type HostedFieldsCheckoutResult,
} from "@/app/dashboard/settings/hosted-fields-actions";
import { HostedFieldsCheckoutModal } from "@/components/dashboard/HostedFieldsCheckoutModal";
import { StripeCheckoutDialog } from "@/components/dashboard/StripeCheckoutDialog";
import {
  PlanPicker,
  type Cadence,
  type PaidPlanId,
} from "@/components/dashboard/PlanPicker";
import { Skeleton } from "@/components/ui/Skeleton";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CancellationFlowDialog } from "@/components/dashboard/settings/CancellationFlowDialog";
import { PlanUsageCard } from "@/components/dashboard/settings/PlanUsageCard";
import {
  changeStripePlanAction,
  createStripeCheckoutAction,
  openStripePortalAction,
  reconcileStripeCheckoutAction,
} from "@/app/dashboard/settings/stripe-billing-actions";
import type { SeatBreakdown } from "@/lib/entitlements/seats";
import {
  formatBreakdownAmount,
  seatPricingNote,
} from "@/lib/db/settings-types";
import {
  captureAttribution,
  trackPlanCheckout,
  trackStripeSubscribe,
} from "@/lib/tracking/meta/client";

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()}`;
}

function planName(id: string): string {
  return BILLING_PLANS.find((p) => p.id === id)?.name ?? id;
}

/** Processor names as shown to the customer. Left in Latin script on purpose —
 *  these are brand names, and they appear on the customer's card statement in
 *  exactly this form. */
const PROVIDER_NAME: Record<"stripe" | "payplus" | "tranzila", string> = {
  stripe: "Stripe",
  payplus: "PayPlus",
  tranzila: "Tranzila",
};

export function BillingTab() {
  const [loading, setLoading] = React.useState(true);
  const [subscription, setSubscription] =
    React.useState<BillingSubscription | null>(null);
  const [invoices, setInvoices] = React.useState<BillingInvoice[]>([]);
  const [configured, setConfigured] = React.useState(true);
  // Whether this person still has their one lifetime trial. Decides both the
  // CTA copy and the checkout mode, so the button never promises free days
  // the server will not grant.
  const [canStartTrial, setCanStartTrial] = React.useState(false);
  const [message, setMessage] = React.useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const [provider, setProvider] = React.useState<
    "stripe" | "payplus" | "tranzila"
  >("tranzila");
  const [seats, setSeats] = React.useState<SeatBreakdown | null>(null);
  // §13 — the cancel button opens this flow instead of cancelling.
  const [cancelOpen, setCancelOpen] = React.useState(false);

  const [upgradeOpen, setUpgradeOpen] = React.useState(false);
  const [checkout, setCheckout] = React.useState<
    Extract<HostedFieldsCheckoutResult, { ok: true }> | null
  >(null);
  const [busy, setBusy] = React.useState(false);
  /** Client secret of an open Embedded Checkout session, or null. */
  const [stripeSecret, setStripeSecret] = React.useState<string | null>(null);
  /** A plan change awaiting confirmation — subscribers change plan in place
   *  rather than through a second checkout. */
  const [pendingChange, setPendingChange] = React.useState<{
    plan: PaidPlanId;
    cadence: Cadence;
  } | null>(null);

  const refresh = React.useCallback(async () => {
    const overview = await getBillingOverviewAction();
    setSubscription(overview.subscription);
    setInvoices(overview.invoices);
    setConfigured(overview.tranzilaConfigured);
    setCanStartTrial(overview.canStartTrial);
    setProvider(overview.provider);
    setSeats(overview.seats);
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      await refresh();
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  // Handle the Tranzila return redirect (?tranzila=success&session=...).
  const reconcileSession = React.useCallback(
    async (sessionId: string, kind: "payment" | "card" = "payment") => {
      setBusy(true);
      let done = false;
      for (let i = 0; i < 8 && !done; i++) {
        const res = await reconcileTranzilaCheckoutAction(sessionId);
        if (
          res.checkoutStatus === "complete" ||
          subscriptionGrantsAccess(res.subscription)
        ) {
          done = true;
          setSubscription(res.subscription);
          break;
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
      await refresh();
      setBusy(false);
      const okText =
        kind === "card"
          ? "אמצעי התשלום עודכן בהצלחה."
          : "התשלום התקבל והמנוי עודכן.";
      const errText =
        kind === "card"
          ? "לא הצלחנו לאמת את עדכון הכרטיס עדיין. רענן בעוד רגע."
          : "לא הצלחנו לאמת את התשלום עדיין. רענן בעוד רגע.";
      setMessage(
        done
          ? { tone: "ok", text: okText }
          : { tone: "error", text: errText },
      );
    },
    [refresh],
  );

  // §1 — the Stripe success redirect (?stripe=success&session=cs_...).
  // Reconciled optimistically so the new plan shows immediately; the webhook
  // writes the same state and is the authority.
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const stripe = params.get("stripe");
    if (!stripe) return;
    const session = params.get("session") ?? "";
    const url = new URL(window.location.href);
    url.searchParams.delete("stripe");
    url.searchParams.delete("session");
    window.history.replaceState({}, "", url.toString());

    if (stripe === "cancelled") {
      setMessage({ tone: "error", text: "התשלום בוטל. אפשר לנסות שוב." });
      return;
    }
    if (stripe !== "success" || !session) return;

    void (async () => {
      setBusy(true);
      const res = await reconcileStripeCheckoutAction(session);
      // Not on landing: Stripe returns failed 3-D Secure attempts here too.
      if (res.confirmed) trackStripeSubscribe(session);
      await refresh();
      setBusy(false);
      setMessage(
        res.error
          ? { tone: "error", text: res.error }
          : { tone: "ok", text: "התשלום התקבל והמנוי עודכן." },
      );
    })();
  }, [refresh]);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const tranzila = params.get("tranzila");
    const session = params.get("session");
    const flow = params.get("flow");
    if (!tranzila) return;
    const kind = flow === "card" ? "card" : "payment";
    // Clean the URL so a refresh doesn't re-trigger.
    const url = new URL(window.location.href);
    url.searchParams.delete("tranzila");
    url.searchParams.delete("session");
    url.searchParams.delete("flow");
    window.history.replaceState({}, "", url.toString());
    if (tranzila === "success" && session) {
      void reconcileSession(session, kind);
    } else if (tranzila === "fail") {
      setMessage({
        tone: "error",
        text:
          kind === "card"
            ? "עדכון הכרטיס לא הושלם. נסה שוב."
            : "התשלום לא הושלם. נסה שוב.",
      });
    }
  }, [reconcileSession]);

  const choosePlan = (plan: PaidPlanId, cadence: Cadence) => {
    // A team already on a Stripe plan (trial included) changes it in place.
    // Opening checkout here created a SECOND subscription beside the first —
    // the team stayed on the old plan and was billed for both.
    if (provider === "stripe" && subscriptionGrantsAccess(subscription)) {
      setUpgradeOpen(false);
      setMessage(null);
      setPendingChange({ plan, cadence });
      return;
    }
    void startCheckout(plan, cadence);
  };

  const confirmPlanChange = async () => {
    if (!pendingChange) return;
    const { plan, cadence } = pendingChange;
    setBusy(true);
    const res = await changeStripePlanAction({ plan, cadence });
    setBusy(false);
    setPendingChange(null);
    if (!res.ok && res.needsCheckout) {
      // Not on a live Stripe subscription after all (e.g. legacy Tranzila).
      await startCheckout(plan, cadence);
      return;
    }
    if (!res.ok) {
      setMessage({ tone: "error", text: res.error });
      return;
    }
    setSubscription(res.subscription);
    await refresh();
    setMessage({ tone: "ok", text: `המסלול עודכן לחבילת ${planName(plan)}.` });
  };

  const startCheckout = async (plan: PaidPlanId, cadence: Cadence) => {
    setBusy(true);
    setMessage(null);
    // Open the modal immediately (session:null → loading), then fill it.
    setUpgradeOpen(false);

    // §1.4 — "All new subscriptions and payments should use Stripe." Checkout
    // renders in a dialog via Embedded mode, falling back to a redirect when no
    // publishable key is set. Either way Stripe owns 3-D Secure, wallets and
    // SCA — all of which the hosted-fields modal had to special-case itself.
    if (provider === "stripe") {
      const stripeRes = await createStripeCheckoutAction({
        plan,
        cadence,
        mode: canStartTrial ? "trial" : "immediate",
        tracking: captureAttribution(),
      });
      setBusy(false);
      if (!stripeRes.ok) {
        setMessage({ tone: "error", text: stripeRes.error });
        return;
      }
      trackPlanCheckout(stripeRes.sessionId, plan, cadence);
      if (stripeRes.kind === "embedded") setStripeSecret(stripeRes.clientSecret);
      else window.location.assign(stripeRes.url);
      return;
    }

    const res = await createHostedFieldsCheckoutAction({
      plan,
      cadence,
      mode: canStartTrial ? "trial" : "immediate",
    });
    setBusy(false);
    if (!res.ok) {
      setMessage({ tone: "error", text: res.error });
      return;
    }
    setCheckout(res);
  };

  const startCardUpdate = async () => {
    setBusy(true);
    setMessage(null);

    // §1 — Stripe's hosted portal replaces the bespoke card-update modal, and
    // brings invoice history and payment methods with it. Cancellation stays
    // ours: §13 requires the survey and the retention offer first, so the
    // portal is configured without a cancel option.
    if (provider === "stripe") {
      const portal = await openStripePortalAction();
      setBusy(false);
      if (portal.error || !portal.url) {
        setMessage({
          tone: "error",
          text: portal.error ?? "פתיחת אזור החיוב נכשלה.",
        });
        return;
      }
      window.location.assign(portal.url);
      return;
    }

    const res = await createHostedFieldsCardUpdateAction();
    setBusy(false);
    if (!res.ok) {
      setMessage({ tone: "error", text: res.error });
      return;
    }
    setCheckout(res);
  };

  // The Hosted Fields modal already verified + provisioned server-side; just
  // reconcile local state and confirm.
  const onCheckoutComplete = async () => {
    const kind = checkout?.mode === "update_card" ? "card" : "payment";
    const sessionId = checkout?.sessionId ?? "";
    setCheckout(null);
    if (sessionId) await reconcileSession(sessionId, kind);
  };

  // §13 — "do not immediately cancel. First open the cancellation flow."
  // The dialog owns the survey, the §15 retention offer and the cancellation
  // itself; this only opens it.
  const doCancel = () => setCancelOpen(true);

  const doResume = async () => {
    setBusy(true);
    const res = await resumeSubscriptionAction();
    setBusy(false);
    if (res.error) return setMessage({ tone: "error", text: res.error });
    await refresh();
    setMessage({ tone: "ok", text: "חידוש המנוי הופעל מחדש." });
  };

  const hasAccess = subscriptionGrantsAccess(subscription);
  const currentPlan =
    subscription && subscription.planId !== "free"
      ? BILLING_PLANS.find((p) => p.id === subscription.planId)
      : undefined;
  // Same derivation the overview action uses to price `seats`.
  const seatCadence: "monthly" | "yearly" =
    subscription?.cadence === "yearly" ? "yearly" : "monthly";

  return (
    <div className="space-y-6 p-4 sm:p-8">
      <header className="border-b border-[var(--color-border-soft)] pb-4 text-right">
        <h2 className="text-[20px] font-bold text-[var(--color-fg)]">
          חיוב ומנוי
        </h2>
      </header>

      {!configured && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-right text-[13px] text-amber-800">
          {`מערכת התשלומים אינה מוגדרת בשרת (חסרים משתני סביבה של ${PROVIDER_NAME[provider]}).`}
        </div>
      )}

      {message && (
        <div
          className={[
            "rounded-2xl p-4 text-right text-[13px]",
            message.tone === "ok"
              ? "bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
              : "border border-red-300 bg-red-50 text-red-700",
          ].join(" ")}
        >
          {message.text}
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          <Skeleton width="100%" height={120} />
          <Skeleton width="100%" height={80} />
        </div>
      ) : (
        <>
          {/* Current plan */}
          <div className="rounded-2xl bg-[var(--color-bg-soft)]/50 p-4 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="text-right">
                <span
                  className={[
                    "inline-flex items-center rounded-full px-3 py-1 text-[11.5px] font-semibold",
                    hasAccess
                      ? "bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
                      : "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]",
                  ].join(" ")}
                >
                  {subscription?.trialActive
                    ? "תקופת ניסיון"
                    : hasAccess
                      ? "מנוי פעיל"
                      : "אין מנוי פעיל"}
                </span>
                <h3 className="mt-2 text-[22px] font-bold text-[var(--color-fg)]">
                  {currentPlan ? currentPlan.name : "ללא מסלול"}
                </h3>
                {subscription && hasAccess && (
                  <p className="mt-1 text-[12.5px] text-[var(--color-fg-muted)]">
                    {subscription.cadence === "yearly" ? "חיוב שנתי" : "חיוב חודשי"}
                    {subscription.willRenew ? "" : " · לא מתחדש"}
                  </p>
                )}

                <div className="mt-5 flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    disabled={busy || !configured}
                    onClick={() => setUpgradeOpen(true)}
                    className="inline-flex h-10 items-center rounded-2xl bg-[var(--color-primary)] px-5 text-[13.5px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {hasAccess ? "שינוי מסלול" : "בחירת מסלול"}
                  </button>
                  {hasAccess && subscription?.willRenew && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={doCancel}
                      className="text-[13px] font-medium text-[var(--color-fg-muted)] hover:text-[var(--color-fg)] disabled:opacity-60"
                    >
                      ביטול מנוי
                    </button>
                  )}
                  {hasAccess && !subscription?.willRenew && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={doResume}
                      className="text-[13px] font-semibold text-[var(--color-primary-strong)] hover:underline disabled:opacity-60"
                    >
                      חידוש המנוי
                    </button>
                  )}
                </div>
              </div>

              {subscription && hasAccess && (
                <div className="text-right">
                  {/* QA 29-09 §13 — the monthly equivalent is always the
                      headline; a yearly plan explains the ×12 beneath it.
                      Derived from the subscription's real amount (seats
                      included), never a catalogue constant. */}
                  {subscription.amount != null && (
                    <>
                      {/* Modest on purpose (Adir): below the plan name in
                          weight, not a display figure. */}
                      <div className="text-[18px] font-semibold text-[var(--color-fg)]">
                        <bdi>
                          {(subscription.cadence === "yearly"
                            ? subscription.amount / 12
                            : subscription.amount
                          ).toFixed(2)}
                        </bdi>{" "}
                        <span>₪</span>{" "}
                        <span className="text-[13px] font-normal text-[var(--color-fg-muted)]">
                          / חודש
                        </span>
                      </div>
                      {subscription.cadence === "yearly" && (
                        <div className="text-[12.5px] font-medium text-[var(--color-fg-muted)]">
                          ×12 – חיוב שנתי
                        </div>
                      )}
                    </>
                  )}
                  <div className="mt-1 text-[11.5px] text-[var(--color-fg-subtle)]">
                    {subscription.trialActive
                      ? `הניסיון מסתיים ב-${fmtDate(subscription.trialEndsAt)}`
                      : subscription.willRenew
                        ? `חיוב הבא ב-${fmtDate(subscription.expiresAt)}`
                        : `הגישה בתוקף עד ${fmtDate(subscription.expiresAt)}`}
                  </div>
                </div>
              )}
            </div>

            {/* §12 — show the plan/seat split behind the headline figure. A
                customer looking at ₪187 should be able to see that it is
                ₪129 plus two extra users, without emailing us to ask. */}
            {hasAccess && seats && seats.extraSeats > 0 && (
              <dl className="mt-5 flex flex-col gap-1.5 border-t border-[var(--color-border-soft)] pt-4 text-[12.5px]">
                {/* BUG-005 — every figure here is for the subscription's own
                    billing period and printed to the agora, so the line
                    "n × price" multiplies out to the amount beside it. The
                    per-seat price used to be rounded to a whole shekel
                    (yearly ₪208.80 showed as 209) and the period was never
                    named. */}
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-[var(--color-fg-muted)]">
                    {currentPlan ? `חבילת ${currentPlan.name}` : "המסלול"}
                  </dt>
                  <dd className="font-semibold text-[var(--color-fg)]">
                    <bdi>{formatBreakdownAmount(seats.planAmount)} ₪</bdi>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-[var(--color-fg-muted)]">
                    {seats.extraSeats === 1
                      ? `משתמש פעיל נוסף אחד × ${formatBreakdownAmount(seats.seatPrice)} ₪`
                      : `${seats.extraSeats} משתמשים פעילים נוספים × ${formatBreakdownAmount(seats.seatPrice)} ₪`}
                  </dt>
                  <dd className="font-semibold text-[var(--color-fg)]">
                    <bdi>{formatBreakdownAmount(seats.seatAmount)} ₪</bdi>
                  </dd>
                </div>
                <div className="mt-1 flex items-center justify-between gap-4 border-t border-[var(--color-border-soft)] pt-2">
                  <dt className="font-semibold text-[var(--color-fg)]">
                    {`סה"כ ${seatCadence === "yearly" ? "לשנה" : "לחודש"} (${seats.activeSeats} משתמשים פעילים)`}
                  </dt>
                  <dd className="font-semibold text-[var(--color-fg)]">
                    <bdi>{formatBreakdownAmount(seats.total)} ₪</bdi>
                  </dd>
                </div>
                {seatCadence === "yearly" && (
                  <div className="flex items-center justify-between gap-4 text-[var(--color-fg-subtle)]">
                    <dt>שווה ערך לחודש</dt>
                    <dd>
                      <bdi>{formatBreakdownAmount(seats.total / 12)} ₪</bdi>
                    </dd>
                  </div>
                )}
              </dl>
            )}

            {/* §11 — the seat price is stated even for a workspace of one, so
                adding a colleague is never a surprise on the next invoice. */}
            {hasAccess && seats && seats.extraSeats === 0 && (
              <p className="mt-4 border-t border-[var(--color-border-soft)] pt-3 text-[12px] text-[var(--color-fg-subtle)]">
                {seatPricingNote(seatCadence, seats.seatPrice)}
              </p>
            )}

            {/* BUG-005 — say plainly who is counted, so an owner with
                outstanding invitations is not left wondering whether they
                are already paying for them. */}
            {hasAccess && seats && (
              <p className="mt-2 text-[11.5px] text-[var(--color-fg-subtle)]">
                משתמשים שהוזמנו וטרם אישרו את ההזמנה, ומשתמשים לא פעילים, אינם
                נספרים לחיוב.
              </p>
            )}
          </div>

          {/* §8 — current usage against the plan's quotas. */}
          {hasAccess && <PlanUsageCard />}

          {/* Payment method */}
          {hasAccess && (
            <div className="rounded-2xl bg-[var(--color-bg-soft)]/50 p-4 text-right sm:p-6">
              <h3 className="mb-2 text-[14px] font-bold text-[var(--color-fg)]">
                אמצעי תשלום
              </h3>
              {subscription?.cardLast4 ? (
                <div
                  className="mb-2 flex items-center justify-end gap-2 text-[14px] font-semibold text-[var(--color-fg)]"
                  translate="no"
                >
                  <span className="tracking-widest">
                    •••• {subscription.cardLast4}
                  </span>
                  {subscription.cardBrand && (
                    <span className="rounded-md bg-[var(--color-bg-soft)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--color-fg-muted)]">
                      {subscription.cardBrand}
                    </span>
                  )}
                </div>
              ) : null}
              {/* Named from the live provider, not hardcoded: after the §1
                  cutover this card sat on a Stripe subscription telling the
                  customer their card was held by Tranzila, which never saw
                  it. */}
              <p className="text-[13px] text-[var(--color-fg-muted)]">
                {`כרטיס האשראי שמור באופן מאובטח אצל ${PROVIDER_NAME[provider]} וישמש לחיוב המנוי.`}
              </p>
              <button
                type="button"
                disabled={busy || !configured}
                onClick={() => void startCardUpdate()}
                className="mt-4 inline-flex h-9 items-center rounded-xl bg-white px-4 text-[13px] font-semibold text-[var(--color-primary-strong)] ring-1 ring-[var(--color-border-soft)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {provider === "stripe"
                  ? "ניהול אמצעי תשלום"
                  : subscription?.cardLast4
                    ? "עדכון כרטיס"
                    : "הוספת כרטיס"}
              </button>
            </div>
          )}

          {/* Invoice history */}
          <div className="rounded-2xl bg-[var(--color-bg-soft)]/50 p-4 sm:p-6">
            <h3 className="mb-3 text-right text-[14px] font-bold text-[var(--color-fg)]">
              היסטוריית חשבוניות
            </h3>
            {invoices.length === 0 ? (
              <p className="text-right text-[13px] text-[var(--color-fg-muted)]">
                עדיין אין חיובים.
              </p>
            ) : (
              <div className="space-y-1.5">
                {invoices.map((inv) => (
                  <InvoiceRow key={inv.id} invoice={inv} />
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {upgradeOpen && (
        <UpgradePlanDialog
          currentPlanId={subscription?.planId ?? null}
          canStartTrial={canStartTrial}
          busy={busy}
          onClose={() => setUpgradeOpen(false)}
          onSelect={choosePlan}
        />
      )}

      <ConfirmDialog
        open={pendingChange !== null}
        title={
          pendingChange
            ? `מעבר לחבילת ${planName(pendingChange.plan)}`
            : ""
        }
        body={
          pendingChange && (
            <PlanChangeSummary
              plan={pendingChange.plan}
              cadence={pendingChange.cadence}
              subscription={subscription}
              extraSeats={seats?.extraSeats ?? 0}
            />
          )
        }
        confirmLabel="אישור המעבר"
        busy={busy}
        onConfirm={() => void confirmPlanChange()}
        onCancel={() => setPendingChange(null)}
      />

      <StripeCheckoutDialog
        clientSecret={stripeSecret}
        // Cancelling changes nothing: the current plan stays exactly as it was.
        onClose={() => setStripeSecret(null)}
      />

      {checkout && (
        <HostedFieldsCheckoutModal
          session={checkout}
          heading={
            checkout.mode === "update_card"
              ? "עדכון אמצעי תשלום"
              : checkout.mode === "trial"
                ? "התחלת תקופת ניסיון"
                : "תשלום מאובטח"
          }
          submitLabel={
            checkout.mode === "update_card"
              ? "שמירת כרטיס"
              : checkout.mode === "trial"
                ? "התחל ניסיון חינם"
                : "אישור תשלום"
          }
          onClose={() => setCheckout(null)}
          onComplete={() => void onCheckoutComplete()}
          onError={(text) => {
            setCheckout(null);
            setMessage({ tone: "error", text });
          }}
        />
      )}

      {/* §13–§16 — survey, retention offer, cancellation. */}
      <CancellationFlowDialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        onFinished={() => void refresh()}
      />
    </div>
  );
}

function InvoiceRow({ invoice }: { invoice: BillingInvoice }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-white px-4 py-3 ring-1 ring-[var(--color-border-soft)]">
      <div className="flex flex-wrap items-center gap-3 text-[13.5px] sm:gap-5">
        <span className="text-[var(--color-fg-muted)]">
          {fmtDate(invoice.date)}
        </span>
        <span className="font-medium">{invoice.amount.toFixed(2)} ₪</span>
        <span
          className={[
            "inline-flex items-center gap-1",
            invoice.status === "paid"
              ? "text-[#5ab800]"
              : invoice.status === "failed"
                ? "text-red-500"
                : "text-amber-600",
          ].join(" ")}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
          {invoice.status === "paid"
            ? "שולם"
            : invoice.status === "failed"
              ? "נכשל"
              : "ממתין"}
        </span>
      </div>
      <div className="flex items-center gap-3">
        <span className="text-[13px] text-[var(--color-fg-muted)]">
          {planName(invoice.planId)}
        </span>
        {invoice.status === "paid" && (
          <a
            href={`/api/billing/invoice/${invoice.id}`}
            className="rounded-lg px-2.5 py-1 text-[12.5px] font-medium text-[var(--color-primary)] transition-colors hover:bg-[var(--color-primary)]/10"
          >
            הורדה
          </a>
        )}
      </div>
    </div>
  );
}

/** What confirming a plan change will charge — said before the click, since
 *  for an active subscription the click itself bills the card on file. */
function PlanChangeSummary({
  plan,
  cadence,
  subscription,
  extraSeats,
}: {
  plan: PaidPlanId;
  cadence: Cadence;
  subscription: BillingSubscription | null;
  extraSeats: number;
}) {
  const target = BILLING_PLANS.find((p) => p.id === plan);
  const raw = cadence === "yearly" ? target?.priceYearly : target?.priceMonthly;
  // QA 29-09 §13 — quoted as the monthly equivalent, like the billing card.
  const monthly = raw == null ? null : cadence === "yearly" ? raw / 12 : raw;
  const price =
    monthly == null ? "" : monthly % 1 === 0 ? String(monthly) : monthly.toFixed(2);
  const per = cadence === "yearly" ? "לחודש (×12 – חיוב שנתי)" : "לחודש";
  const seatsNote = extraSeats > 0 ? ", בנוסף למשתמשים הפעילים הנוספים" : "";

  if (subscription?.trialActive) {
    return (
      <>
        המסלול יתעדכן מיד, ותקופת הניסיון ממשיכה עד{" "}
        {fmtDate(subscription.trialEndsAt)} — לא יבוצע חיוב עכשיו. בסיום
        הניסיון: <bdi>{price} ₪</bdi> {per}
        {seatsNote}.
      </>
    );
  }
  return (
    <>
      המסלול יתעדכן מיד. ההפרש היחסי על יתרת תקופת החיוב הנוכחית יחויב (או
      יזוכה) עכשיו
      {subscription?.cardLast4 ? (
        <>
          {" "}
          בכרטיס המסתיים ב-<bdi>{subscription.cardLast4}</bdi>
        </>
      ) : null}
      . מהחידוש הבא: <bdi>{price} ₪</bdi> {per}
      {seatsNote}.
    </>
  );
}

function UpgradePlanDialog({
  currentPlanId,
  canStartTrial,
  busy,
  onClose,
  onSelect,
}: {
  currentPlanId: string | null;
  canStartTrial: boolean;
  busy: boolean;
  onClose: () => void;
  onSelect: (plan: PaidPlanId, cadence: Cadence) => void;
}) {

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="dialog-anim-backdrop fixed inset-0 z-[80] overflow-y-auto bg-[#F3F3F9]"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="סגור"
        className="fixed left-[max(1.5rem,env(safe-area-inset-left))] top-[max(1.5rem,env(safe-area-inset-top))] z-10 grid h-10 w-10 place-items-center rounded-full text-[var(--color-fg)] transition-colors hover:bg-white"
      >
        <span aria-hidden="true" className="text-[18px]">✕</span>
      </button>

      <PlanPicker
        className="dialog-anim-card min-h-full justify-center px-4 py-16 sm:px-6"
        title="יש לנו מסלול שמתאים לך!"
        subtitle="גישה מלאה לכל הכלים המתקדמים שלנו, והפכו את העסק שלך למכונת מכירות משומנת שעובדת בשבילך."
        currentPlanId={currentPlanId}
        paidCta={canStartTrial ? "trial" : "select"}
        busy={busy}
        onSelect={onSelect}
      />
    </div>
  );
}
