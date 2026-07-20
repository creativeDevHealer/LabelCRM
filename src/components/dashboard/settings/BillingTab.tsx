"use client";

import * as React from "react";
import { BILLING_PLANS, type BillingPlan } from "@/lib/db/settings-types";
import type { BillingInvoice, BillingSubscription } from "@/lib/db/billing-types";
import { subscriptionGrantsAccess } from "@/lib/db/billing-types";
import {
  cancelSubscriptionAction,
  getBillingOverviewAction,
  resumeSubscriptionAction,
} from "@/app/dashboard/settings/billing-actions";
// Cancel/resume above are provider-agnostic (they only flip will_renew), so
// they still serve existing Tranzila subscribers. Everything that starts a new
// payment goes through PayPlus.
import {
  createPayplusCardUpdateCheckoutAction,
  createPayplusCheckoutAction,
  reconcilePayplusCheckoutAction,
  type PayplusCheckoutActionResult,
} from "@/app/dashboard/settings/payplus-billing-actions";
import { PayplusCheckoutModal } from "@/components/dashboard/PayplusCheckoutModal";
import {
  clientCheckoutTarget,
  openPayplusPopup,
} from "@/lib/payplus/checkout-target";
import { Skeleton } from "@/components/ui/Skeleton";

type Cadence = "monthly" | "yearly";
type PaidPlanId = "growth" | "advanced";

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

export function BillingTab() {
  const [loading, setLoading] = React.useState(true);
  const [subscription, setSubscription] =
    React.useState<BillingSubscription | null>(null);
  const [invoices, setInvoices] = React.useState<BillingInvoice[]>([]);
  const [configured, setConfigured] = React.useState(true);
  const [message, setMessage] = React.useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const [upgradeOpen, setUpgradeOpen] = React.useState(false);
  const [checkout, setCheckout] =
    React.useState<PayplusCheckoutActionResult | null>(null);
  const [popup, setPopup] = React.useState<Window | null>(null);
  const [busy, setBusy] = React.useState(false);

  const refresh = React.useCallback(async () => {
    const overview = await getBillingOverviewAction();
    setSubscription(overview.subscription);
    setInvoices(overview.invoices);
    setConfigured(overview.payplusConfigured);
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

  // Handle the PayPlus return redirect (?payplus=success&session=...).
  const reconcileSession = React.useCallback(
    async (sessionId: string, kind: "payment" | "card" = "payment") => {
      setBusy(true);
      let done = false;
      for (let i = 0; i < 8 && !done; i++) {
        const res = await reconcilePayplusCheckoutAction(sessionId);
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

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const payplus = params.get("payplus");
    const session = params.get("session");
    const flow = params.get("flow");
    if (!payplus) return;
    const kind = flow === "card" ? "card" : "payment";
    // Clean the URL so a refresh doesn't re-trigger.
    const url = new URL(window.location.href);
    url.searchParams.delete("payplus");
    url.searchParams.delete("session");
    url.searchParams.delete("flow");
    window.history.replaceState({}, "", url.toString());
    if (payplus === "success" && session) {
      void reconcileSession(session, kind);
    } else if (payplus === "fail") {
      setMessage({
        tone: "error",
        text:
          kind === "card"
            ? "עדכון הכרטיס לא הושלם. נסה שוב."
            : "התשלום לא הושלם. נסה שוב.",
      });
    }
  }, [reconcileSession]);

  const startCheckout = async (plan: PaidPlanId, cadence: Cadence) => {
    // Popup mode: must open synchronously in the click (popup blockers).
    const win = clientCheckoutTarget() === "popup" ? openPayplusPopup() : null;
    setBusy(true);
    setMessage(null);
    const res = await createPayplusCheckoutAction({
      plan,
      cadence,
      redirectPath: "/dashboard/settings?tab=billing",
    });
    setBusy(false);
    if (!res.ok) {
      win?.close();
      setMessage({ tone: "error", text: res.error });
      return;
    }
    setUpgradeOpen(false);
    setPopup(win);
    setCheckout(res);
  };

  const startCardUpdate = async () => {
    const win = clientCheckoutTarget() === "popup" ? openPayplusPopup() : null;
    setBusy(true);
    setMessage(null);
    const res = await createPayplusCardUpdateCheckoutAction({
      redirectPath: "/dashboard/settings?tab=billing&flow=card",
    });
    setBusy(false);
    if (!res.ok) {
      win?.close();
      setMessage({ tone: "error", text: res.error });
      return;
    }
    setPopup(win);
    setCheckout(res);
  };

  const onModalReturn = async (
    status: "success" | "fail",
    sessionId: string,
  ) => {
    const kind = checkout?.ok && checkout.mode === "update_card" ? "card" : "payment";
    setCheckout(null);
    setPopup(null);
    if (status === "success") {
      await reconcileSession(sessionId, kind);
    } else {
      setMessage({
        tone: "error",
        text:
          kind === "card" ? "עדכון הכרטיס לא הושלם. נסה שוב." : "התשלום לא הושלם. נסה שוב.",
      });
    }
  };

  const doCancel = async () => {
    setBusy(true);
    const res = await cancelSubscriptionAction();
    setBusy(false);
    if (res.error) return setMessage({ tone: "error", text: res.error });
    await refresh();
    setMessage({
      tone: "ok",
      text: "החידוש בוטל. הגישה תישאר פעילה עד סוף התקופה.",
    });
  };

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

  return (
    <div className="space-y-6 p-4 sm:p-8">
      <header className="border-b border-[var(--color-border-soft)] pb-4 text-right">
        <h2 className="text-[20px] font-bold text-[var(--color-fg)]">
          חיוב ומנוי
        </h2>
      </header>

      {!configured && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-right text-[13px] text-amber-800">
          מערכת התשלומים אינה מוגדרת בשרת (חסרים משתני סביבה של PayPlus).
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
                      ביטול חידוש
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
                  {subscription.amount != null && (
                    <div className="text-[28px] font-bold text-[var(--color-fg)]">
                      <bdi>{subscription.amount.toFixed(2)}</bdi>{" "}
                      <span className="text-[18px]">₪</span>
                    </div>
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
          </div>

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
              <p className="text-[13px] text-[var(--color-fg-muted)]">
                כרטיס האשראי שמור באופן מאובטח אצל ספק הסליקה וישמש לחיוב המנוי.
              </p>
              <button
                type="button"
                disabled={busy || !configured}
                onClick={() => void startCardUpdate()}
                className="mt-4 inline-flex h-9 items-center rounded-xl bg-white px-4 text-[13px] font-semibold text-[var(--color-primary-strong)] ring-1 ring-[var(--color-border-soft)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {subscription?.cardLast4 ? "עדכון כרטיס" : "הוספת כרטיס"}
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
          busy={busy}
          onClose={() => setUpgradeOpen(false)}
          onSelect={(plan, cadence) => void startCheckout(plan, cadence)}
        />
      )}

      {checkout && checkout.ok && (
        <PayplusCheckoutModal
          paymentPageLink={checkout.paymentPageLink}
          checkoutTarget={clientCheckoutTarget()}
          popup={popup}
          isTrial={checkout.mode === "trial" || checkout.mode === "update_card"}
          heading={
            checkout.mode === "update_card" ? "עדכון אמצעי תשלום" : undefined
          }
          onClose={() => {
            setCheckout(null);
            setPopup(null);
          }}
          onReturn={(status, sessionId) => void onModalReturn(status, sessionId)}
        />
      )}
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
        <span className="font-bold">{invoice.amount.toFixed(2)} ₪</span>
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

function UpgradePlanDialog({
  currentPlanId,
  busy,
  onClose,
  onSelect,
}: {
  currentPlanId: string | null;
  busy: boolean;
  onClose: () => void;
  onSelect: (plan: PaidPlanId, cadence: Cadence) => void;
}) {
  const [cadence, setCadence] = React.useState<Cadence>("monthly");
  // A paid subscriber picking a different plan isn't starting a trial —
  // the CTA copy switches from "נסו 30 ימים בחינם" to "בחר מסלול זה".
  const hasPaidPlan =
    currentPlanId === "growth" || currentPlanId === "advanced";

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
        className="fixed left-6 top-6 z-10 grid h-10 w-10 place-items-center rounded-full text-[var(--color-fg)] transition-colors hover:bg-white"
      >
        <span aria-hidden="true" className="text-[18px]">✕</span>
      </button>

      <div
        dir="rtl"
        className="dialog-anim-card mx-auto flex min-h-full w-full max-w-[1240px] flex-col items-center justify-center gap-8 px-4 py-16 sm:px-6"
      >
        <div className="text-center">
          <h2 className="text-[34px] font-bold leading-tight tracking-tight text-[#1E1B4B] sm:text-[44px]">
            יש לנו מסלול שמתאים לך!
          </h2>
          <p className="mx-auto mt-4 max-w-[540px] text-[15px] leading-relaxed text-[var(--color-fg-muted)]">
            גישה מלאה לכל הכלים המתקדמים שלנו, והפכו את העסק שלך למכונת
            מכירות משומנת שעובדת בשבילך.
          </p>
        </div>

        <div className="inline-flex rounded-full bg-white p-1.5 shadow-[0_2px_10px_rgba(15,17,21,0.05)]">
          {(["monthly", "yearly"] as Cadence[]).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCadence(c)}
              className={[
                "rounded-full px-6 py-2 text-[13.5px] font-semibold transition-colors",
                cadence === c
                  ? "bg-[var(--color-primary)] text-white"
                  : "text-[var(--color-fg)]",
              ].join(" ")}
            >
              {c === "monthly" ? "חודשי" : "שנתי (חיסכון של 40%)"}
            </button>
          ))}
        </div>

        <div className="grid w-full grid-cols-1 gap-6 lg:grid-cols-3 lg:items-center">
          {BILLING_PLANS.map((p) => (
            <PlanCard
              key={p.id}
              plan={p}
              cadence={cadence}
              isCurrent={
                p.id === (currentPlanId ?? "free")
              }
              hasPaidPlan={hasPaidPlan}
              busy={busy}
              onSelect={() => {
                if (p.id === "growth" || p.id === "advanced") {
                  onSelect(p.id, cadence);
                }
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function PlanCard({
  plan,
  cadence,
  isCurrent,
  hasPaidPlan,
  busy,
  onSelect,
}: {
  plan: BillingPlan;
  cadence: Cadence;
  isCurrent: boolean;
  hasPaidPlan: boolean;
  busy: boolean;
  onSelect: () => void;
}) {
  const monthly =
    cadence === "monthly" ? plan.priceMonthly : plan.priceYearly / 12;
  const isFree = plan.id === "free";
  const highlight = !!plan.highlight;

  const header = (
    <div className="text-center">
      <h3 className="text-[16px] font-bold text-[var(--color-fg)]">
        {plan.name}
      </h3>
      <div className="mt-4 flex items-baseline justify-center gap-1.5">
        <span className="text-[42px] font-bold leading-none tracking-tight text-[var(--color-fg)]">
          {isFree ? "0" : monthly.toFixed(2)}
        </span>
        <span className="text-[20px] font-semibold text-[var(--color-fg)]">
          ₪
        </span>
        <span className="text-[13px] text-[var(--color-fg-muted)]">
          / חודשי
        </span>
      </div>
      <p className="mt-3 text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
        {plan.description}
      </p>
    </div>
  );

  return (
    <div
      className={[
        "flex flex-col gap-6 rounded-[26px] p-6 sm:p-7",
        highlight
          ? "bg-white ring-[7px] ring-[var(--color-primary)]/25 shadow-[0_18px_50px_rgba(140,120,255,0.18)] lg:-my-4 lg:pb-9"
          : "bg-[#FAFAFD] ring-1 ring-[var(--color-border-soft)]",
      ].join(" ")}
    >
      {/* The highlighted plan gets its own tinted header block, per the
          design; the side plans show the header directly on the card. */}
      {highlight ? (
        <div className="rounded-2xl bg-gradient-to-b from-[var(--color-primary)]/10 to-white p-5 ring-1 ring-[var(--color-border-soft)]">
          {header}
        </div>
      ) : (
        header
      )}

      <ul className="space-y-4 px-1 text-[13px]">
        {plan.features.map((f, i) => (
          <li
            key={i}
            className={[
              "flex items-center gap-2.5",
              f.included
                ? "text-[var(--color-fg)]"
                : "text-[var(--color-fg-subtle)]",
            ].join(" ")}
          >
            {f.included ? <FeatureCheckIcon /> : <FeatureCrossIcon />}
            <span>{f.label}</span>
          </li>
        ))}
      </ul>

      <button
        type="button"
        onClick={onSelect}
        disabled={isFree || isCurrent || busy}
        className={[
          "mt-auto inline-flex h-12 items-center justify-center rounded-full text-[14px] font-semibold transition-colors disabled:cursor-not-allowed",
          isCurrent || isFree
            ? "bg-[var(--color-primary)]/10 text-[var(--color-fg)] disabled:opacity-100"
            : highlight
              ? "bg-[var(--color-primary)] text-white hover:opacity-90 disabled:opacity-60"
              : "bg-white text-[var(--color-fg)] ring-1 ring-[var(--color-border-soft)] hover:bg-[var(--color-bg-soft)] disabled:opacity-60",
        ].join(" ")}
      >
        {isCurrent
          ? "התוכנית הנוכחית שלך"
          : isFree
            ? "המסלול הבסיסי"
            : hasPaidPlan
              ? "בחר מסלול זה"
              : "נסו 30 ימים בחינם"}
      </button>
    </div>
  );
}

function FeatureCheckIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--color-primary)"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="m8.5 12.2 2.4 2.4 4.6-5" />
    </svg>
  );
}

function FeatureCrossIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
      className="mx-[3px] shrink-0"
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}
