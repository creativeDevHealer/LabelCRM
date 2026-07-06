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
