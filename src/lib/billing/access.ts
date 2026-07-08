/**
 * Server-side billing access enforcement.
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

import { getCurrentSubscription } from "@/lib/db/billing";
import { subscriptionGrantsAccess } from "@/lib/db/billing-types";
import type { BillingSubscription } from "@/lib/db/billing-types";
import { isTranzilaConfigured } from "@/lib/tranzila/client";

export const BILLING_REQUIRED_MESSAGE =
  "נדרש מנוי פעיל כדי לבצע פעולה זו.";

/** Whether the paywall is switched on for this deploy. */
export function billingEnforced(): boolean {
  return process.env.BILLING_ENFORCE === "true" && isTranzilaConfigured();
}

export type BillingGate = {
  enforced: boolean;
  hasAccess: boolean;
  subscription: BillingSubscription | null;
};

/**
 * Resolve the current access state. When enforcement is off, access is always
 * granted and no subscription is fetched (avoids a needless query).
 */
export async function resolveBillingGate(): Promise<BillingGate> {
  if (!billingEnforced()) {
    return { enforced: false, hasAccess: true, subscription: null };
  }
  const subscription = await getCurrentSubscription();
  return {
    enforced: true,
    hasAccess: subscriptionGrantsAccess(subscription),
    subscription,
  };
}

/**
 * Backstop for data-mutating server actions. Returns a localized error string
 * when the caller is gated, or `null` when the action may proceed.
 */
export async function billingGateError(): Promise<string | null> {
  if (!billingEnforced()) return null;
  const subscription = await getCurrentSubscription();
  return subscriptionGrantsAccess(subscription) ? null : BILLING_REQUIRED_MESSAGE;
}

/** Same gate for read/list/search server actions and the public REST API. */
export async function billingReadGateError(): Promise<string | null> {
  return billingGateError();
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
 *   - auth + onboarding + invitation accept/lookup
 *   - public document signing (`submitSignature`, `unlockDocument`)
 */
