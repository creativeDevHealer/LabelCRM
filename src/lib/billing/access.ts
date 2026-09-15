/**
 * Server-side billing access enforcement.
 *
 * The gate is per TEAM, not per user: `getCurrentSubscription()` resolves the
 * subscription of the team the caller is currently working in. So an invited
 * member has full access inside a team whose owner pays, and no access inside
 * their own personal team until they subscribe there themselves. Switching
 * teams switches the answer.
 *
 * A team can also hold access without a subscription: a "skip and pay later"
 * grant issued at onboarding to a team that imported its CRM (see
 * lib/billing/grace.ts). It is checked only after the subscription fails, and
 * it is metered — `billingGateError` spends one action per write, which is why
 * reads must keep going through `billingReadGateError` instead.
 *
 * Enforcement is opt-in (BILLING_ENFORCE=true) and only active when Tranzila
 * is configured — a keyless dev install is never gated, so we can't lock
 * ourselves out. Used in two places:
 *   - the dashboard layout, to avoid server-rendering protected pages for a
 *     lapsed subscriber (page-level gating), and
 *   - individual data-mutating server actions, as a backstop against crafted
 *     requests that bypass the UI (defense in depth).
 *
 * Server-only.
 */

import { cache } from "react";
import { getCurrentSubscription, trialAvailable } from "@/lib/db/billing";
import { subscriptionGrantsAccess } from "@/lib/db/billing-types";
import type { BillingGrace, BillingSubscription } from "@/lib/db/billing-types";
import { consumeGraceAction, getCurrentGrace } from "@/lib/billing/grace";
import { isTranzilaConfigured } from "@/lib/tranzila/client";
import { activePaymentProvider, isStripeConfigured } from "@/lib/stripe/config";
import { currentImpersonation } from "@/lib/superadmin/impersonation";

export const BILLING_REQUIRED_MESSAGE =
  "נדרש מנוי פעיל כדי לבצע פעולה זו.";

/** Shown when a "pay later" team has spent its grace. Distinct from the
 *  message above because the user never lapsed — they were told this moment
 *  would come, and the ask now is a card, not a purchase decision. */
export const BILLING_GRACE_SPENT_MESSAGE =
  "תקופת ההתנסות ללא כרטיס הסתיימה. יש להוסיף אמצעי תשלום כדי להמשיך.";

/**
 * Whether the paywall is switched on for this deploy.
 *
 * The second condition is what keeps a keyless dev install ungated: with no
 * payment provider there is no way to buy your way out, so enforcing would lock
 * us out of our own app.
 *
 * QA 31/08 §11 — it used to read `isTranzilaConfigured()` specifically, from
 * when Tranzila was the only provider. That had become a live trap: §1.4 moves
 * new subscriptions to Stripe, and the moment a deploy ran Stripe without
 * Tranzila keys the paywall silently switched OFF for everyone — which is
 * exactly the enforcement "1 team = 1 subscription" depends on. Asking the
 * provider resolver instead means the gate follows the cutover.
 */
export function billingEnforced(): boolean {
  if (process.env.BILLING_ENFORCE !== "true") return false;
  const provider = activePaymentProvider();
  if (provider === "stripe") return isStripeConfigured();
  if (provider === "payplus") return !!process.env.PAYPLUS_API_KEY?.trim();
  return isTranzilaConfigured();
}

/**
 * Super Admin spec §23/§24 — the paywall does not apply to a Label admin who
 * has entered a customer workspace for support.
 *
 * Without this exemption the console would be blind to exactly the customers it
 * exists to investigate: a lapsed or cancelled workspace would paywall the
 * admin out of the very account they were asked to look at, and the DAL's read
 * gate would render every list empty.
 *
 * This grants no extra data access — RLS still scopes the admin to the one team
 * their impersonation row names, and a read-only session still cannot write.
 */
async function adminSupportBypass(): Promise<boolean> {
  return (await currentImpersonation()) !== null;
}

export type BillingGate = {
  enforced: boolean;
  hasAccess: boolean;
  subscription: BillingSubscription | null;
  /** Whether the paywall should offer a free trial rather than only paid
   *  plans. True for anyone who has never consumed their one trial —
   *  typically a member who joined someone else's team and has now switched
   *  into a team of their own, which the standard onboarding never showed
   *  them a trial for. */
  canStartTrial: boolean;
  /** The team's "skip and pay later" grant, when it ever took one. Present
   *  even once spent, so the paywall can explain why it is back. */
  grace: BillingGrace | null;
};

/**
 * Resolve the current access state. When enforcement is off, access is always
 * granted and nothing is fetched (avoids needless queries).
 *
 * Order matters: a subscription is checked first and short-circuits, so the
 * grace lookup only costs a query for teams that have no other way in.
 *
 * Spec 8 §21 — memoized per request (React cache). It only reads, and a
 * render never grants or spends access mid-flight.
 */
export const resolveBillingGate = cache(async (): Promise<BillingGate> => {
  if (!billingEnforced() || (await adminSupportBypass())) {
    return {
      enforced: false,
      hasAccess: true,
      subscription: null,
      canStartTrial: false,
      grace: null,
    };
  }
  const subscription = await getCurrentSubscription();
  if (subscriptionGrantsAccess(subscription)) {
    return {
      enforced: true,
      hasAccess: true,
      subscription,
      // Someone already inside doesn't need a trial offer.
      canStartTrial: false,
      // Nor does their grant matter any more — they converted.
      grace: null,
    };
  }

  const grace = await getCurrentGrace();
  return {
    enforced: true,
    hasAccess: grace?.active === true,
    subscription,
    // A spent grant still leaves the trial unclaimed: skipping payment was
    // never the trial, so the paywall that follows it should still offer one.
    canStartTrial: grace?.active === true ? false : await trialAvailable(),
    grace,
  };
});

/**
 * Backstop for data-mutating server actions. Returns a localized error string
 * when the caller is gated, or `null` when the action may proceed.
 *
 * This is also where grace is metered. Every write path already calls it, which
 * makes it the one place that sees "the user did something meaningful" without
 * instrumenting ~150 call sites — and, because reads go through
 * `billingReadGateError` instead, browsing never spends the budget.
 *
 * Pass `{ meter: false }` for writes that are housekeeping rather than work —
 * dismissing a notification, flipping a preference. They still require access;
 * they just shouldn't cost a user one of their counted actions.
 */
export async function billingGateError(
  opts: { meter?: boolean } = {},
): Promise<string | null> {
  if (!billingEnforced() || (await adminSupportBypass())) return null;
  const subscription = await getCurrentSubscription();
  if (subscriptionGrantsAccess(subscription)) return null;

  if (opts.meter === false) {
    const grace = await getCurrentGrace();
    if (grace?.active === true) return null;
    return grace ? BILLING_GRACE_SPENT_MESSAGE : BILLING_REQUIRED_MESSAGE;
  }

  // Charge the action. False means no live grant — never granted, spent, or
  // expired — so the paywall applies.
  if (await consumeGraceAction()) return null;
  return (await hasSpentGrace())
    ? BILLING_GRACE_SPENT_MESSAGE
    : BILLING_REQUIRED_MESSAGE;
}

/**
 * Same gate for read/list/search server actions and the public REST API.
 *
 * Deliberately NOT a call through to `billingGateError`: reading a list is not
 * a meaningful action, and charging for it would burn a grace team's budget
 * just for opening the app.
 *
 * Spec 8 §21 — memoized per request (React cache). Every DAL list/get helper
 * gates through here (`crmReadAllowed`), so one dashboard render used to run
 * this 7+ times. Only the read gate is memoized: `billingGateError` meters
 * grace per call and must keep hitting the database every time.
 */
export const billingReadGateError = cache(async (): Promise<string | null> => {
  if (!billingEnforced() || (await adminSupportBypass())) return null;
  const subscription = await getCurrentSubscription();
  if (subscriptionGrantsAccess(subscription)) return null;
  const grace = await getCurrentGrace();
  if (grace?.active === true) return null;
  return grace ? BILLING_GRACE_SPENT_MESSAGE : BILLING_REQUIRED_MESSAGE;
});

/** Whether this team had a grant and used it up — the difference between
 *  "add a card to carry on" and "you have no subscription". */
async function hasSpentGrace(): Promise<boolean> {
  const grace = await getCurrentGrace();
  return grace != null && !grace.active;
}

/** True when server pages / actions may fetch CRM data. */
export async function billingReadAllowed(): Promise<boolean> {
  return (await billingReadGateError()) === null;
}

/**
 * Actions intentionally EXEMPT from billing gates (user must reach these
 * without a paid subscription):
 *   - billing-actions (checkout, cancel, card update, reconcile)
 *   - profile-actions (account / password)
 *   - auth + onboarding + invitation accept/lookup, including the plan step's
 *     skip-and-pay-later actions (onboarding/plan/actions.ts)
 *   - public document signing (`submitSignature`, `unlockDocument`)
 */
