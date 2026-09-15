/**
 * Billing data access — subscriptions are held by a TEAM, not a user.
 *
 * Access for every member of a team is decided by that team's single
 * subscription row, so an invited member works under the owner's plan while
 * their own personal team stays gated until they subscribe themselves.
 *
 * Reads go through the `team_subscription()` security-definer rpc rather than
 * selecting the table: the row carries live card tokens, and RLS grants whole
 * rows, so members are deliberately not allowed to select it directly. Write
 * paths (webhook + cron) run with the service-role admin client and live in
 * their route handlers / cron.
 *
 * Server-only.
 */

import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamId } from "@/lib/db/teams";
import type {
  BillingInvoice,
  BillingSubscription,
} from "./billing-types";

export type { BillingSubscription, BillingInvoice } from "./billing-types";

/** Shape of one `team_subscription()` row — mirrors that rpc's RETURNS TABLE
 *  in 20260806120000_team_scoped_billing.sql. Deliberately excludes card
 *  tokens and sync_payload, which members must never see. */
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

/** The subscription of an explicit team, or null when that team has none.
 *  The rpc returns no rows unless the caller owns or belongs to the team. */
export async function getTeamSubscription(
  teamId: string,
): Promise<BillingSubscription | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("team_subscription", {
    p_team_id: teamId,
  });
  if (error) return null;
  const row = (data as SubscriptionRow[] | null)?.[0];
  return row ? rowToSubscription(row) : null;
}

/** The subscription governing the team the user is currently working in.
 *  This is what the paywall reads: a member inside the owner's team resolves
 *  the owner's plan, while their own personal team resolves null until they
 *  subscribe.
 *
 *  Spec 8 §21 — memoized per request (React cache). Every DAL read gate and
 *  the layout resolve it, which used to cost one rpc each on every load.
 *  Writes happen in server actions / webhooks, which run outside a render's
 *  cache scope, so a post-write re-read there still hits the database. */
export const getCurrentSubscription = cache(
  async (): Promise<BillingSubscription | null> => {
    const teamId = await getCurrentTeamId();
    if (!teamId) return null;
    return getTeamSubscription(teamId);
  },
);

/**
 * The team whose subscription the caller may act on, or a Hebrew reason they
 * can't. Used by checkout, card update, cancel and resume.
 *
 * Only the team owner may act: a subscription row holds the card token and
 * the purchaser id, so letting a member check out while inside someone else's
 * team would overwrite the owner's payment details with theirs.
 */
export type BillingTeamTarget = { teamId: string } | { error: string };

export async function resolveBillingTeam(): Promise<BillingTeamTarget> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { error: "יש להתחבר מחדש" };

  const teamId = await getCurrentTeamId();
  if (!teamId) return { error: "לא נמצא צוות פעיל" };

  const { data: team } = await supabase
    .from("teams")
    .select("owner_user_id")
    .eq("id", teamId)
    .maybeSingle<{ owner_user_id: string }>();
  if (!team) return { error: "לא נמצא צוות פעיל" };
  if (team.owner_user_id !== userId) {
    return { error: "רק בעל הצוות יכול לרכוש מנוי עבור הצוות" };
  }
  return { teamId };
}

/** Whether this person may still start a trial. Trials are one per person,
 *  not one per team — otherwise a user could mint a new team for each new
 *  trial and never pay. */
export async function trialAvailable(): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("trial_already_used");
  // Fail closed: an unreadable grant table must not hand out a free trial.
  if (error) return false;
  return data !== true;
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

/** Completed checkout sessions for the current team, shown as invoice
 *  history. Scoped to the team so switching teams shows that team's billing,
 *  and still RLS-limited to sessions the caller themselves paid for. */
export async function listBillingInvoices(
  limit = 24,
): Promise<BillingInvoice[]> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tranzila_checkout_sessions")
    .select(
      "id, plan_id, cadence, amount_total, currency, status, tranzila_transaction_index, completed_at, created_at",
    )
    .eq("team_id", teamId)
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
