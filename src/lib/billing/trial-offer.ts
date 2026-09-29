/**
 * The one offer the post-onboarding paywall sells — Dev Corrections (10) §1-§3.
 *
 * "The user should not need to select a plan at this stage. The flow should
 * continue directly to a free trial of the Basic plan", billed annually once
 * the trial ends: ₪568.80/year, i.e. ₪47.40/month.
 *
 * Those two figures are NOT typed here. They are derived from BILLING_PLANS,
 * the same catalogue the pricing cards, the in-app PlanPicker and Stripe's
 * inline prices all read, so the price this screen promises and the price the
 * card is later charged cannot drift apart.
 *
 * Client-safe: pure data.
 */

import { BILLING_PLANS, type BillingPlanId } from "@/lib/db/settings-types";

export const TRIAL_OFFER_PLAN: BillingPlanId = "basic";
export const TRIAL_OFFER_CADENCE = "yearly" as const;

/**
 * Matches `trialDays()`'s default in lib/stripe/config. The copy on both
 * screens says 30 in words, so STRIPE_TRIAL_DAYS must not be set to anything
 * else while this offer runs.
 */
export const TRIAL_OFFER_DAYS = 30;

/** Meta content id for the offer — same `label.<plan>.<cadence>` shape the
 *  subscription row's product_identifier uses. */
export const TRIAL_OFFER_CONTENT_ID = `label.${TRIAL_OFFER_PLAN}.${TRIAL_OFFER_CADENCE}`;

const plan = BILLING_PLANS.find((p) => p.id === TRIAL_OFFER_PLAN)!;

/** Hebrew plan name, as the catalogue spells it ("בסיסי"). */
export const TRIAL_OFFER_PLAN_NAME = plan.name;

/** List price per year, in shekels (568.8). */
export const TRIAL_OFFER_YEARLY_PRICE = Math.round(plan.priceYearly * 100) / 100;

/**
 * §3 — only what the plan includes. The catalogue also lists the features the
 * plan lacks (with `included: false`, for the comparison cards); those must
 * not appear here in any form, greyed or crossed out.
 */
export const TRIAL_OFFER_FEATURES: string[] = plan.features
  .filter((f) => f.included)
  .map((f) => f.label);

/** "568.80" — always two decimals, the way the brief writes the price. */
export function formatShekels(amount: number): string {
  return amount.toLocaleString("he-IL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
