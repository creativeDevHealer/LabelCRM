"use client";

import * as React from "react";
import {
  BILLING_PLANS,
  FAIR_USE_FOOTNOTE,
  SEAT_PRICING_NOTE,
  type BillingPlan,
} from "@/lib/db/settings-types";

export type Cadence = "monthly" | "yearly";
export type PaidPlanId = "basic" | "growth" | "advanced";

/**
 * The three-plan pricing block: heading, monthly/yearly toggle, and the
 * free / צמיחה / מתקדם cards with their feature lists.
 *
 * Shared by the two places that ask someone to pick a plan — the upgrade
 * dialog in Settings → Billing, and the full-page paywall a gated team lands
 * on. It renders the plans and reports the choice; the caller owns the
 * surrounding chrome (dialog vs. page) and the checkout it kicks off.
 *
 * RTL note: `BILLING_PLANS` is ordered basic → growth → advanced, which in an
 * RTL grid places בסיסי on the right, the highlighted צמיחה in the middle and
 * מתקדם on the left. That ordering is the design, so don't sort it here.
 */
export function PlanPicker({
  title,
  subtitle,
  currentPlanId,
  paidCta,
  busy,
  onSelect,
  className = "",
}: {
  title: string;
  subtitle: string;
  /** Marked "your current plan" and disabled. `null` means no live
   *  subscription, in which case no card is marked as current. */
  currentPlanId: string | null;
  /** Paid-plan CTA copy. "trial" promises the 30 free days; "select" is for
   *  anyone who has already used their one trial. */
  paidCta: "trial" | "select";
  busy: boolean;
  onSelect: (plan: PaidPlanId, cadence: Cadence) => void;
  className?: string;
}) {
  const [cadence, setCadence] = React.useState<Cadence>("monthly");

  return (
    <div
      dir="rtl"
      className={[
        "mx-auto flex w-full max-w-[1240px] flex-col items-center gap-8",
        className,
      ].join(" ")}
    >
      <div className="text-center">
        <h2 className="text-[34px] font-bold leading-tight tracking-tight text-[#1E1B4B] sm:text-[44px]">
          {title}
        </h2>
        <p className="mx-auto mt-4 max-w-[540px] text-[15px] leading-relaxed text-[var(--color-fg-muted)]">
          {subtitle}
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
            isCurrent={p.id === currentPlanId}
            paidCta={paidCta}
            busy={busy}
            onSelect={() => onSelect(p.id, cadence)}
          />
        ))}
      </div>

      {/* §6 Fair Use. Required wherever an unlimited bullet is shown — the
          asterisk on the card is only meaningful if this is on screen. */}
      <p className="max-w-[720px] text-center text-[12px] leading-relaxed text-[var(--color-fg-subtle)]">
        {FAIR_USE_FOOTNOTE}
      </p>
    </div>
  );
}

function PlanCard({
  plan,
  cadence,
  isCurrent,
  paidCta,
  busy,
  onSelect,
}: {
  plan: BillingPlan;
  cadence: Cadence;
  isCurrent: boolean;
  paidCta: "trial" | "select";
  busy: boolean;
  onSelect: () => void;
}) {
  const monthly =
    cadence === "monthly" ? plan.priceMonthly : plan.priceYearly / 12;
  const highlight = !!plan.highlight;

  // Whole shekels for the spec's headline prices (₪79 / ₪129 / ₪199); the
  // yearly cadence divides by 12 and does need the agorot.
  const priceText = Number.isInteger(monthly)
    ? String(monthly)
    : monthly.toFixed(2);

  const header = (
    <div className="text-center">
      <h3 className="text-[16px] font-bold text-[var(--color-fg)]">
        {plan.name}
      </h3>
      {/* Prices stay modest across the app (Adir) — readable, not a display
          headline competing with the plan name. */}
      <div className="mt-3 flex items-baseline justify-center gap-1">
        <span className="text-[24px] font-semibold leading-none text-[var(--color-fg)]">
          {priceText}
        </span>
        <span className="text-[15px] font-medium text-[var(--color-fg)]">
          ₪
        </span>
        <span className="text-[13px] text-[var(--color-fg-muted)]">
          / חודשי
        </span>
      </div>
      {/* The headline price is always per-month so the two cadences compare
          at a glance, but yearly is billed as ONE payment of 12×. Saying so
          is not optional — without it the card reads as "₪29.94 a month" for
          a customer whose card is about to be charged ₪359.28. */}
      {cadence === "yearly" && (
        <div className="mt-1.5 text-[12px] font-medium text-[var(--color-fg-muted)]">
          <bdi>{plan.priceYearly.toFixed(2)} ₪</bdi> בחיוב שנתי
        </div>
      )}
      {/* §11 — seat pricing, "visually secondary to the main price". */}
      <div className="mt-2 text-[12px] font-medium text-[var(--color-fg-subtle)]">
        {SEAT_PRICING_NOTE}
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
        disabled={isCurrent || busy}
        className={[
          "mt-auto inline-flex h-12 items-center justify-center rounded-full text-[14px] font-semibold transition-colors disabled:cursor-not-allowed",
          isCurrent
            ? "bg-[var(--color-primary)]/10 text-[var(--color-fg)] disabled:opacity-100"
            : highlight
              ? "bg-[var(--color-primary)] text-white hover:opacity-90 disabled:opacity-60"
              : "bg-white text-[var(--color-fg)] ring-1 ring-[var(--color-border-soft)] hover:bg-[var(--color-bg-soft)] disabled:opacity-60",
        ].join(" ")}
      >
        {isCurrent
          ? "התוכנית הנוכחית שלך"
          : paidCta === "trial"
            ? "נסו 30 ימים בחינם"
            : "בחר מסלול זה"}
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
