/**
 * The Super Admin console's read layer (§8, §10, §13–§20, §31–§33).
 *
 * Everything here runs through the service-role client, so RLS does not apply
 * and every query is cross-tenant by design. Nothing in this module may be
 * reached without `requireSuperAdmin()` having run first — that is enforced at
 * the page/action boundary, not here.
 *
 * SHAPE OF THE QUERIES
 * Label's customer count is in the hundreds, not the millions. So rather than a
 * fan-out of per-workspace queries (N+1 over a slow connection) or a pile of
 * bespoke SQL views, the customer list is assembled from a handful of full-table
 * reads joined in memory: teams, owner profiles, subscriptions, per-workspace
 * aggregates, activity summaries. That is ~6 round trips for any number of
 * customers, and it keeps every derived rule (§21 status, §32 health) in
 * TypeScript where it can be unit-tested. If the customer base ever reaches a
 * scale where this hurts, `buildCustomerRows` is the single place to swap for a
 * materialised view.
 *
 * Server-only.
 */

import { cache } from "react";
import { adminDb } from "@/lib/superadmin/access";
import {
  bucketKey,
  bucketLabel,
  bucketsForRange,
  defaultGrouping,
  rangeBounds,
} from "@/lib/superadmin/date-range";
import { FEATURE_CATALOG, featureLabel } from "@/lib/analytics/events";
import type {
  AiUsageSummary,
  CustomerRow,
  CustomerStatus,
  DateRange,
  FeatureUsageRow,
  FunnelStage,
  GrowthPoint,
  JourneyStep,
  Grouping,
  HealthStatus,
  RevenueOverview,
  RiskReason,
  UsageOverview,
  WorkspaceStatus,
} from "@/lib/superadmin/types";

/* ========================================================================== */
/* Raw row shapes                                                             */
/* ========================================================================== */

type TeamRow = {
  id: string;
  name: string;
  owner_user_id: string;
  created_at: string;
  status: string | null;
};

type ProfileRow = {
  id: string;
  full_name: string | null;
  company_name: string | null;
  email: string | null;
  phone: string | null;
};

type SubRow = {
  team_id: string;
  purchased_by_user_id: string | null;
  plan_id: string | null;
  cadence: string | null;
  access_level: string | null;
  is_active: boolean | null;
  trial_active: boolean | null;
  will_renew: boolean | null;
  amount: number | null;
  currency: string | null;
  expires_at: string | null;
  trial_ends_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
};

type StatsRow = {
  team_id: string;
  users_count: number;
  contacts_count: number;
  tasks_count: number;
  pipeline_items_count: number;
  documents_count: number;
  whatsapp_messages: number;
  ai_requests: number;
};

type ActivityRow = {
  team_id: string;
  last_activity_at: string | null;
  activated_at: string | null;
};

/* ========================================================================== */
/* §21 — subscription status                                                  */
/* ========================================================================== */

/**
 * Map a subscription row onto the §21 filter vocabulary.
 *
 * The five states are not orthogonal in the data, so order matters:
 * `cancelled` is checked before `expired` because a customer who cancelled and
 * then ran out their paid period is a churn event, not an expiry — reporting
 * them as "expired" would hide them from the churn KPI.
 */
export function resolveStatus(
  sub: SubRow | undefined,
  /** Injectable clock — the expiry comparisons make this untestable otherwise. */
  now: number = Date.now(),
): CustomerStatus {
  if (!sub) return "free";
  const expired = sub.expires_at ? Date.parse(sub.expires_at) < now : false;
  if (sub.will_renew === false && sub.cancelled_at) return "cancelled";
  if (sub.trial_active && !expired) return "trial";
  if (sub.access_level === "active" && sub.is_active && !expired) return "paying";
  if (expired) return "expired";
  if (sub.access_level === "inactive") return "free";
  return "free";
}

/** True for a workspace that is paying today (drives MRR, ARPU, churn base). */
export function isPaying(
  sub: SubRow | undefined,
  now: number = Date.now(),
): boolean {
  return resolveStatus(sub, now) === "paying";
}

/**
 * §15 — a subscription's contribution to Monthly Recurring Revenue.
 *
 * Yearly plans are divided by 12 rather than counted at face value: MRR that
 * counted an annual payment as one month's revenue would spike on the day of
 * sale and collapse the next, which is the opposite of what a recurring-revenue
 * number is for.
 */
export function monthlyValue(sub: SubRow): number {
  const amount = sub.amount ?? 0;
  const cadence = (sub.cadence ?? "monthly").toLowerCase();
  if (cadence.includes("year") || cadence.includes("annual")) return amount / 12;
  return amount;
}

/* ========================================================================== */
/* §31/§32 — customer health                                                  */
/* ========================================================================== */

const DAY = 86_400_000;

/**
 * §32 — the hardcoded V1 health rules. Evaluated most-severe first so a trial
 * that is both inactive and about to expire reports the reason that needs
 * action today.
 */
export function resolveHealth(input: {
  status: CustomerStatus;
  lastActivityAt: string | null;
  activatedAt: string | null;
  trialEndsAt: string | null;
  registeredAt: string;
  now?: number;
}): { health: HealthStatus; reason: RiskReason } {
  const now = input.now ?? Date.now();
  const sinceActivity = input.lastActivityAt
    ? (now - Date.parse(input.lastActivityAt)) / DAY
    : Infinity;
  const daysRegistered = (now - Date.parse(input.registeredAt)) / DAY;

  // "Never Activated" — registered but never performed a real product action.
  // Given a 3-day grace so a workspace that signed up an hour ago isn't
  // immediately flagged as a problem.
  if (!input.activatedAt && daysRegistered > 3) {
    return { health: "at_risk", reason: "never_activated" };
  }

  // Trial At Risk — ends within 5 days AND no meaningful activity in 7.
  if (input.status === "trial" && input.trialEndsAt) {
    const daysToEnd = (Date.parse(input.trialEndsAt) - now) / DAY;
    if (daysToEnd <= 5 && sinceActivity > 7) {
      return { health: "at_risk", reason: "trial_at_risk" };
    }
  }

  // Inactive — no meaningful activity for 30 days, whatever the plan.
  if (sinceActivity > 30) return { health: "at_risk", reason: "inactive" };

  // Paying At Risk — a paying customer silent for 14 days.
  if (input.status === "paying" && sinceActivity > 14) {
    return { health: "at_risk", reason: "paying_at_risk" };
  }

  // Not at risk yet, but a week of silence is worth a look.
  if (sinceActivity > 7) return { health: "attention", reason: "" };

  return { health: "healthy", reason: "" };
}

/* ========================================================================== */
/* Test workspaces                                                            */
/* ========================================================================== */

/**
 * Workspaces kept out of every console number (migration
 * 20261020120000_test_workspaces.sql): marked as test by an admin, or owned by
 * an internal account. The rule lives in SQL so the aggregate functions and
 * this list cannot disagree.
 *
 * Empty - "nothing is a test workspace" - when the function is missing (the
 * migration not pushed yet) or errors, so the console keeps working and simply
 * counts everyone, as it did before.
 */
export const loadTestTeamIds = cache(async (): Promise<Set<string>> => {
  const { data, error } = await adminDb().rpc("super_admin_test_team_ids");
  if (error || !Array.isArray(data)) return new Set();
  // PostgREST returns a setof-scalar function as bare values; tolerate the
  // object-per-row shape too.
  return new Set(
    (data as unknown[]).map((v) =>
      typeof v === "string"
        ? v
        : String((v as Record<string, unknown>).super_admin_test_team_ids ?? ""),
    ),
  );
});

/** Admin decisions per workspace: true = test, false = real. Absent = auto. */
async function loadTestOverrides(): Promise<Map<string, boolean>> {
  const { data, error } = await adminDb()
    .from("teams")
    .select("id, test_override")
    .not("test_override", "is", null);
  if (error) return new Map(); // column not migrated yet
  return new Map(
    ((data ?? []) as { id: string; test_override: boolean }[]).map((r) => [
      r.id,
      r.test_override,
    ]),
  );
}

/** The rows every metric is computed from: test workspaces removed. */
export function realCustomers(rows: CustomerRow[]): CustomerRow[] {
  return rows.filter((r) => !r.isTest);
}

/* ========================================================================== */
/* Customer rows                                                              */
/* ========================================================================== */

export type CustomerFilters = {
  status?: CustomerStatus[];
  plans?: string[];
  /** §21 last-activity buckets. */
  activity?:
    | "today"
    | "last7"
    | "inactive7"
    | "inactive14"
    | "inactive30"
    | "";
  whatsapp?: "connected" | "not_connected" | "";
  ai?: "yes" | "no" | "";
  minUsers?: number;
  registeredFrom?: string;
  registeredTo?: string;
  health?: HealthStatus[];
  /** §35 — free-text across name / owner / email / phone / ids. */
  search?: string;
};

/**
 * The §20 customer table, unfiltered. Cached per request so the dashboard, the
 * health table and the customers page share one pass over the data.
 */
export async function loadCustomers(): Promise<CustomerRow[]> {
  const db = adminDb();

  const [teamsRes, statsRes, activityRes, testIds, testOverrides] =
    await Promise.all([
      db
        .from("teams")
        .select("id, name, owner_user_id, created_at, status")
        .order("created_at", { ascending: false }),
      db.rpc("super_admin_workspace_stats"),
      db
        .from("team_activity_summary")
        .select("team_id, last_activity_at, activated_at"),
      loadTestTeamIds(),
      loadTestOverrides(),
    ]);

  const teams = (teamsRes.data ?? []) as TeamRow[];
  if (teams.length === 0) return [];

  const ownerIds = [...new Set(teams.map((t) => t.owner_user_id))];
  const [profilesRes, subsRes, waRes] = await Promise.all([
    db
      .from("profiles")
      .select("id, full_name, company_name, email, phone")
      .in("id", ownerIds),
    db
      .from("billing_subscriptions")
      .select(
        "team_id, purchased_by_user_id, plan_id, cadence, access_level, is_active, trial_active, will_renew, amount, currency, expires_at, trial_ends_at, cancelled_at, created_at, updated_at",
      ),
    // WhatsApp is connected per USER (the integration row is personal), so a
    // workspace counts as connected when any of its members has a live
    // session. Members are resolved below from the membership table.
    db
      .from("user_integrations")
      .select("workspace_user_id, integration_id, state")
      .eq("state", "connected"),
  ]);

  const profiles = new Map(
    ((profilesRes.data ?? []) as ProfileRow[]).map((p) => [p.id, p]),
  );
  const subs = new Map(
    ((subsRes.data ?? []) as SubRow[]).map((s) => [s.team_id, s]),
  );
  const stats = new Map(
    ((statsRes.data ?? []) as StatsRow[]).map((s) => [s.team_id, s]),
  );
  const activity = new Map(
    ((activityRes.data ?? []) as ActivityRow[]).map((a) => [a.team_id, a]),
  );

  // Which users hold a connected WhatsApp integration → which teams they're on.
  // Matched by prefix rather than an exact id so an older provider row
  // ("whatsapp-green") still counts as connected alongside the current
  // WAHA one — §20 asks whether the customer has WhatsApp, not which backend.
  const waUsers = new Set(
    ((waRes.data ?? []) as { workspace_user_id: string; integration_id: string }[])
      .filter((r) => r.integration_id.startsWith("whatsapp"))
      .map((r) => r.workspace_user_id),
  );
  const waTeams = new Set<string>();
  if (waUsers.size > 0) {
    const { data: memberships } = await db
      .from("team_memberships")
      .select("team_id, user_id")
      .in("user_id", [...waUsers]);
    for (const m of (memberships ?? []) as { team_id: string }[]) {
      waTeams.add(m.team_id);
    }
  }

  return teams.map((team) => {
    const sub = subs.get(team.id);
    const owner = profiles.get(team.owner_user_id);
    const st = stats.get(team.id);
    const act = activity.get(team.id);
    const status = resolveStatus(sub);
    const { health, reason } = resolveHealth({
      status,
      lastActivityAt: act?.last_activity_at ?? null,
      activatedAt: act?.activated_at ?? null,
      trialEndsAt: sub?.trial_ends_at ?? null,
      registeredAt: team.created_at,
    });

    return {
      teamId: team.id,
      // The team name is kept in sync with system_settings.companyName by a
      // trigger, so it is the business name rather than an internal label.
      companyName: team.name || owner?.company_name || "—",
      ownerUserId: team.owner_user_id,
      ownerName: owner?.full_name ?? "",
      ownerEmail: owner?.email ?? "",
      ownerPhone: owner?.phone ?? "",
      userCount: st?.users_count ?? 0,
      plan: sub?.plan_id ?? "",
      status,
      workspaceStatus: (team.status === "disabled"
        ? "disabled"
        : "active") as WorkspaceStatus,
      registeredAt: team.created_at,
      trialEndsAt: sub?.trial_ends_at ?? null,
      // The subscription row is created at checkout, so its creation date is
      // when the customer started paying.
      subscriptionStartedAt: sub?.created_at ?? null,
      cancelledAt: sub?.cancelled_at ?? null,
      lastActivityAt: act?.last_activity_at ?? null,
      contactsCount: st?.contacts_count ?? 0,
      aiUsed: (st?.ai_requests ?? 0) > 0,
      whatsappConnected: waTeams.has(team.id),
      health,
      riskReason: reason,
      amount: sub?.amount ?? null,
      currency: sub?.currency ?? "ILS",
      isTest: testIds.has(team.id),
      testOverride: testOverrides.get(team.id) ?? null,
    };
  });
}

/** §21 / §35 — apply the customer-page filters in memory. */
export function filterCustomers(
  rows: CustomerRow[],
  f: CustomerFilters,
  now: number = Date.now(),
): CustomerRow[] {
  const term = f.search?.trim().toLowerCase() ?? "";

  return rows.filter((r) => {
    if (f.status?.length && !f.status.includes(r.status)) return false;
    if (f.plans?.length && !f.plans.includes(r.plan)) return false;
    if (f.health?.length && !f.health.includes(r.health)) return false;
    if (f.whatsapp === "connected" && !r.whatsappConnected) return false;
    if (f.whatsapp === "not_connected" && r.whatsappConnected) return false;
    if (f.ai === "yes" && !r.aiUsed) return false;
    if (f.ai === "no" && r.aiUsed) return false;
    if (f.minUsers && r.userCount < f.minUsers) return false;
    if (f.registeredFrom && r.registeredAt < f.registeredFrom) return false;
    if (f.registeredTo && r.registeredAt > `${f.registeredTo}T23:59:59.999Z`) {
      return false;
    }

    if (f.activity) {
      const days = r.lastActivityAt
        ? (now - Date.parse(r.lastActivityAt)) / DAY
        : Infinity;
      if (f.activity === "today" && days > 1) return false;
      if (f.activity === "last7" && days > 7) return false;
      if (f.activity === "inactive7" && days <= 7) return false;
      if (f.activity === "inactive14" && days <= 14) return false;
      if (f.activity === "inactive30" && days <= 30) return false;
    }

    if (term) {
      // §35 — company, owner, email, phone, workspace id, owner user id.
      const haystack = [
        r.companyName,
        r.ownerName,
        r.ownerEmail,
        r.ownerPhone,
        r.teamId,
        r.ownerUserId,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(term)) return false;
    }
    return true;
  });
}

/* ========================================================================== */
/* §10 — dashboard KPIs                                                        */
/* ========================================================================== */

export type DashboardMetrics = {
  totalWorkspaces: number;
  newWorkspaces: number;
  payingWorkspaces: number;
  trialWorkspaces: number;
  cancelledInPeriod: number;
  trialToPaidPct: number;
  mrr: number;
  churnPct: number;
  activeWorkspaces: number;
  currency: string;
};

export async function loadDashboardMetrics(
  range: DateRange,
  customers: CustomerRow[],
): Promise<DashboardMetrics> {
  const db = adminDb();
  const { fromIso, toIso } = rangeBounds(range);

  const [activityRes, subsRes] = await Promise.all([
    db.rpc("super_admin_activity_counts", { p_from: fromIso, p_to: toIso }),
    db
      .from("billing_subscriptions")
      .select(
        "team_id, plan_id, cadence, access_level, is_active, trial_active, will_renew, amount, currency, expires_at, trial_ends_at, cancelled_at, created_at, updated_at, purchased_by_user_id",
      ),
  ]);

  const testIds = await loadTestTeamIds();
  const subs = ((subsRes.data ?? []) as SubRow[]).filter(
    (s) => !testIds.has(s.team_id),
  );
  const activity = (
    (activityRes.data ?? []) as { active_workspaces: number }[]
  )[0];

  const paying = subs.filter((s) => isPaying(s));
  const mrr = paying.reduce((sum, s) => sum + monthlyValue(s), 0);

  const inPeriod = (iso: string | null | undefined) =>
    !!iso && iso >= fromIso && iso <= toIso;

  const cancelledInPeriod = subs.filter((s) =>
    inPeriod(s.cancelled_at),
  ).length;

  // §10 trial→paid conversion = converted / COMPLETED trials.
  // A "completed" trial is one whose end date has passed; it converted if the
  // subscription is now paying. Trials still running are excluded from both
  // sides, which is what keeps the percentage from being permanently deflated
  // by everyone currently mid-trial.
  const completedTrials = subs.filter(
    (s) => s.trial_ends_at && Date.parse(s.trial_ends_at) < Date.now(),
  );
  const convertedTrials = completedTrials.filter((s) => isPaying(s));
  const trialToPaidPct = completedTrials.length
    ? (convertedTrials.length / completedTrials.length) * 100
    : 0;

  // §10 churn = cancellations in the period ÷ the paying base it came out of.
  // The base is "paying now + those who cancelled during the period", which
  // reconstructs the population that was paying when the period opened.
  const churnBase = paying.length + cancelledInPeriod;
  const churnPct = churnBase ? (cancelledInPeriod / churnBase) * 100 : 0;

  return {
    totalWorkspaces: customers.length,
    newWorkspaces: customers.filter((c) => inPeriod(c.registeredAt)).length,
    payingWorkspaces: paying.length,
    trialWorkspaces: customers.filter((c) => c.status === "trial").length,
    cancelledInPeriod,
    trialToPaidPct,
    mrr,
    churnPct,
    activeWorkspaces: Number(activity?.active_workspaces ?? 0),
    currency: paying[0]?.currency ?? "ILS",
  };
}

/* ========================================================================== */
/* §14 — growth chart                                                         */
/* ========================================================================== */

export async function loadGrowthSeries(
  range: DateRange,
  grouping: Grouping = defaultGrouping(range),
): Promise<GrowthPoint[]> {
  const db = adminDb();
  const { fromIso, toIso } = rangeBounds(range);

  const [teamsRes, subsRes, testIds] = await Promise.all([
    db
      .from("teams")
      .select("id, created_at")
      .gte("created_at", fromIso)
      .lte("created_at", toIso),
    db
      .from("billing_subscriptions")
      .select("team_id, created_at, cancelled_at, access_level, is_active, trial_active"),
    loadTestTeamIds(),
  ]);

  const buckets = bucketsForRange(range, grouping);
  const empty = () => new Map(buckets.map((b) => [b, 0]));
  const newW = empty();
  const payingW = empty();
  const cancelledW = empty();

  for (const t of (teamsRes.data ?? []) as { id: string; created_at: string }[]) {
    if (testIds.has(t.id)) continue;
    const k = bucketKey(t.created_at, grouping);
    if (newW.has(k)) newW.set(k, (newW.get(k) ?? 0) + 1);
  }
  for (const s of (subsRes.data ?? []) as SubRow[]) {
    if (testIds.has(s.team_id)) continue;
    if (s.created_at >= fromIso && s.created_at <= toIso && !s.trial_active) {
      const k = bucketKey(s.created_at, grouping);
      if (payingW.has(k)) payingW.set(k, (payingW.get(k) ?? 0) + 1);
    }
    if (s.cancelled_at && s.cancelled_at >= fromIso && s.cancelled_at <= toIso) {
      const k = bucketKey(s.cancelled_at, grouping);
      if (cancelledW.has(k)) cancelledW.set(k, (cancelledW.get(k) ?? 0) + 1);
    }
  }

  return buckets.map((b) => ({
    date: b,
    label: bucketLabel(b, grouping),
    newWorkspaces: newW.get(b) ?? 0,
    payingWorkspaces: payingW.get(b) ?? 0,
    cancelledWorkspaces: cancelledW.get(b) ?? 0,
  }));
}

/* ========================================================================== */
/* §13 — acquisition funnel                                                   */
/* ========================================================================== */

export async function loadFunnel(range: DateRange): Promise<FunnelStage[]> {
  const db = adminDb();
  const { fromIso, toIso } = rangeBounds(range);

  const [countsRes, teamsRes, activityRes, testIds] = await Promise.all([
    db.rpc("super_admin_event_counts", { p_from: fromIso, p_to: toIso }),
    db
      .from("teams")
      .select("id")
      .gte("created_at", fromIso)
      .lte("created_at", toIso),
    db.rpc("super_admin_activity_counts", { p_from: fromIso, p_to: toIso }),
    loadTestTeamIds(),
  ]);

  const counts = new Map(
    (
      (countsRes.data ?? []) as {
        event_type: string;
        events: number;
        workspaces: number;
        users: number;
      }[]
    ).map((r) => [r.event_type, r]),
  );
  const ev = (type: string) => Number(counts.get(type)?.events ?? 0);
  // Account stages count WORKSPACES, not events: a reload, a retried webhook
  // or a second onboarding pass must not count one customer twice. (Raw
  // events are what produced "3 paid of 2 active — 150%".) The two
  // pre-account stages have no workspace yet, so they stay on events.
  const ws = (type: string) => Number(counts.get(type)?.workspaces ?? 0);

  // "Registered" prefers the teams table over the signup event: teams exist for
  // every account ever created, whereas the event only exists from the day this
  // feature shipped. Using it keeps the funnel's middle honest on historical
  // ranges even while the stages above it are still filling up.
  const registered = teamsRes.data
    ? (teamsRes.data as { id: string }[]).filter((t) => !testIds.has(t.id)).length
    : ev("user_signed_up");

  // `base` is the stage each percentage is measured against. Usually the one
  // above, except "paid": paying does not require a meaningful action first,
  // so measuring it against "activated" produced 150% / 200%. Every payer has
  // finished onboarding (the paywall comes after it), so that is its base.
  const raw: {
    key: string;
    label: string;
    count: number;
    base: string | null;
    hint: string;
  }[] = [
    {
      key: "visitors",
      label: "מבקרים באתר",
      count: ev("landing_page_viewed"),
      base: null,
      hint: "פתיחות של דף הבית uselabel.io. נספר פעם אחת לכל לשונית דפדפן, ולכן מבקר שחוזר ביום אחר נספר שוב.",
    },
    {
      key: "signup_started",
      label: "התחילו הרשמה",
      count: ev("signup_started"),
      base: "visitors",
      hint: "פתיחה של עמוד ההרשמה (/signup) — צפייה בעמוד, עוד לפני שמולא או נשלח דבר. נספר פעם אחת לכל לשונית דפדפן.",
    },
    {
      key: "registered",
      label: "נרשמו",
      count: registered,
      base: "signup_started",
      hint: "חשבונות שנוצרו בפועל: אימות קוד במייל או התחברות עם Google. נספר לפי תאריך יצירת החברה.",
    },
    {
      key: "onboarded",
      label: "סיימו Onboarding",
      count: ws("onboarding_completed"),
      base: "registered",
      hint: "חברות שסיימו את שלבי ההיכרות שאחרי ההרשמה (פרופיל, פעילות, ייבוא נתונים), עד עמוד בחירת המסלול.",
    },
    {
      key: "activated",
      label: "פעילות משמעותית ראשונה",
      count: Number(
        (activityRes.data as { active_workspaces: number }[] | null)?.[0]
          ?.active_workspaces ?? 0,
      ),
      base: "onboarded",
      hint: "חברות שביצעו פעולה אמיתית במערכת בתקופה: יצירה או עדכון של איש קשר, משימה, פרויקט או מסמך, שליחת הודעה או שימוש ב-AI. כניסה וצפייה בעמודים לא נחשבות.",
    },
    {
      key: "paid",
      label: "הפכו למשלמים",
      count: ws("subscription_started"),
      base: "onboarded",
      hint: "חברות שחויבו בפעם הראשונה: רכישה מיידית, או ניסיון שהסתיים והכרטיס חויב. התחלת ניסיון אינה נספרת. האחוז מחושב מתוך מי שסיימו Onboarding.",
    },
  ];

  const countOf = new Map(raw.map((s) => [s.key, s.count]));
  return raw.map(({ base, ...stage }) => {
    const prev = base === null ? null : (countOf.get(base) ?? 0);
    return {
      ...stage,
      conversionFromPrev:
        prev === null ? null : prev > 0 ? (stage.count / prev) * 100 : 0,
      // The two pre-account stages only exist from the day the beacon shipped.
      // Flagging them keeps a zero from being read as "nobody visited".
      unavailable:
        (stage.key === "visitors" || stage.key === "signup_started") &&
        stage.count === 0,
    };
  });
}

/* ========================================================================== */
/* Drop-off by page — the signup + onboarding journey                         */
/* ========================================================================== */

/** The journey in order (Dev Corrections 13, Task 4), following the
 *  client-approved flow: Landing → questionnaire (no account) → Sign Up →
 *  import → integrations → Paywall. Onboarding pages are numbered in display;
 *  Sign Up and Paywall are their own stages. Reorder this list when the
 *  onboarding order changes — the table follows it.
 *  `event` + `step` select the row from super_admin_journey_counts. */
const JOURNEY: {
  key: string;
  event: string;
  step?: string;
  /** Onboarding pages get "שלב Onboarding n"; other stages keep `stage`. */
  onboarding?: boolean;
  stage?: string;
  page: string;
  hint: string;
}[] = [
  {
    key: "landing",
    event: "landing_page_viewed",
    stage: "דף הנחיתה",
    page: "uselabel.io",
    hint: "מבקרים שפתחו את דף הבית. נספר כל מבקר פעם אחת (לפי מזהה דפדפן). מי שהמשיך לחץ על ״נסו בחינם״.",
  },
  {
    key: "profile",
    event: "onboarding_step_viewed",
    step: "profile",
    onboarding: true,
    page: "צור את הפרופיל שלך",
    hint: "/onboarding/profile — שם, טלפון ושם העסק.",
  },
  {
    key: "activity",
    event: "onboarding_step_viewed",
    step: "activity",
    onboarding: true,
    page: "קצת על הפעילות שלך",
    hint: "/onboarding/activity — תחום עיסוק, היקף לקוחות ומקורות לידים.",
  },
  {
    key: "signup_page",
    event: "signup_started",
    stage: "עמוד ההרשמה",
    page: "פתחו את /signup",
    hint: "מבקרים שפתחו את עמוד ההרשמה. נספר כל מבקר פעם אחת (לפי מזהה דפדפן).",
  },
  {
    key: "code_sent",
    event: "user_signed_up",
    stage: "Sign Up",
    page: "שלחו את טופס ההרשמה",
    hint: "מילאו מייל וסיסמה ונשלח אליהם קוד אימות, או נרשמו עם Google.",
  },
  {
    key: "code_verified",
    event: "email_verified",
    stage: "Sign Up",
    page: "אימתו את הקוד",
    hint: "הזינו את קוד האימות מהמייל (הרשמה עם Google מאומתת מיד). נשירה כאן = המייל לא הגיע, הגיע לספאם, או שלא חזרו להזין אותו.",
  },
  {
    key: "migration",
    event: "onboarding_step_viewed",
    step: "migration",
    onboarding: true,
    page: "מעבר קל למערכת (ייבוא Excel)",
    hint: "/onboarding/migration — ייבוא נתונים מקובץ Excel, או דילוג.",
  },
  {
    key: "processing",
    event: "onboarding_step_viewed",
    step: "processing",
    onboarding: true,
    page: "עיבוד הנתונים",
    hint: "/onboarding/processing — מסך ההמתנה בזמן שהייבוא רץ.",
  },
  {
    key: "integrations",
    event: "onboarding_step_viewed",
    step: "integrations",
    onboarding: true,
    page: "חברו את הכלים (Google / WhatsApp / Facebook)",
    hint: "/onboarding/integrations — חיבור Google, WhatsApp ו-Facebook.",
  },
  {
    key: "plan",
    event: "onboarding_step_viewed",
    step: "plan",
    stage: "Paywall",
    page: "בחירת מסלול",
    hint: "/onboarding/plan — עמוד המסלולים והתשלום. מי שהמשיך מכאן התחיל ניסיון.",
  },
  {
    key: "trial",
    event: "trial_started",
    stage: "ניסיון",
    page: "הזינו כרטיס והתחילו ניסיון",
    hint: "הזינו כרטיס אשראי והתחילו תקופת ניסיון.",
  },
  {
    key: "paid",
    event: "subscription_started",
    stage: "משלמים",
    page: "חויבו לראשונה",
    hint: "התשלום הראשון עבר: רכישה מיידית או ניסיון שהסתיים וחויב. בתקופה קצרה זה יהיה נמוך: ניסיון מסתיים רק אחרי שבועות.",
  },
];

/**
 * The journey table. For each step: distinct people who reached it, how many
 * of them reached the next step, and the drop-off at this step.
 *
 * Not a cohort: someone who opened /signup last week and verified today
 * counts in today's range only at "verified". On ranges of a week or more
 * that evens out; "continued" is clamped to "reached" so a short range can't
 * show a negative drop.
 *
 * Empty until migration 20261021130000 is pushed; the code-verified and
 * onboarding-page steps only have data from 21.10.2026.
 */
export async function loadJourney(range: DateRange): Promise<JourneyStep[]> {
  const { fromIso, toIso } = rangeBounds(range);
  return loadJourneyBetween(fromIso, toIso);
}

/** The journey between two exact instants — the daily Make report uses this
 *  with an Israel calendar day (lib/dates/israel-day), which isn't a UTC day. */
export async function loadJourneyBetween(
  fromIso: string,
  toIso: string,
): Promise<JourneyStep[]> {
  const { data } = await adminDb().rpc("super_admin_journey_counts", {
    p_from: fromIso,
    p_to: toIso,
  });
  const people = new Map(
    ((data ?? []) as { event_type: string; step: string; people: number }[]).map(
      (r) => [`${r.event_type}:${r.step}`, Number(r.people)],
    ),
  );
  const reachedAt = (i: number) =>
    people.get(`${JOURNEY[i].event}:${JOURNEY[i].step ?? ""}`) ?? 0;

  let onboardingNo = 0;
  return JOURNEY.map((s, i) => {
    const reached = reachedAt(i);
    const last = i === JOURNEY.length - 1;
    const continued = last ? null : Math.min(reached, reachedAt(i + 1));
    const dropped = continued === null ? null : reached - continued;
    return {
      key: s.key,
      event: s.event,
      step: s.step ?? null,
      label: s.onboarding
        ? `שלב Onboarding ${++onboardingNo}`
        : (s.stage ?? ""),
      page: s.page,
      hint: s.hint,
      reached,
      continued,
      dropped,
      dropPct:
        dropped === null || reached === 0 ? null : (dropped / reached) * 100,
    };
  });
}

/* ========================================================================== */
/* §15 — revenue overview                                                     */
/* ========================================================================== */

export async function loadRevenue(
  range: DateRange,
  customers: CustomerRow[],
): Promise<RevenueOverview> {
  const db = adminDb();
  const { fromIso, toIso } = rangeBounds(range);

  const { data } = await db
    .from("billing_subscriptions")
    .select(
      "team_id, plan_id, cadence, access_level, is_active, trial_active, will_renew, amount, currency, expires_at, trial_ends_at, cancelled_at, created_at, updated_at, purchased_by_user_id",
    );
  const testIds = await loadTestTeamIds();
  const subs = ((data ?? []) as SubRow[]).filter((s) => !testIds.has(s.team_id));
  const nameByTeam = new Map(customers.map((c) => [c.teamId, c.companyName]));

  const paying = subs.filter((s) => isPaying(s));
  const mrr = paying.reduce((sum, s) => sum + monthlyValue(s), 0);

  const startedInPeriod = paying.filter(
    (s) => s.created_at >= fromIso && s.created_at <= toIso,
  );
  const cancelledInPeriod = subs.filter(
    (s) => s.cancelled_at && s.cancelled_at >= fromIso && s.cancelled_at <= toIso,
  );

  const recentCancellations = [...cancelledInPeriod]
    .sort((a, b) => (b.cancelled_at ?? "").localeCompare(a.cancelled_at ?? ""))
    .slice(0, 20)
    .map((s) => ({
      teamId: s.team_id,
      customer: nameByTeam.get(s.team_id) ?? "—",
      plan: s.plan_id ?? "",
      amount: s.amount ?? 0,
      cancelledAt: s.cancelled_at,
      subscriptionStart: s.created_at,
    }));

  return {
    mrr,
    newMrr: startedInPeriod.reduce((sum, s) => sum + monthlyValue(s), 0),
    churnedMrr: cancelledInPeriod.reduce((sum, s) => sum + monthlyValue(s), 0),
    arpu: paying.length ? mrr / paying.length : 0,
    newPayingWorkspaces: startedInPeriod.length,
    cancelledSubscriptions: cancelledInPeriod.length,
    currency: paying[0]?.currency ?? "ILS",
    recentCancellations,
  };
}

/* ========================================================================== */
/* §16 — users / workspace usage                                              */
/* ========================================================================== */

export async function loadUsage(
  range: DateRange,
  customers: CustomerRow[],
): Promise<UsageOverview> {
  const db = adminDb();
  const { fromIso, toIso } = rangeBounds(range);
  const now = Date.now();
  const since = (days: number) =>
    new Date(now - days * DAY).toISOString();
  const nowIso = new Date(now).toISOString();

  const [totalUsersRes, periodRes, dauRes, wauRes, mauRes, firstEventRes] =
    await Promise.all([
      db.from("team_memberships").select("team_id"),
      db.rpc("super_admin_activity_counts", { p_from: fromIso, p_to: toIso }),
      db.rpc("super_admin_activity_counts", { p_from: since(1), p_to: nowIso }),
      db.rpc("super_admin_activity_counts", { p_from: since(7), p_to: nowIso }),
      db.rpc("super_admin_activity_counts", { p_from: since(30), p_to: nowIso }),
      // The horizon of everything above. Activity tracking began when this
      // feature shipped, so any range starting earlier is partly unmeasurable
      // — read from the data rather than hardcoded, so it stays true across
      // environments and stops mattering on its own once history is deep.
      db
        .from("analytics_events")
        .select("created_at")
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle<{ created_at: string }>(),
    ]);

  const one = (res: { data: unknown }) =>
    (res.data as { active_workspaces: number; active_users: number }[] | null)?.[0];
  const period = one(periodRes);

  // Counts memberships, not distinct auth users: someone on two workspaces is
  // two Label users from a seat/usage point of view, which is what §16's
  // "Average Users Per Workspace" needs to stay meaningful.
  // Members of test workspaces are not users either.
  const testIds = await loadTestTeamIds();
  const totalUsers = ((totalUsersRes.data ?? []) as { team_id: string }[]).filter(
    (m) => !testIds.has(m.team_id),
  ).length;

  return {
    totalUsers,
    activeUsers: Number(period?.active_users ?? 0),
    avgUsersPerWorkspace: customers.length ? totalUsers / customers.length : 0,
    dau: Number(one(dauRes)?.active_users ?? 0),
    wau: Number(one(wauRes)?.active_users ?? 0),
    mau: Number(one(mauRes)?.active_users ?? 0),
    activeWorkspaces: Number(period?.active_workspaces ?? 0),
    trackingSince: firstEventRes.data?.created_at ?? null,
  };
}

/* ========================================================================== */
/* §18/§19 — product analytics                                                */
/* ========================================================================== */

export async function loadFeatureUsage(
  range: DateRange,
  activeWorkspaces: number,
): Promise<FeatureUsageRow[]> {
  const db = adminDb();
  const { fromIso, toIso } = rangeBounds(range);
  const { data } = await db.rpc("super_admin_feature_usage", {
    p_from: fromIso,
    p_to: toIso,
  });

  const byFeature = new Map(
    (
      (data ?? []) as {
        feature: string;
        workspaces: number;
        users: number;
        usage_count: number;
      }[]
    ).map((r) => [r.feature, r]),
  );

  // Driven by the catalog rather than by what the events happen to contain, so
  // a feature nobody used still appears with a zero — "which features are NOT
  // being used" is as much the point of §18 as which are.
  return FEATURE_CATALOG.map((f) => {
    const row = byFeature.get(f.key);
    const workspaces = Number(row?.workspaces ?? 0);
    return {
      feature: f.key,
      label: f.label,
      workspaces,
      users: Number(row?.users ?? 0),
      usageCount: Number(row?.usage_count ?? 0),
      pctOfActiveWorkspaces: activeWorkspaces
        ? (workspaces / activeWorkspaces) * 100
        : 0,
    };
  }).sort((a, b) => b.usageCount - a.usageCount);
}

export async function loadAiUsage(range: DateRange): Promise<AiUsageSummary> {
  const db = adminDb();
  const { fromIso, toIso } = rangeBounds(range);

  const [countsRes, actionsRes] = await Promise.all([
    db.rpc("super_admin_event_counts", { p_from: fromIso, p_to: toIso }),
    db.rpc("super_admin_ai_actions", { p_from: fromIso, p_to: toIso }),
  ]);

  const ai = (
    (countsRes.data ?? []) as {
      event_type: string;
      events: number;
      workspaces: number;
      users: number;
    }[]
  ).find((r) => r.event_type === "ai_used");

  const users = Number(ai?.users ?? 0);
  const requests = Number(ai?.events ?? 0);

  return {
    workspaces: Number(ai?.workspaces ?? 0),
    users,
    requests,
    avgRequestsPerUser: users ? requests / users : 0,
    topActions: ((actionsRes.data ?? []) as { action: string; uses: number }[]).map(
      (r) => ({ action: r.action, count: Number(r.uses) }),
    ),
  };
}

/** Re-exported so pages can label a feature key without importing the
 *  analytics module directly. */
export { featureLabel };
