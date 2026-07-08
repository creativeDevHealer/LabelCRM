/**
 * Billing data access — Tranzila subscriptions.
 *
 * Read paths use the RLS-scoped server client (users see only their own
 * subscription). Write paths (webhook + cron) run with the service-role
 * admin client and live in their route handlers / cron.
 *
 * Server-only.
 */

import { createClient } from "@/lib/supabase/server";
import type {
  BillingInvoice,
  BillingSubscription,
} from "./billing-types";

export type { BillingSubscription, BillingInvoice } from "./billing-types";

type SubscriptionRow = {
  plan_id: string;
  cadence: string;
  access_level: string;
  is_active: boolean;
  trial_active: boolean;
  will_renew: boolean;
  period_type: string | null;
  amount: number | string | null;
  currency: string;
  expires_at: string | null;
  trial_ends_at: string | null;
  last_transaction_index: string | null;
  card_last4: string | null;
  card_brand: string | null;
};

const SUBSCRIPTION_SELECT =
  "plan_id, cadence, access_level, is_active, trial_active, will_renew, period_type, amount, currency, expires_at, trial_ends_at, last_transaction_index, card_last4, card_brand";

function rowToSubscription(r: SubscriptionRow): BillingSubscription {
  const level =
    r.access_level === "active" || r.access_level === "trial"
      ? r.access_level
      : "inactive";
  return {
    planId: r.plan_id,
    cadence: r.cadence,
    accessLevel: level,
    isActive: r.is_active === true,
    trialActive: r.trial_active === true,
    willRenew: r.will_renew === true,
    periodType: r.period_type,
    amount: r.amount == null ? null : Number(r.amount),
    currency: r.currency ?? "ILS",
    expiresAt: r.expires_at,
    trialEndsAt: r.trial_ends_at,
    lastTransactionIndex: r.last_transaction_index,
    cardLast4: r.card_last4,
    cardBrand: r.card_brand,
  };
}

async function currentUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

/** The current user's subscription, or null if they've never subscribed. */
export async function getCurrentSubscription(): Promise<BillingSubscription | null> {
  const userId = await currentUserId();
  if (!userId) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("billing_subscriptions")
    .select(SUBSCRIPTION_SELECT)
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data) return null;
  return rowToSubscription(data as SubscriptionRow);
}

type InvoiceRow = {
  id: string;
  plan_id: string;
  cadence: string;
  amount_total: number | string | null;
  currency: string;
  status: string;
  tranzila_transaction_index: string | null;
  completed_at: string | null;
  created_at: string;
};

/** Completed checkout sessions, shown as invoice history. */
export async function listBillingInvoices(
  limit = 24,
): Promise<BillingInvoice[]> {
  const userId = await currentUserId();
  if (!userId) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tranzila_checkout_sessions")
    .select(
      "id, plan_id, cadence, amount_total, currency, status, tranzila_transaction_index, completed_at, created_at",
    )
    .eq("user_id", userId)
    .neq("status", "pending")
    // Card-update captures are ₪0 token swaps, not real invoices.
    .neq("checkout_mode", "update_card")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error || !data) return [];
  return (data as InvoiceRow[]).map((r) => ({
    id: r.id,
    planId: r.plan_id,
    cadence: r.cadence,
    amount: r.amount_total == null ? 0 : Number(r.amount_total),
    currency: r.currency ?? "ILS",
    status:
      r.status === "complete"
        ? "paid"
        : r.status === "failed"
          ? "failed"
          : "pending",
    date: r.completed_at ?? r.created_at,
    transactionIndex: r.tranzila_transaction_index,
  }));
}
