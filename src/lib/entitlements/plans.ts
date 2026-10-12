/**
 * Plan catalogue and entitlements — the single source of truth for what each
 * subscription tier costs, shows, and is allowed to do.
 *
 * Dev Corrections §2–§8. Deliberately client-safe (no server imports): the
 * pricing cards, the paywall, the upgrade dialogs and the server-side
 * enforcement all read THIS file, so a limit shown on a card and the limit
 * actually enforced can never drift apart.
 *
 * Three paid tiers, monthly prices per §2.1:
 *   basic    בסיסי   ₪79
 *   growth   צמיחה   ₪129
 *   advanced מתקדם   ₪199
 *
 * The English ids are internal only. §2.1 is explicit that "Basic / Growth /
 * Advanced" must never reach the Hebrew front-end, so every user-facing string
 * in here is Hebrew and the ids stay in code and in the database.
 *
 * On the legacy `free` plan: the previous catalogue led with a ₪0 "התחלה"
 * tier. It is gone from the picker, but its id is still recognised by
 * `planEntitlements()` so an existing row carrying it resolves to the basic
 * tier rather than to "no entitlements at all" — see the fallback note there.
 */

/** Internal plan identifiers. Persisted in `billing_subscriptions.plan_id`. */
export type PlanId = "basic" | "growth" | "advanced";

export const PLAN_IDS: PlanId[] = ["basic", "growth", "advanced"];

/**
 * A metered capability. Split by how it is counted, because the two kinds
 * enforce differently:
 *
 *   absolute  — a live row count (contacts, active tasks, active projects).
 *               Deleting frees the allowance back up, so these are counted
 *               straight off the table and never need a stored counter.
 *   monthly   — consumption inside one billing month (§8.4 "resets each
 *               billing month"). Spending is a one-way ratchet: deleting a
 *               document you already sent for signature must not refund the
 *               quota, so these live in `billing_usage_counters`.
 */
export type AbsoluteMetric = "contacts" | "tasks" | "projects";
export type MonthlyMetric =
  | "documents_monthly"
  | "broadcasts_monthly"
  | "ai_monthly";
export type QuotaMetric = AbsoluteMetric | MonthlyMetric;

export const ABSOLUTE_METRICS: AbsoluteMetric[] = [
  "contacts",
  "tasks",
  "projects",
];
export const MONTHLY_METRICS: MonthlyMetric[] = [
  "documents_monthly",
  "broadcasts_monthly",
  "ai_monthly",
];

/**
 * A quota value.
 *   number → hard cap.
 *   null   → "ללא הגבלה*" (§5/§6). Not literally unbounded: metrics that cost
 *            us money per use still carry a FAIR_USE ceiling below.
 *   0      → the feature is not included in the plan at all (§8.3, §8.5).
 */
export type Quota = number | null;

/** §10 — every plan includes one active user; each additional one is ₪29/mo. */
export const SEAT_PRICE_MONTHLY = 29;
export const INCLUDED_SEATS = 1;

/**
 * §6 Fair Use. The point of the asterisk is that "ללא הגבלה" must not create
 * unlimited API/infrastructure liability, so the three metrics that cost real
 * money per use keep an internal ceiling even on מתקדם.
 *
 * Storage-shaped metrics (contacts / tasks / projects) are genuinely uncapped:
 * a row costs us essentially nothing, and inventing a secret limit there would
 * make "ללא הגבלה" a lie for no benefit. §6 asks for ceilings specifically on
 * "services that generate variable infrastructure or token costs".
 *
 * These are ceilings, not advertised quotas — a user hitting one is an outlier
 * we want to talk to, which is why `fairUseCeiling` is separated from the
 * normal quota path and surfaces its own message.
 */
export const FAIR_USE_CEILING: Record<MonthlyMetric, number> = {
  documents_monthly: 2000,
  broadcasts_monthly: 500,
  ai_monthly: 5000,
};

/** Feature switches — capabilities a plan either has or does not (§7 table). */
export type PlanFeature = "projects" | "broadcasts" | "whatsapp";

export type PlanEntitlements = {
  quotas: Record<QuotaMetric, Quota>;
  features: Record<PlanFeature, boolean>;
};

/**
 * §7 usage-limit table, verbatim.
 *
 *   יכולת            בסיסי        צמיחה        מתקדם
 *   אנשי קשר         עד 1,000     עד 5,000     ללא הגבלה*
 *   משימות פעילות    עד 500       עד 2,500     ללא הגבלה*
 *   פרויקטים פעילים  לא כלול      עד 100       ללא הגבלה*
 *   מסמכים לחתימה    עד 10 בחודש  עד 50 בחודש  ללא הגבלה*
 *   תפוצות           2 בחודש      מכסה חודשית  ללא הגבלה*
 *   שימוש בעוזר AI   מכסה בסיסית  מכסה מורחבת  ללא הגבלה* / שימוש הוגן
 *   וואטסאפ          כלול         כלול         כלול
 *
 * Changed from the §7 original (2026-10-01, client request): WhatsApp and
 * broadcasts were "לא כלול" on בסיסי. The trial is בסיסי and onboarding offers
 * WhatsApp, so a new user connected it and then hit an upgrade wall.
 *
 * The figures the spec leaves open — both broadcast quotas and the two AI
 * quotas — are set here and are overridable per-team at runtime without a
 * migration (`billing_plan_limit_overrides`, read in `lib/entitlements/server.ts`),
 * which is what §8.5/§8.6 mean
 * by "configurable ... without changing the architecture".
 */
export const PLAN_ENTITLEMENTS: Record<PlanId, PlanEntitlements> = {
  basic: {
    quotas: {
      contacts: 1000,
      tasks: 500,
      projects: 0,
      documents_monthly: 10,
      // QA 29-09 §14 — 2 broadcasts per billing month, one shared allowance
      // across email and WhatsApp.
      broadcasts_monthly: 2,
      // מכסה בסיסית — assistant messages per billing month.
      ai_monthly: 200,
    },
    features: { projects: false, broadcasts: true, whatsapp: true },
  },
  growth: {
    quotas: {
      contacts: 5000,
      tasks: 2500,
      projects: 100,
      documents_monthly: 50,
      // מכסה חודשית — broadcasts per billing month. The spec leaves the
      // number open; 30 is ours, overridable per team.
      broadcasts_monthly: 30,
      // מכסה מורחבת.
      ai_monthly: 1000,
    },
    features: { projects: true, broadcasts: true, whatsapp: true },
  },
  advanced: {
    quotas: {
      contacts: null,
      tasks: null,
      projects: null,
      documents_monthly: null,
      broadcasts_monthly: null,
      ai_monthly: null,
    },
    features: { projects: true, broadcasts: true, whatsapp: true },
  },
};

/**
 * Entitlements for a persisted plan id.
 *
 * Unknown / legacy ids (`free`, or anything a future experiment writes) fall
 * back to `basic` rather than to nothing. That direction is deliberate: an
 * unrecognised id is a bug on our side, and the failure mode of "existing
 * paying customer silently loses their CRM" is far worse than "customer gets
 * the entry tier's allowance until we notice".
 */
export function planEntitlements(planId: string | null | undefined): PlanEntitlements {
  if (planId && (PLAN_IDS as string[]).includes(planId)) {
    return PLAN_ENTITLEMENTS[planId as PlanId];
  }
  return PLAN_ENTITLEMENTS.basic;
}

/** Whether a plan includes a feature at all (§8.3 projects, §8.5 broadcasts). */
export function planHasFeature(
  planId: string | null | undefined,
  feature: PlanFeature,
): boolean {
  return planEntitlements(planId).features[feature];
}

/** The advertised quota for a metric, before any per-team override. */
export function planQuota(
  planId: string | null | undefined,
  metric: QuotaMetric,
): Quota {
  return planEntitlements(planId).quotas[metric];
}

/** The internal ceiling that still applies to a "ללא הגבלה" metric, if any. */
export function fairUseCeiling(metric: QuotaMetric): number | null {
  return metric in FAIR_USE_CEILING
    ? FAIR_USE_CEILING[metric as MonthlyMetric]
    : null;
}
