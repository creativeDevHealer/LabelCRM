/**
 * Paid seats — Dev Corrections §10, §11, §12.
 *
 * The rule is small and the consequences are not:
 *
 *   Every plan includes משתמש פעיל אחד. Each additional ACTIVE user costs
 *   ₪29/month. Inactive or deactivated users must not count.
 *
 * §12's worked example is the test case: צמיחה (₪129) with 3 active users is
 * ₪129 + 2 × ₪29 = ₪187/month.
 *
 * Where the number comes from: §12 says "Seat billing should use the number of
 * Active Users in the Workspace's User Management area", which is the
 * `team_members` roster behind /dashboard/users. `status = 'active'` is the
 * only state that bills — the roster also has 'on_hold', 'pending' and
 * 'suspended', and none of those is someone using the product.
 *
 * The roster is the INPUT. The number actually charged lives on
 * `billing_subscriptions.seats`, because it has to match what the payment
 * provider was last told; a divergence between the two is the signal that a
 * proration is due, and collapsing them into one value would erase it.
 *
 * Server-only.
 */

import { createClient } from "@/lib/supabase/server";
import { getCurrentTeam } from "@/lib/db/teams";
import type { tryCreateAdminClient } from "@/lib/supabase/admin";
import { BILLING_PLANS } from "@/lib/db/settings-types";
import { INCLUDED_SEATS, SEAT_PRICE_MONTHLY } from "@/lib/entitlements/plans";

type AdminClient = NonNullable<ReturnType<typeof tryCreateAdminClient>>;

/** Roster states that count as an active user for billing. Exactly one, by
 *  design — see the module comment. */
const BILLABLE_STATUSES = ["active"];

/* ==========================================================================
 * Counting
 * ======================================================================== */

/**
 * Active users in the current team's roster.
 *
 * Never returns less than 1: the workspace owner is seeded into the roster at
 * signup, so a zero here means the roster query failed rather than that a live
 * workspace has nobody in it. Clamping avoids billing someone for -1 seats on
 * a transient read error.
 */
export async function currentActiveSeats(): Promise<number> {
  const team = await getCurrentTeam();
  if (!team) return INCLUDED_SEATS;
  try {
    const supabase = await createClient();
    const { count } = await supabase
      .from("team_members")
      .select("id", { count: "exact", head: true })
      .eq("workspace_user_id", team.ownerUserId)
      .in("status", BILLABLE_STATUSES);
    return Math.max(INCLUDED_SEATS, count ?? INCLUDED_SEATS);
  } catch {
    return INCLUDED_SEATS;
  }
}

/**
 * Same count for the service-role paths — checkout provisioning, the renewal
 * cron, the Stripe webhook — which run outside any user session and so cannot
 * use the cookie-scoped client above.
 */
export async function teamActiveSeats(
  admin: AdminClient,
  teamId: string,
): Promise<number> {
  try {
    const { data: team } = await admin
      .from("teams")
      .select("owner_user_id")
      .eq("id", teamId)
      .maybeSingle<{ owner_user_id: string }>();
    if (!team) return INCLUDED_SEATS;

    const { count } = await admin
      .from("team_members")
      .select("id", { count: "exact", head: true })
      .eq("workspace_user_id", team.owner_user_id)
      .in("status", BILLABLE_STATUSES);
    return Math.max(INCLUDED_SEATS, count ?? INCLUDED_SEATS);
  } catch {
    return INCLUDED_SEATS;
  }
}

/* ==========================================================================
 * Pricing
 * ======================================================================== */

export type Cadence = "monthly" | "yearly";

/** Seats billed on top of the one the plan includes. */
export function extraSeats(activeSeats: number): number {
  return Math.max(0, activeSeats - INCLUDED_SEATS);
}

/**
 * Price of one extra seat for the billing period.
 *
 * §10 gives a monthly figure only. The yearly cadence carries the same 40%
 * discount the plan prices do (`priceYearly = priceMonthly * 12 * 0.6`) —
 * charging full freight for seats on a discounted annual plan would mean the
 * per-seat cost silently rises when a customer commits for longer, which is
 * the wrong direction and not something the spec asks for.
 */
export function seatPrice(cadence: Cadence): number {
  const raw =
    cadence === "monthly"
      ? SEAT_PRICE_MONTHLY
      : SEAT_PRICE_MONTHLY * 12 * 0.6;
  return Math.round(raw * 100) / 100;
}

/** Total seat charge for the period. */
export function seatAmount(activeSeats: number, cadence: Cadence): number {
  return Math.round(extraSeats(activeSeats) * seatPrice(cadence) * 100) / 100;
}

/** List price of the plan alone, before seats. */
export function planAmount(planId: string, cadence: Cadence): number {
  const plan = BILLING_PLANS.find((p) => p.id === planId);
  if (!plan) return 0;
  const raw = cadence === "monthly" ? plan.priceMonthly : plan.priceYearly;
  return Math.round(raw * 100) / 100;
}

export type SeatBreakdown = {
  activeSeats: number;
  extraSeats: number;
  seatPrice: number;
  planAmount: number;
  seatAmount: number;
  total: number;
};

/**
 * The whole §12 calculation in one object, so the invoice, the billing tab and
 * the provider charge all derive the number the same way instead of each
 * re-implementing "plan + (n-1) × 29".
 */
export function seatBreakdown(
  planId: string,
  cadence: Cadence,
  activeSeats: number,
): SeatBreakdown {
  const plan = planAmount(planId, cadence);
  const seats = seatAmount(activeSeats, cadence);
  return {
    activeSeats,
    extraSeats: extraSeats(activeSeats),
    seatPrice: seatPrice(cadence),
    planAmount: plan,
    seatAmount: seats,
    total: Math.round((plan + seats) * 100) / 100,
  };
}

/* ==========================================================================
 * Keeping the billed quantity in step with the roster
 * ======================================================================== */

/**
 * Recompute the team's seat count from the roster and store it on the
 * subscription, returning the new count when it actually changed.
 *
 * Called after any roster change that can alter the active-user count
 * (activate, suspend, delete, invitation accepted). Returns `null` when
 * nothing moved, which lets the caller skip the provider round-trip — most
 * roster edits are renames and role changes, not seat changes.
 *
 * Deliberately does NOT talk to the payment provider itself: this module knows
 * arithmetic and rosters, and wiring it to a provider would make every roster
 * edit depend on Stripe being reachable. The caller owns that step.
 */
export async function syncSeatQuantity(
  admin: AdminClient,
  teamId: string,
): Promise<{ seats: number; previous: number } | null> {
  const seats = await teamActiveSeats(admin, teamId);

  const { data: sub } = await admin
    .from("billing_subscriptions")
    .select("seats")
    .eq("team_id", teamId)
    .maybeSingle<{ seats: number | null }>();
  if (!sub) return null;

  const previous = sub.seats ?? INCLUDED_SEATS;
  if (previous === seats) return null;

  const { error } = await admin
    .from("billing_subscriptions")
    .update({ seats })
    .eq("team_id", teamId);
  if (error) {
    console.error("syncSeatQuantity failed", teamId, error.message);
    return null;
  }
  return { seats, previous };
}
