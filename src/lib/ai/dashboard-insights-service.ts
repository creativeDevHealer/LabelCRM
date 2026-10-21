/**
 * Dashboard "תובנות Label AI" — Personal vs Team (Ron, 2026-10-22).
 *
 *   personal  computed from the viewer's OWN slice of the team's data (deals
 *             assigned to them, their tasks, their meetings, contacts they
 *             created — lib/dashboard/personal-slice). Every user. Stored per
 *             user, so it follows them across devices.
 *   team      the whole account's data — exactly what the widget showed
 *             before this change. Owner always; anyone else only with the role
 *             capability `view_team_ai_insights`. Stored once per team and
 *             shared by everyone allowed to see it.
 *
 * Team mode is refused here, before any read or model call, when the caller
 * lacks the permission; RLS on `ai_insights` independently hides the stored
 * team rows.
 *
 * Trust: the stored TEAM row is shown to other people, so it is only ever
 * generated from metrics the server computed itself. The client still posts
 * its snapshot metrics (Spec 8 §21) — they are used only to recognise that the
 * stored row is current and skip the server reads; they never reach the
 * prompt in team mode. Personal mode always computes server-side (the client
 * snapshot is team-wide).
 *
 * Server-only.
 */

import {
  getDashboardInsightsData,
  getPersonalDashboardInsightsData,
  type DashboardAiInsight,
  type DashboardRange,
  type DashboardSnapshot,
} from "@/lib/db/dashboard";
import { generateAiInsights, sanitizeInsightMetrics } from "@/lib/ai/insights";
import { billingReadGateError } from "@/lib/billing/access";
import {
  canViewTeamAiInsightsIn,
  insightViewer,
  resolvePersonalSlice,
  supabaseInsightStore,
} from "@/lib/db/ai-insights";
import {
  hashInsightInput,
  resolveStoredInsight,
  type InsightRowKey,
  type InsightScope,
  type InsightStore,
} from "@/lib/ai/insight-store";

export type DashboardInsightScope = InsightScope;

export type DashboardInsightsResult = {
  scope: DashboardInsightScope;
  insights: DashboardAiInsight[];
  /** Served from the store — no model call was made. */
  cached: boolean;
  /** 'forbidden' — team mode without the permission (nothing was read).
   *  'unavailable' — signed out / gated / bad input. */
  error?: "forbidden" | "unavailable";
};

export type DashboardInsightsRequest = {
  range: DashboardRange;
  scope: DashboardInsightScope;
  /** The snapshot's `insightMetrics` (team mode fast path only). */
  metrics?: unknown;
  /** The widget's refresh button — regenerate even if inputs are unchanged. */
  refresh?: boolean;
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function validRange(r: unknown): DashboardRange | null {
  const o = r as Partial<DashboardRange> | null;
  if (!o || typeof o.start !== "string" || typeof o.end !== "string") return null;
  if (!ISO_DATE_RE.test(o.start) || !ISO_DATE_RE.test(o.end)) return null;
  return { start: o.start, end: o.end };
}

/** Stored content is trusted only if it still looks like an insight list. */
function isInsightList(v: unknown): v is DashboardAiInsight[] {
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    v.every(
      (i) =>
        i &&
        typeof i === "object" &&
        typeof (i as DashboardAiInsight).title === "string" &&
        typeof (i as DashboardAiInsight).id === "string",
    )
  );
}

export function dashboardSubjectKey(range: DashboardRange): string {
  return `dashboard:${range.start}:${range.end}`;
}

export async function getDashboardInsights(
  req: DashboardInsightsRequest,
  store: InsightStore = supabaseInsightStore,
): Promise<DashboardInsightsResult> {
  const scope: DashboardInsightScope =
    req?.scope === "team" ? "team" : "personal";
  const none = (error: DashboardInsightsResult["error"]) => ({
    scope,
    insights: [],
    cached: false,
    error,
  });
  const range = validRange(req?.range);
  if (!range) return none("unavailable");

  // Summarising data the user can already see is a read — it fires on every
  // dashboard load, so gating it as a write would meter opening the app.
  if (await billingReadGateError()) return none("unavailable");

  const viewer = await insightViewer();
  if (!viewer) return none("unavailable");

  if (scope === "team" && !(await canViewTeamAiInsightsIn(viewer.team.id))) {
    return none("forbidden");
  }

  const key: InsightRowKey = {
    teamId: viewer.team.id,
    scope,
    userId: viewer.userId,
    kind: "dashboard",
    subjectKey: dashboardSubjectKey(range),
  };
  const salt = `dashboard:${scope}`;

  try {
    if (scope === "team" && !req.refresh && req.metrics != null) {
      const provided = sanitizeInsightMetrics(req.metrics);
      if (
        provided &&
        provided.range.start === range.start &&
        provided.range.end === range.end
      ) {
        const stored = await store
          .read<DashboardAiInsight[]>(key)
          .catch(() => null);
        if (
          stored &&
          isInsightList(stored.content) &&
          stored.inputHash === hashInsightInput(salt, provided)
        ) {
          return { scope, insights: stored.content, cached: true };
        }
      }
    }

    const { metrics, heuristic } =
      scope === "team"
        ? await getDashboardInsightsData(range)
        : await getPersonalDashboardInsightsData(
            range,
            await resolvePersonalSlice(viewer),
          );

    const res = await resolveStoredInsight<DashboardAiInsight[]>({
      store: guardContent(store),
      key,
      inputHash: hashInsightInput(salt, metrics),
      force: !!req.refresh,
      generate: async () => {
        const insights = await generateAiInsights(metrics, heuristic);
        // Persist only real model output — never the heuristic fallback.
        const isAi =
          insights.length > 0 && insights.every((i) => i.source === "ai");
        return { content: insights, store: isAi };
      },
    });
    return { scope, insights: res.content, cached: res.cached };
  } catch {
    return none("unavailable");
  }
}

/** Drop stored rows whose content no longer parses as an insight list. */
function guardContent(store: InsightStore): InsightStore {
  return {
    read: async <T>(key: InsightRowKey) => {
      const row = await store.read<T>(key);
      return row && isInsightList(row.content) ? row : null;
    },
    write: (key, hash, content) => store.write(key, hash, content),
  };
}

/**
 * The dashboard snapshot carries team-wide heuristic insights and the team
 * metrics the Team mode posts back. A viewer without the Team permission gets
 * neither — their widget runs in Personal mode only.
 */
export function scopeSnapshotInsights(
  snapshot: DashboardSnapshot,
  canViewTeam: boolean,
): DashboardSnapshot {
  if (canViewTeam) return snapshot;
  return { ...snapshot, aiInsights: [], insightMetrics: null };
}
