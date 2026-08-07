/** Client-safe billing types (no server imports). */

export type BillingAccessLevel = "inactive" | "trial" | "active";

export type BillingSubscription = {
  planId: string;
  cadence: string;
  accessLevel: BillingAccessLevel;
  isActive: boolean;
  trialActive: boolean;
  willRenew: boolean;
  periodType: string | null;
  amount: number | null;
  currency: string;
  expiresAt: string | null;
  trialEndsAt: string | null;
  lastTransactionIndex: string | null;
  /** Last 4 digits of the saved card, when Tranzila returned them. */
  cardLast4: string | null;
  /** Card brand (e.g. "Visa"), when resolvable. */
  cardBrand: string | null;
};

/** A completed payment, surfaced as an invoice row in the billing UI. */
export type BillingInvoice = {
  id: string;
  planId: string;
  cadence: string;
  amount: number;
  currency: string;
  status: "paid" | "pending" | "failed";
  date: string;
  transactionIndex: string | null;
};

/**
 * A team's "skip and pay later" grant — temporary access given to a team that
 * imported its CRM during onboarding instead of paying on the spot.
 *
 * `active` is computed by the database (see `billing_grace()`), which is the
 * only place that can compare `expiresAt` against a trustworthy clock. Clients
 * render `remaining` but must not decide access from it.
 */
export type BillingGrace = {
  actionsUsed: number;
  actionLimit: number;
  /** Contacts present when the grant was issued — the import it was given for. */
  importedContacts: number;
  grantedAt: string;
  expiresAt: string;
  exhaustedAt: string | null;
  active: boolean;
};

/** Actions left before the paywall returns. Never negative. */
export function graceRemaining(grace: BillingGrace | null): number {
  if (!grace) return 0;
  return Math.max(0, grace.actionLimit - grace.actionsUsed);
}

/** True when the subscription currently grants access (paid or in-trial). */
export function subscriptionGrantsAccess(
  sub: BillingSubscription | null,
): boolean {
  if (!sub) return false;
  if (!sub.isActive) return false;
  if (sub.accessLevel === "inactive") return false;
  if (sub.expiresAt) {
    const ms = Date.parse(sub.expiresAt);
    if (!Number.isNaN(ms) && ms < Date.now()) return false;
  }
  return true;
}
