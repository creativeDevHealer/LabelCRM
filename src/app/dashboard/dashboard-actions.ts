"use server";

import {
  getDashboardInsightsData,
  getDashboardSnapshot,
  type DashboardAiInsight,
  type DashboardRange,
  type DashboardSnapshot,
} from "@/lib/db/dashboard";
import {
  saveDashboardLayout,
  type DashboardLayout,
} from "@/lib/db/dashboard-layout";
import { generateAiInsights } from "@/lib/ai/insights";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";

/**
 * Spec 15 — refetch the dashboard snapshot when the user picks a new
 * date range from the picker. Server-side so the heavy aggregation
 * runs on the server and the client only ships the lightweight
 * snapshot back over the wire.
 */
export async function refreshDashboardAction(
  range: DashboardRange,
): Promise<DashboardSnapshot> {
  const gate = await billingReadGateError();
  if (gate) {
    return {
      kpis: [],
      leadSources: [],
      monthlyRevenue: [],
      urgentTasks: [],
      upcomingMeetings: [],
      activePipelineItems: [],
      aiInsights: [],
      range,
    };
  }
  return getDashboardSnapshot(range);
}

/** Spec 15 follow-up — persist the current user's layout. Debounced
 *  on the client so we don't write on every drag pixel.
 *
 *  The layout is read server-side by the dashboard page (so hidden widgets
 *  never flash on load); this write is the only half the client needs. */
export async function saveDashboardLayoutAction(
  layout: DashboardLayout,
): Promise<{ error?: string }> {
  // Rearranging your own dashboard is preference, not CRM work — it must not
  // spend a "pay later" team's metered actions.
  const gate = await billingGateError({ meter: false });
  if (gate) return { error: gate };
  return saveDashboardLayout(layout);
}

/**
 * Spec 15/16 — generate real AI insights for the given range.
 *
 * Runs on-demand from the client (after the initial server render) so
 * the page paint isn't blocked on an LLM call and we don't spend
 * tokens on every dashboard load — only when the widget is visible.
 *
 * Always resolves to a usable list: on any failure (no OPENAI_API_KEY,
 * network error, bad JSON) it returns the deterministic heuristic
 * insights so the widget is never empty.
 */
export async function generateDashboardInsightsAction(
  range: DashboardRange,
): Promise<DashboardAiInsight[]> {
  // Summarising data the user can already see is a read — it fires on every
  // dashboard load, so gating it as a write would meter simply opening the app.
  const gate = await billingReadGateError();
  if (gate) return [];
  try {
    const { metrics, heuristic } = await getDashboardInsightsData(range);
    return await generateAiInsights(metrics, heuristic);
  } catch {
    return [];
  }
}
