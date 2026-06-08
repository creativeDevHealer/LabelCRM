"use client";

import * as React from "react";
import {
  BILLING_PLANS,
  MOCK_INVOICES,
  MOCK_PAYMENT_METHOD,
  MOCK_SUBSCRIPTION,
  type BillingPlan,
  type BillingPlanId,
  type Invoice,
} from "@/lib/db/settings-types";

/** Format an ISO date string as MM/DD/YYYY — used for the next-billing
 *  caption and the invoice-row date. Centralised so any later locale /
 *  format tweak lands in one place. */
function fmtDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}/${dd}/${d.getFullYear()}`;
}

/**
 * Billing tab — UI only. Plan, payment method, and invoices come from
 * the MOCK_* constants in settings-types until a real billing provider
 * (Stripe / Paddle) is wired up. The Upgrade modal + success modal are
 * also wired locally; "buy" doesn't move money.
 */
export function BillingTab() {
  const [planId, setPlanId] = React.useState<BillingPlanId>(
    MOCK_SUBSCRIPTION.planId,
  );
  const [upgradeOpen, setUpgradeOpen] = React.useState(false);
  const [successOpen, setSuccessOpen] = React.useState(false);

  const currentPlan = BILLING_PLANS.find((p) => p.id === planId)!;

  return (
    <div className="space-y-6 p-8">
      <header className="border-b border-[var(--color-border-soft)] pb-4 text-right">
        <h2 className="text-[20px] font-bold text-[var(--color-fg)]">
          חיוב ומנוי
        </h2>
      </header>

      {/* Current plan card.
          DOM order matches the design: title block FIRST → sits at the
          RTL start (visual right) with "מנוי פעיל" pill, name, users
          line, and the upgrade/cancel actions below it. Price block
          SECOND → sits at the RTL end (visual left). */}
      <div className="rounded-2xl bg-[var(--color-bg-soft)]/50 p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="text-right">
            <span className="inline-flex items-center rounded-full bg-[var(--color-primary-bg)] px-3 py-1 text-[11.5px] font-semibold text-[var(--color-primary-strong)]">
              מנוי פעיל
            </span>
            <h3 className="mt-2 text-[22px] font-bold text-[var(--color-fg)]">
              {currentPlan.name}
            </h3>
            <p className="mt-1 text-[12.5px] text-[var(--color-fg-muted)]">
              עד {MOCK_SUBSCRIPTION.maxUsers} משתמשים
            </p>

            {/* Buttons live UNDER the title block, RTL start (visual
                right). DOM order: purple primary button FIRST → visual
                right edge; ביטול מנוי secondary link SECOND → to its
                left. */}
            <div className="mt-5 flex items-center gap-4">
              <button
                type="button"
                onClick={() => setUpgradeOpen(true)}
                className="inline-flex h-10 items-center rounded-2xl bg-[var(--color-primary)] px-5 text-[13.5px] font-semibold text-white transition-opacity hover:opacity-90"
              >
                שדרוג מנוי
              </button>
              <button
                type="button"
                className="text-[13px] font-medium text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
              >
                ביטול מנוי
              </button>
            </div>
          </div>

          <div className="text-right">
            {/* Price line — the digits "49.90" are LTR and the shekel
                glyph ₪ is a strong currency character. Wrapping the
                amount in `<bdi>` isolates the LTR run so the bidi
                algorithm can't reorder digits + symbol across the line.
                Result reads visually as `₪ 49.90` regardless of locale. */}
            <div className="text-[28px] font-bold text-[var(--color-fg)]">
              <bdi>{currentPlan.priceMonthly.toFixed(2)}</bdi>{" "}
              <span className="text-[18px]">₪</span>
            </div>
            <div className="mt-1 text-[12.5px] text-[var(--color-fg-muted)]">
              לחודש (לא כולל מע״מ)
            </div>
            <div className="mt-1 text-[11.5px] text-[var(--color-fg-subtle)]">
              חיוב הבא ב-{fmtDate(MOCK_SUBSCRIPTION.nextBillingDate)}
            </div>
          </div>
        </div>
      </div>

      {/* Payment method */}
      <div className="rounded-2xl bg-[var(--color-bg-soft)]/50 p-6">
        <h3 className="mb-3 text-right text-[14px] font-bold text-[var(--color-fg)]">
          אמצעי תשלום
        </h3>
        {/* Payment method row. DOM order: brand+details cluster FIRST
            → sits at the RTL start (visual right); update link SECOND
            → sits at the RTL end (visual left). Inside the cluster, the
            brand glyph is at the right edge with the card details to
            its left, matching the design. */}
        <div className="flex items-center justify-between gap-4 rounded-xl bg-white px-4 py-3 ring-1 ring-[var(--color-border-soft)]">
          <div className="flex items-center gap-3 text-right">
            <CardBrand />
            <div className="text-[13.5px]">
              <div className="font-semibold text-[var(--color-fg)]">
                מסתיים ב- Mastercard {MOCK_PAYMENT_METHOD.last4}
              </div>
              <div className="text-[11.5px] text-[var(--color-fg-muted)]">
                תוקף: {String(MOCK_PAYMENT_METHOD.expMonth).padStart(2, "0")}/
                {String(MOCK_PAYMENT_METHOD.expYear).padStart(2, "0")}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="text-[12.5px] font-semibold text-[var(--color-primary-strong)] hover:underline"
          >
            עדכון פרטי אשראי
          </button>
        </div>
      </div>

      {/* Invoice history */}
      <div className="rounded-2xl bg-[var(--color-bg-soft)]/50 p-6">
        <h3 className="mb-3 text-right text-[14px] font-bold text-[var(--color-fg)]">
          היסטוריית חשבוניות
        </h3>
        <div className="space-y-1.5">
          {MOCK_INVOICES.map((inv) => (
            <InvoiceRow key={inv.id} invoice={inv} />
          ))}
        </div>
      </div>

      {upgradeOpen && (
        <UpgradePlanDialog
          currentPlanId={planId}
          onClose={() => setUpgradeOpen(false)}
          onPurchase={(next) => {
            setPlanId(next);
            setUpgradeOpen(false);
            setSuccessOpen(true);
          }}
        />
      )}

      {successOpen && (
        <PaymentSuccessDialog onClose={() => setSuccessOpen(false)} />
      )}
    </div>
  );
}

function InvoiceRow({ invoice }: { invoice: Invoice }) {
  // Row layout per the design, reading right-to-left in RTL:
  //
  //   [date]  [amount]  [status]   ········   [invoice #]  [↓ download]
  //   RTL start                                            RTL end
  //
  // Two `justify-between` groups:
  //   - Right group (DOM[0]): date · amount · status (small gaps).
  //   - Left  group (DOM[1]): invoice number · download icon. The
  //     invoice number sits at the visual right edge of the left
  //     group, with the download icon flush against the row's left edge.
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl bg-white px-4 py-3 ring-1 ring-[var(--color-border-soft)]">
      {/* Right group — date / amount / status. DOM order: date first
          (visual right), status last (visual left of the cluster), so
          it reads right-to-left as: date amount status. */}
      <div className="flex items-center gap-5 text-[13.5px]">
        <span className="text-[var(--color-fg-muted)]">{fmtDate(invoice.date)}</span>
        <span className="font-bold">{invoice.amount.toFixed(2)} ₪</span>
        {/* DOM order: dot FIRST (visual right), label SECOND (visual
            left). Label takes the dot's green so both read as a single
            coloured unit. */}
        <span className="inline-flex items-center gap-1 text-[#5ab800]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#5ab800]" />
          {invoice.status === "paid"
            ? "שולם"
            : invoice.status === "pending"
              ? "ממתין"
              : "נכשל"}
        </span>
      </div>

      {/* Left group — invoice number + download icon. DOM order: number
          first (right of group, abutting the gap), download icon last
          (visual far left edge of the row).
          The number itself is wrapped in `<bdi>` so the LTR digits/hyphen
          run is bidi-isolated. Without this, the leading `#` glues onto
          the LTR digit run and renders as "#2026-041 חשבונית". With
          isolation, `#` stays in the Hebrew RTL flow and the result
          reads visually as "2026-041# חשבונית". */}
      <div className="flex items-center gap-3 text-[13.5px]">
        <span>
          חשבונית #<bdi>{invoice.number}</bdi>
        </span>
        <button
          type="button"
          aria-label="הורד חשבונית"
          className="grid h-8 w-8 place-items-center rounded-lg text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-bg-soft)]"
        >
          <DownloadGlyph />
        </button>
      </div>
    </div>
  );
}

/* ===========================================================================
 * Upgrade-plan dialog — three cards + monthly/yearly toggle
 * ========================================================================= */

function UpgradePlanDialog({
  currentPlanId,
  onClose,
  onPurchase,
}: {
  currentPlanId: BillingPlanId;
  onClose: () => void;
  onPurchase: (planId: BillingPlanId) => void;
}) {
  const [cycle, setCycle] = React.useState<"monthly" | "yearly">("monthly");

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
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card relative flex w-full max-w-[1100px] flex-col gap-7 overflow-hidden rounded-3xl bg-white p-10 shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="סגור"
          className="absolute left-6 top-6 grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]"
        >
          <XGlyph />
        </button>

        <div className="text-center">
          <h2 className="text-[28px] font-bold text-[var(--color-primary-strong)]">
            יש לנו מסלול שמתאים לך!
          </h2>
          <p className="mx-auto mt-2 max-w-md text-[14px] text-[var(--color-fg-muted)]">
            גישה מלאה לכל הכלים המתקדמים שלנו, והפכו את העסק שלך למכונת מכירות
            משומנת שעובדת בשבילך.
          </p>
        </div>

        {/* Cycle toggle */}
        <div className="mx-auto inline-flex rounded-full bg-white p-1 ring-1 ring-[var(--color-border-soft)]">
          <button
            type="button"
            onClick={() => setCycle("monthly")}
            className={[
              "rounded-full px-5 py-1.5 text-[13px] font-semibold transition-colors",
              cycle === "monthly"
                ? "bg-[var(--color-primary)] text-white"
                : "text-[var(--color-fg-muted)]",
            ].join(" ")}
          >
            חודשי
          </button>
          <button
            type="button"
            onClick={() => setCycle("yearly")}
            className={[
              "rounded-full px-5 py-1.5 text-[13px] font-semibold transition-colors",
              cycle === "yearly"
                ? "bg-[var(--color-primary)] text-white"
                : "text-[var(--color-fg-muted)]",
            ].join(" ")}
          >
            שנתי <span className="opacity-80">(חיסכון של 40%)</span>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-5">
          {/* DOM order: advanced → growth (highlight, center) → free, so RTL
              flex places "התחלה" at RTL end. We want the highlight in the
              middle, which is naturally the 2nd grid column. */}
          {[BILLING_PLANS[2], BILLING_PLANS[1], BILLING_PLANS[0]].map((p) => (
            <PlanCard
              key={p.id}
              plan={p}
              cycle={cycle}
              isCurrent={p.id === currentPlanId}
              onSelect={() => onPurchase(p.id)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function PlanCard({
  plan,
  cycle,
  isCurrent,
  onSelect,
}: {
  plan: BillingPlan;
  cycle: "monthly" | "yearly";
  isCurrent: boolean;
  onSelect: () => void;
}) {
  const price = cycle === "monthly" ? plan.priceMonthly : plan.priceYearly / 12;
  return (
    <div
      className={[
        "flex flex-col gap-4 rounded-3xl p-6 transition-all",
        plan.highlight
          ? "bg-white ring-2 ring-[var(--color-primary)]"
          : "bg-[var(--color-bg-soft)]/40 ring-1 ring-transparent",
      ].join(" ")}
    >
      <div className="text-right">
        <h3 className="text-[16px] font-bold text-[var(--color-fg)]">
          {plan.name}
        </h3>
        <div className="mt-3">
          <span className="text-[36px] font-bold text-[var(--color-fg)]">
            {price.toFixed(2)}
          </span>{" "}
          <span className="text-[14px] font-semibold">ש״ח</span>{" "}
          <span className="text-[12.5px] text-[var(--color-fg-muted)]">
            / חודשי
          </span>
        </div>
        <p className="mt-2 text-[12.5px] text-[var(--color-fg-muted)]">
          {plan.description}
        </p>
      </div>

      <ul className="space-y-2 text-right text-[12.5px]">
        {plan.features.map((f, i) => (
          <li
            key={i}
            className={[
              "flex items-center justify-end gap-2",
              f.included
                ? "text-[var(--color-fg)]"
                : "text-[var(--color-fg-subtle)] line-through",
            ].join(" ")}
          >
            <span>{f.label}</span>
            {f.included ? <FeatureCheck /> : <FeatureX />}
          </li>
        ))}
      </ul>

      <button
        type="button"
        onClick={onSelect}
        disabled={isCurrent}
        className={[
          "mt-2 inline-flex h-11 items-center justify-center rounded-2xl text-[13.5px] font-semibold transition-colors",
          isCurrent
            ? "bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
            : plan.highlight
              ? "bg-[var(--color-primary)] text-white hover:opacity-90"
              : "bg-white ring-1 ring-[var(--color-border-soft)] hover:bg-[var(--color-bg-soft)]",
        ].join(" ")}
      >
        {isCurrent ? "התוכנית הנוכחית שלך" : "נסו 30 ימים בחינם"}
      </button>
    </div>
  );
}

/* ===========================================================================
 * Payment success dialog
 * ========================================================================= */

function PaymentSuccessDialog({ onClose }: { onClose: () => void }) {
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
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card relative w-full max-w-[480px] overflow-hidden rounded-3xl bg-gradient-to-b from-[var(--color-primary-bg)] to-white p-10 text-center shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <ConfettiSpray />
        <div className="relative mx-auto mt-4 grid h-20 w-20 place-items-center rounded-full bg-white ring-2 ring-[var(--color-primary)] shadow-[0_4px_24px_rgba(92,77,255,0.18)]">
          <svg
            width="36"
            height="36"
            viewBox="0 0 24 24"
            fill="none"
            stroke="var(--color-primary)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </div>
        <p className="relative mt-6 text-[15px] font-medium text-[var(--color-fg)]">
          התשלום עבר בהצלחה
        </p>
        <p className="relative mt-1 text-[14px] text-[var(--color-fg-muted)]">
          כעת ניתן להינות ולייעל את העסק
        </p>
        <button
          type="button"
          onClick={onClose}
          className="relative mt-8 inline-flex h-11 items-center rounded-2xl bg-[#DEF56A] px-6 text-[14px] font-bold text-[#3C5400] hover:opacity-90"
        >
          <span aria-hidden="true" className="me-2">
            👑
          </span>
          תתחדשו!
        </button>
      </div>
    </div>
  );
}

/* ===========================================================================
 * Glyphs
 * ========================================================================= */

function FeatureCheck() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--color-primary)"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12.5 2.5 2.5 4.5-5.5" />
    </svg>
  );
}

function FeatureX() {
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
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

function XGlyph() {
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
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

function CardBrand() {
  return (
    <span className="grid h-10 w-12 place-items-center rounded-md bg-white ring-1 ring-[var(--color-border-soft)]">
      <span className="flex">
        <span className="-mr-1 h-5 w-5 rounded-full bg-[#EB001B]" />
        <span className="h-5 w-5 rounded-full bg-[#F79E1B]" />
      </span>
    </span>
  );
}

function DownloadGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
    </svg>
  );
}

function ConfettiSpray() {
  // Decorative SVG confetti behind the success dialog.
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 h-32 w-full"
      viewBox="0 0 480 120"
    >
      <g>
        {Array.from({ length: 24 }).map((_, i) => {
          const x = (i * 23 + 10) % 480;
          const y = ((i * 13) % 90) + 5;
          const colors = [
            "#FCA5A5",
            "#FCD34D",
            "#A6E22D",
            "#67E8F9",
            "#A6B5FF",
            "#F472B6",
          ];
          return (
            <rect
              key={i}
              x={x}
              y={y}
              width="6"
              height="10"
              transform={`rotate(${(i * 27) % 360} ${x + 3} ${y + 5})`}
              fill={colors[i % colors.length]}
              opacity="0.85"
            />
          );
        })}
      </g>
    </svg>
  );
}
