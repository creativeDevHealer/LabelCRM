"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  FAIR_USE_FOOTNOTE,
  BILLING_PLANS,
} from "@/lib/db/settings-types";
import { LIMIT_CTA } from "@/lib/entitlements/messages";

/**
 * Full-screen "this feature needs a higher plan" state — Dev Corrections §8.3.
 *
 * §8.3: "If the user attempts to access/create a project, show an upgrade
 * state." Not an error, and not an empty board: an empty board says "you have
 * no projects yet, add one", which is a lie when the plan cannot hold any.
 *
 * Generic rather than project-specific because §8.5 puts תפוצות in exactly the
 * same position on בסיסי, and a second copy of this screen would drift from
 * the first.
 */
export function FeatureUpgradeState({
  /** Hebrew feature name, e.g. "פרויקטים". §7: never the English term. */
  featureName,
  /** One line on what the feature does, so the upsell is informative. */
  description,
  /** The lowest plan that includes it — named so the CTA is concrete. */
  requiredPlanId = "growth",
  /** Bullets shown under the description. Optional. */
  highlights = [],
}: {
  featureName: string;
  description: string;
  requiredPlanId?: string;
  highlights?: string[];
}) {
  const router = useRouter();
  const plan = BILLING_PLANS.find((p) => p.id === requiredPlanId);

  return (
    <div
      dir="rtl"
      className="flex min-h-full flex-col items-center justify-center px-6 py-16"
    >
      <div className="w-full max-w-[520px] rounded-[26px] bg-[#FAFAFD] p-8 text-center ring-1 ring-[var(--color-border-soft)]">
        <span
          aria-hidden="true"
          className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
        >
          <svg
            width="26"
            height="26"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="11" width="18" height="10" rx="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
        </span>

        <h1 className="mt-5 text-[22px] font-bold text-[var(--color-fg)]">
          {featureName} אינם כלולים בחבילה שלך
        </h1>
        <p className="mx-auto mt-3 max-w-[420px] text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
          {description}
        </p>

        {highlights.length > 0 && (
          <ul className="mx-auto mt-5 flex max-w-[360px] flex-col gap-2.5 text-right text-[13.5px] text-[var(--color-fg)]">
            {highlights.map((h) => (
              <li key={h} className="flex items-center gap-2.5">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="var(--color-primary)"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="shrink-0"
                >
                  <circle cx="12" cy="12" r="10" />
                  <path d="m8.5 12.2 2.4 2.4 4.6-5" />
                </svg>
                <span>{h}</span>
              </li>
            ))}
          </ul>
        )}

        <button
          type="button"
          onClick={() => router.push("/dashboard/settings?tab=billing")}
          className="mt-7 inline-flex h-12 items-center justify-center rounded-full bg-[var(--color-primary)] px-8 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)]"
        >
          {LIMIT_CTA}
          {plan ? ` לחבילת ${plan.name}` : ""}
        </button>

        {/* §6 — this screen names an unlimited tier in the plan it points at,
            so the footnote that qualifies it travels with it. */}
        <p className="mt-5 text-[11.5px] leading-relaxed text-[var(--color-fg-subtle)]">
          {FAIR_USE_FOOTNOTE}
        </p>
      </div>
    </div>
  );
}
