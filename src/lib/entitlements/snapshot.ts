/**
 * A team's entitlement picture, for rendering — Dev Corrections §8, §12.
 *
 * §8 says the system must know "which plan the Workspace has / which features
 * are enabled / what quota applies to each feature / current usage". The
 * enforcement side of that lives in `server.ts`; this is the same knowledge
 * shaped for display: a usage bar in Settings, a "982 מתוך 1,000" hint before
 * an import, the seat breakdown next to the price.
 *
 * Read-only, and never the basis for an allow/deny decision — those go through
 * `checkAbsoluteQuota` / `consumeMonthlyQuota`, which re-derive the answer at
 * the moment of the write. A snapshot is by definition already stale.
 *
 * Server-only.
 */

import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamId } from "@/lib/db/teams";
import {
  ABSOLUTE_METRICS,
  MONTHLY_METRICS,
  planEntitlements,
  type PlanFeature,
  type QuotaMetric,
} from "@/lib/entitlements/plans";
import {
  absoluteUsage,
  currentPlanId,
  effectiveLimit,
  entitlementsEnforced,
} from "@/lib/entitlements/server";
import {
  currentActiveSeats,
  seatBreakdown,
  type Cadence,
  type SeatBreakdown,
} from "@/lib/entitlements/seats";
import { getCurrentSubscription } from "@/lib/db/billing";

export type MetricUsage = {
  metric: QuotaMetric;
  used: number;
  /** null = ללא הגבלה. `isFairUse` says whether an internal ceiling still
   *  applies behind that word (§6). */
  limit: number | null;
  isFairUse: boolean;
  /** 0–1, or null when there is no ceiling to be a fraction of. */
  ratio: number | null;
  /** True when the plan does not include this at all (§8.3, §8.5). */
  locked: boolean;
};

export type EntitlementsSnapshot = {
  enforced: boolean;
  planId: string | null;
  features: Record<PlanFeature, boolean>;
  metrics: MetricUsage[];
  seats: SeatBreakdown;
};

/** Monthly counters for the team's current billing month, zero-filled. */
async function monthlyUsage(teamId: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const m of MONTHLY_METRICS) out[m] = 0;
  try {
    const supabase = await createClient();
    const { data } = await supabase.rpc("team_usage", { p_team_id: teamId });
    for (const row of (data ?? []) as { metric: string; used: number }[]) {
      out[row.metric] = row.used ?? 0;
    }
  } catch {
    // A failed read shows zeros. This is a display path, so being wrong here
    // costs a misleading progress bar, never an incorrect allow/deny.
  }
  return out;
}

export async function entitlementsSnapshot(): Promise<EntitlementsSnapshot> {
  const planId = await currentPlanId();
  const teamId = await getCurrentTeamId();
  const sub = await getCurrentSubscription();
  const cadence: Cadence = sub?.cadence === "yearly" ? "yearly" : "monthly";
  const activeSeats = await currentActiveSeats();

  const base: EntitlementsSnapshot = {
    enforced: entitlementsEnforced(),
    planId,
    features: planEntitlements(planId).features,
    metrics: [],
    seats: seatBreakdown(planId ?? "basic", cadence, activeSeats),
  };
  if (!teamId) return base;

  const monthly = await monthlyUsage(teamId);

  const metrics: MetricUsage[] = [];

  for (const metric of ABSOLUTE_METRICS) {
    const { limit, isFairUse } = await effectiveLimit(metric, planId, teamId);
    // Skip the count entirely for a locked or unlimited metric — there is
    // nothing to show a fraction of, and the project count in particular is
    // the most expensive of the three to compute.
    const used = limit === null || limit === 0 ? 0 : await absoluteUsage(metric);
    metrics.push(toUsage(metric, used, limit, isFairUse));
  }

  for (const metric of MONTHLY_METRICS) {
    const { limit, isFairUse } = await effectiveLimit(metric, planId, teamId);
    metrics.push(toUsage(metric, monthly[metric] ?? 0, limit, isFairUse));
  }

  return { ...base, metrics };
}

function toUsage(
  metric: QuotaMetric,
  used: number,
  limit: number | null,
  isFairUse: boolean,
): MetricUsage {
  return {
    metric,
    used,
    limit,
    isFairUse,
    ratio: limit && limit > 0 ? Math.min(1, used / limit) : null,
    locked: limit === 0,
  };
}
