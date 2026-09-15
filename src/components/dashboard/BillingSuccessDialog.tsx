"use client";

import * as React from "react";
import { BoltIcon, CircleCheckIcon } from "@/components/icons";

/**
 * Celebration dialog shown on the dashboard right after a successful
 * Tranzila checkout (?tranzila=success). Two variants: trial start
 * (card saved, no charge) and immediate paid subscription.
 */
const FEATURES = [
  "ניהול לקוחות, מסמכים, משימות ועוד",
  "דוחות מותאמים אישית בזמן אמת",
  "אינטגרציה עם מערכות צד שלישי בקלות",
  "עוזר AI שעומד לשירותך",
];

/** Decorative dots scattered over the header gradient. Static positions so
 *  server + client render identically (no hydration mismatch). */
const DOTS: Array<{ top: string; right: string; size: number; opacity: number }> = [
  { top: "12%", right: "8%", size: 4, opacity: 0.9 },
  { top: "30%", right: "18%", size: 3, opacity: 0.6 },
  { top: "8%", right: "38%", size: 3, opacity: 0.7 },
  { top: "24%", right: "55%", size: 4, opacity: 0.5 },
  { top: "14%", right: "72%", size: 3, opacity: 0.8 },
  { top: "38%", right: "84%", size: 4, opacity: 0.6 },
  { top: "52%", right: "12%", size: 3, opacity: 0.5 },
  { top: "58%", right: "66%", size: 3, opacity: 0.7 },
  { top: "44%", right: "40%", size: 2, opacity: 0.8 },
];

export function BillingSuccessDialog({
  variant,
  trialDays,
  onClose,
}: {
  variant: "trial" | "paid";
  /** Days remaining in the trial (drives the subtitle). */
  trialDays?: number | null;
  onClose: () => void;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const title =
    variant === "trial" ? "תקופת הניסיון החלה!" : "המנוי הופעל בהצלחה!";
  const subtitle =
    variant === "trial"
      ? `כל האפשרויות פתוחות בפניך ל-${trialDays && trialDays > 0 ? trialDays : 30} ימים.`
      : "תודה שהצטרפת! כל האפשרויות פתוחות בפניך.";

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      // Spec 8 §2 — the welcome popup and the first tour wait for this.
      data-onboarding-blocker=""
      className="dialog-anim-backdrop fixed inset-0 z-[210] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dialog-anim-card w-full max-w-[440px] overflow-hidden rounded-3xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.3)]">
        {/* Gradient header */}
        <div className="relative bg-gradient-to-bl from-[#c9ccf5] via-[#dfe1f8] to-[#eeeffc] px-7 pb-7 pt-8">
          {DOTS.map((d, i) => (
            <span
              key={i}
              aria-hidden="true"
              className="absolute rounded-full bg-white"
              style={{
                top: d.top,
                right: d.right,
                width: d.size,
                height: d.size,
                opacity: d.opacity,
              }}
            />
          ))}
          <div className="mr-auto grid h-[88px] w-[88px] place-items-center rounded-full bg-white/45 shadow-[0_6px_20px_rgba(120,120,220,0.25)]">
            <div className="grid h-[68px] w-[68px] place-items-center rounded-full bg-white">
              <BoltIcon size={30} className="text-[var(--color-primary)]" />
            </div>
          </div>
          <h2 className="mt-6 text-[26px] font-extrabold leading-tight text-[var(--color-primary-strong)]">
            {title}
          </h2>
          <p className="mt-1 text-[14.5px] text-[var(--color-fg-muted)]">
            {subtitle}
          </p>
        </div>

        {/* Feature checklist */}
        <ul className="flex flex-col gap-4 px-7 py-6">
          {FEATURES.map((feature) => (
            <li
              key={feature}
              className="flex items-center gap-3 text-[15px] text-[var(--color-fg)]"
            >
              <CircleCheckIcon
                size={22}
                className="shrink-0 text-[var(--color-primary)]"
              />
              <span>{feature}</span>
            </li>
          ))}
        </ul>

        <div className="px-7 pb-7">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[var(--color-primary)] text-[15px] font-semibold text-white transition-opacity hover:opacity-90"
          >
            <span>מעולה, בואו נתחיל</span>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m15 6-6 6 6 6" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
