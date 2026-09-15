/**
 * Entitlement enforcement — Dev Corrections §8.
 *
 * §8 is explicit that showing the limits on the pricing cards "is not enough":
 * the system must know which plan the workspace has, which features are
 * enabled, what quota applies, current usage, and whether the next action is
 * allowed. This module is that knowledge, and it is the ONLY place allowed to
 * answer the last question.
 *
 * Two enforcement shapes, matching the two shapes of quota in
 * `lib/entitlements/plans.ts`:
 *
 *   absolute — `checkAbsoluteQuota` counts live rows and refuses when the next
 *              N would cross the line. Deleting frees the allowance again,
 *              which is what a customer expects from "עד 1,000 אנשי קשר".
 *   monthly  — `consumeMonthlyQuota` spends against an atomic counter in the
 *              database. Never refunded, because the cost was already paid on
 *              our side the moment the document went out or the tokens burned.
 *
 * Relationship to `lib/billing/access.ts`: that module answers "may this team
 * use the product at all" (do they have a live subscription). This one answers
 * "given that they may, how much". Both are called; neither replaces the
 * other. A gated team never reaches these checks, and a paying team never
 * fails that one.
 *
 * Server-only.
 */

import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamId } from "@/lib/db/teams";
import { stageTypeOutcome } from "@/lib/db/pipeline-types";
import { getCurrentSubscription } from "@/lib/db/billing";
import { subscriptionGrantsAccess } from "@/lib/db/billing-types";
import { billingEnforced } from "@/lib/billing/access";
import { currentImpersonation } from "@/lib/superadmin/impersonation";
import {
  fairUseCeiling,
  planEntitlements,
  type AbsoluteMetric,
  type MonthlyMetric,
  type PlanFeature,
  type QuotaMetric,
} from "@/lib/entitlements/plans";
import {
  fairUseDetail,
  featureLockedDetail,
  limitDetail,
  limitErrorMessage,
} from "@/lib/entitlements/messages";

/* ==========================================================================
 * Denials
 * ======================================================================== */

/**
 * Why an action was refused. Structured rather than a bare string so the UI
 * can render the §9 dialog (title + specific detail + CTA) while server
 * actions, whose only return channel is an `error` field, use `.message`.
 */
export type EntitlementDenial = {
  /** feature = not in the plan at all; quota = allowance spent; fair_use =
   *  an "unlimited" plan that hit its §6 internal ceiling. */
  kind: "feature" | "quota" | "fair_use";
  metric: QuotaMetric;
  /** The ceiling that was hit. null only for `feature` denials. */
  limit: number | null;
  used: number;
  planId: string | null;
  /** Hebrew sentence naming the specific limit. */
  detail: string;
  /** Flat Hebrew string for action-layer `{ error }` returns. */
  message: string;
};

function denial(
  kind: EntitlementDenial["kind"],
  metric: QuotaMetric,
  limit: number | null,
  used: number,
  planId: string | null,
  detail: string,
): EntitlementDenial {
  return { kind, metric, limit, used, planId, detail, message: limitErrorMessage(detail) };
}

/* ==========================================================================
 * The switch
 * ======================================================================== */

/**
 * Whether quotas bite on this deploy.
 *
 * Defaults to following the paywall (`BILLING_ENFORCE`), so a keyless dev
 * install is not silently capped at the entry tier's allowance — with no
 * subscription row every local workspace would otherwise resolve to בסיסי and
 * lose projects entirely, which would make the feature undevelopable.
 *
 * `ENTITLEMENTS_ENFORCE` overrides in both directions: `true` to test quotas
 * without switching the paywall on, `false` to ship the paywall with quotas
 * still dark.
 */
export function entitlementsEnforced(): boolean {
  const flag = process.env.ENTITLEMENTS_ENFORCE?.trim();
  if (flag === "true") return true;
  if (flag === "false") return false;
  return billingEnforced();
}

/** §23/§24 of the Super Admin spec — a support session is not a customer and
 *  must not be blocked by the customer's allowance. Mirrors the same bypass in
 *  lib/billing/access.ts. */
async function supportBypass(): Promise<boolean> {
  return (await currentImpersonation()) !== null;
}

async function enforcementOff(): Promise<boolean> {
  return !entitlementsEnforced() || (await supportBypass());
}

/* ==========================================================================
 * Which plan, and what does it allow
 * ======================================================================== */

/**
 * The plan whose entitlements apply right now.
 *
 * A team inside its "skip and pay later" grace window has no subscription at
 * all. It resolves to `null`, and `planEntitlements(null)` deliberately falls
 * back to בסיסי — a grace team gets the entry tier's allowance, not the top
 * one, which is the conservative reading of a grant that was never a purchase.
 */
export async function currentPlanId(): Promise<string | null> {
  const sub = await getCurrentSubscription();
  if (!sub || !subscriptionGrantsAccess(sub)) return null;
  return sub.planId;
}

/**
 * Per-team quota overrides (§8.5/§8.6 "configurable"). A metric absent from
 * the map uses the plan default.
 *
 * The map distinguishes "no override" (key absent) from "override to
 * unlimited" (key present, value null), which is why it is a Map rather than
 * a plain record of numbers.
 */
async function limitOverrides(
  teamId: string,
): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  try {
    const supabase = await createClient();
    const { data } = await supabase
      .from("billing_plan_limit_overrides")
      .select("metric, limit_value")
      .eq("team_id", teamId);
    for (const row of (data ?? []) as { metric: string; limit_value: number | null }[]) {
      out.set(row.metric, row.limit_value);
    }
  } catch {
    // An unreadable override table means "no overrides", never "no limits":
    // failing open here would hand every team unlimited everything.
  }
  return out;
}

/**
 * The ceiling actually enforced for a metric, and whether it is the §6
 * fair-use backstop rather than an advertised quota.
 *
 * Resolution order: per-team override → plan quota → (when that is
 * "ללא הגבלה") the fair-use ceiling for cost-bearing metrics, or genuinely no
 * ceiling for storage-shaped ones.
 */
export type EffectiveLimit = {
  limit: number | null;
  /** True when `limit` came from FAIR_USE_CEILING, so exceeding it produces
   *  the §6 message rather than the §9 upgrade prompt. */
  isFairUse: boolean;
};

export async function effectiveLimit(
  metric: QuotaMetric,
  planId: string | null,
  teamId: string,
): Promise<EffectiveLimit> {
  const overrides = await limitOverrides(teamId);
  if (overrides.has(metric)) {
    return { limit: overrides.get(metric) ?? null, isFairUse: false };
  }
  const quota = planEntitlements(planId).quotas[metric];
  if (quota !== null) return { limit: quota, isFairUse: false };
  const ceiling = fairUseCeiling(metric);
  return ceiling === null
    ? { limit: null, isFairUse: false }
    : { limit: ceiling, isFairUse: true };
}

/* ==========================================================================
 * Absolute quotas — contacts, active tasks, active projects
 * ======================================================================== */

/** Live count for an absolute metric, scoped to the current team. */
export async function absoluteUsage(metric: AbsoluteMetric): Promise<number> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return 0;
  const supabase = await createClient();

  if (metric === "contacts") {
    const { count } = await supabase
      .from("contacts")
      .select("id", { count: "exact", head: true })
      .eq("team_id", teamId);
    return count ?? 0;
  }

  if (metric === "tasks") {
    // §7 says "משימות פעילות". A completed or cancelled task is history, and
    // counting it would mean a busy team eventually cannot create a task
    // however much they tidy up.
    const { count } = await supabase
      .from("tasks")
      .select("id", { count: "exact", head: true })
      .eq("team_id", teamId)
      .in("status", ["פתוח", "בתהליך"]);
    return count ?? 0;
  }

  return activeProjectCount(teamId, supabase);
}

/**
 * "פרויקטים פעילים" — pipeline items whose stage is not an outcome stage.
 *
 * The active/closed distinction lives in each pipeline's `stages` jsonb
 * (the status's outcome mark — `stageTypeOutcome` in pipeline-types.ts), so
 * it cannot be expressed as a column filter. Rather than a jsonb join, this
 * pulls the two small columns it needs and counts in memory.
 *
 * That is bounded by design: the only plan with a finite project quota is
 * צמיחה at 100, so a team anywhere near the limit has a few hundred rows of
 * `(pipeline_id, stage_key)`. Plans with unlimited projects never call this —
 * `checkAbsoluteQuota` returns before counting.
 */
async function activeProjectCount(
  teamId: string,
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<number> {
  const { data: pipelines } = await supabase
    .from("pipelines")
    .select("id, stages")
    .eq("team_id", teamId);

  type StageRow = { key?: string; type?: string };
  const closedByPipeline = new Map<string, Set<string>>();
  for (const p of (pipelines ?? []) as { id: string; stages: StageRow[] | null }[]) {
    const closed = new Set<string>();
    for (const s of p.stages ?? []) {
      // Spec 8 §10 — closed = marked with an outcome; every other status is open.
      if (s?.key && stageTypeOutcome(s.type) !== null) {
        closed.add(s.key);
      }
    }
    closedByPipeline.set(p.id, closed);
  }

  const { data: items } = await supabase
    .from("pipeline_items")
    .select("pipeline_id, stage_key")
    .eq("team_id", teamId);

  let active = 0;
  for (const it of (items ?? []) as { pipeline_id: string; stage_key: string }[]) {
    // Unknown pipeline (RLS-filtered, or a stage key with no descriptor) counts
    // as active: an item we cannot classify is still an item taking up space,
    // and under-counting is the direction that lets the limit be bypassed.
    if (!closedByPipeline.get(it.pipeline_id)?.has(it.stage_key)) active += 1;
  }
  return active;
}

/**
 * May the team add `adding` more of `metric`?
 *
 * Returns `null` when allowed. Call this BEFORE the insert — it is a check,
 * not a reservation, so two racing requests can both pass at the boundary and
 * land one row over. That is accepted deliberately: making it exact would mean
 * a lock or a counter on the hot path of every contact creation, and a team
 * momentarily at 1,001 of 1,000 costs nobody anything. The monthly quotas,
 * where each unit costs real money, use the atomic path instead.
 */
export async function checkAbsoluteQuota(
  metric: AbsoluteMetric,
  adding = 1,
): Promise<EntitlementDenial | null> {
  if (await enforcementOff()) return null;
  const teamId = await getCurrentTeamId();
  if (!teamId) return null;

  const planId = await currentPlanId();
  const { limit, isFairUse } = await effectiveLimit(metric, planId, teamId);

  // Unlimited and no fair-use ceiling → nothing to count, so don't.
  if (limit === null) return null;

  // §8.3 — a zero quota is not "you ran out", it is "not included in the plan"
  // and needs the upgrade STATE rather than the limit message.
  if (limit === 0) {
    return denial("feature", metric, 0, 0, planId, featureLockedDetail(metric, planId));
  }

  const used = await absoluteUsage(metric);
  if (used + adding <= limit) return null;

  return denial(
    isFairUse ? "fair_use" : "quota",
    metric,
    limit,
    used,
    planId,
    isFairUse ? fairUseDetail(metric) : limitDetail(metric, limit, planId),
  );
}

/* ==========================================================================
 * Monthly quotas — signature documents, broadcasts, AI
 * ======================================================================== */

/**
 * Spend `amount` against a monthly allowance, atomically.
 *
 * Returns `null` when the spend succeeded. Unlike the absolute check this is a
 * mutation: on success the allowance is already gone, so the caller must be
 * about to perform the action. If the action then fails for an unrelated
 * reason the unit is lost, which is the right trade for metrics that cost us
 * money — we would rather occasionally over-charge an allowance than let a
 * retry loop mint free tokens.
 */
export async function consumeMonthlyQuota(
  metric: MonthlyMetric,
  amount = 1,
): Promise<EntitlementDenial | null> {
  if (await enforcementOff()) return null;
  if (amount <= 0) return null;
  const teamId = await getCurrentTeamId();
  if (!teamId) return null;

  const planId = await currentPlanId();
  const { limit, isFairUse } = await effectiveLimit(metric, planId, teamId);

  if (limit === 0) {
    return denial("feature", metric, 0, 0, planId, featureLockedDetail(metric, planId));
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("consume_team_usage", {
    p_team_id: teamId,
    p_metric: metric,
    p_amount: amount,
    p_limit: limit,
  });

  if (error) {
    // Fail OPEN for monthly quotas specifically. These sit in front of work
    // the user has already committed to (a document about to be sent, an
    // assistant reply mid-conversation), and a transient database error is our
    // fault, not theirs. The absolute checks fail open too, by returning null
    // above when the team cannot be resolved.
    console.error("consume_team_usage failed", metric, error.message);
    return null;
  }

  const row = (data as { allowed: boolean; used: number }[] | null)?.[0];
  if (!row || row.allowed) return null;

  return denial(
    isFairUse ? "fair_use" : "quota",
    metric,
    limit,
    row.used,
    planId,
    isFairUse ? fairUseDetail(metric) : limitDetail(metric, limit ?? row.used, planId),
  );
}

/**
 * Give back a previously consumed unit.
 *
 * Only for the case where we spent the allowance and then discovered the
 * action could not happen at all — a broadcast whose recipient list resolved
 * to nobody, say. Implemented as a negative-amount consume with no ceiling, so
 * it shares the counter's atomicity.
 */
export async function refundMonthlyQuota(
  metric: MonthlyMetric,
  amount: number,
): Promise<void> {
  if (await enforcementOff()) return;
  if (amount <= 0) return;
  const teamId = await getCurrentTeamId();
  if (!teamId) return;
  try {
    const supabase = await createClient();
    await supabase.rpc("consume_team_usage", {
      p_team_id: teamId,
      p_metric: metric,
      // The counter has a `used >= 0` constraint, so an over-refund is
      // rejected by the database rather than driving the balance negative.
      p_amount: -amount,
      p_limit: null,
    });
  } catch {
    // Best-effort. A lost refund over-charges one unit of allowance; a thrown
    // error here would fail an action that already succeeded.
  }
}

/* ==========================================================================
 * Feature switches
 * ======================================================================== */

/**
 * §8.3 / §8.5 — a whole feature the plan does not include. Distinct from a
 * spent quota: the answer is never "wait until next month".
 */
export async function requireFeature(
  feature: PlanFeature,
): Promise<EntitlementDenial | null> {
  if (await enforcementOff()) return null;
  const planId = await currentPlanId();
  if (planEntitlements(planId).features[feature]) return null;

  const metric: QuotaMetric =
    feature === "projects"
      ? "projects"
      : feature === "broadcasts"
        ? "broadcasts_monthly"
        : "contacts";

  const detail =
    feature === "whatsapp"
      ? `צ'אט וואטסאפ אינו כלול בחבילה הנוכחית.`
      : featureLockedDetail(metric, planId);

  return denial("feature", metric, 0, 0, planId, detail);
}

/** Convenience for UI code that only needs a yes/no. */
export async function hasFeature(feature: PlanFeature): Promise<boolean> {
  return (await requireFeature(feature)) === null;
}
