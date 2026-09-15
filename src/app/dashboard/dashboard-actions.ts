"use server";

import {
  emptyDashboardSnapshot,
  getDashboardCalendarEvent,
  getDashboardInsightsData,
  getDashboardSnapshot,
  getDashboardTask,
  type DashboardAiInsight,
  type DashboardRange,
  type DashboardSnapshot,
} from "@/lib/db/dashboard";
import {
  saveDashboardLayout,
  type DashboardLayout,
} from "@/lib/db/dashboard-layout";
import { getContact } from "@/lib/db/contacts";
import { listTeamRoles } from "@/lib/db/team";
import { generateAiInsights, sanitizeInsightMetrics } from "@/lib/ai/insights";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";
import type { Task } from "@/lib/db/task-types";
import type { CalendarEvent } from "@/lib/db/calendar-types";
import type { Contact } from "@/lib/db/contact-types";
import type { TeamRole } from "@/lib/db/team-types";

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
  if (gate) return emptyDashboardSnapshot(range);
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
 * Spec 8 §21 — `metrics` is the snapshot's own `insightMetrics`, posted
 * back so this is one LLM call instead of the same four full reads the
 * page just did plus an LLM call. It's rebuilt by `sanitizeInsightMetrics`
 * before use; without it (or if it doesn't validate) the metrics are
 * computed from scratch as before.
 *
 * Resolves to [] on any failure (no OPENAI_API_KEY, network error, bad
 * JSON) — the widget keeps the heuristic insights it already shows.
 */
export async function generateDashboardInsightsAction(
  range: DashboardRange,
  metrics?: unknown,
): Promise<DashboardAiInsight[]> {
  // Summarising data the user can already see is a read — it fires on every
  // dashboard load, so gating it as a write would meter simply opening the app.
  const gate = await billingReadGateError();
  if (gate) return [];
  try {
    const provided = metrics == null ? null : sanitizeInsightMetrics(metrics);
    if (provided) return await generateAiInsights(provided, []);
    const { metrics: fresh, heuristic } = await getDashboardInsightsData(range);
    return await generateAiInsights(fresh, heuristic);
  } catch {
    return [];
  }
}

/** Ids are uuids; anything else is rejected before it reaches a query. */
function validId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= 64;
}

/**
 * Spec 8 §21 — one task (+ the contact it's linked to) for the in-place
 * drawer, instead of every task and every contact in the team.
 */
export async function getDashboardTaskAction(
  id: string,
): Promise<{ task: Task; linkedContact: Contact | null } | null> {
  const gate = await billingReadGateError();
  if (gate || !validId(id)) return null;
  const task = await getDashboardTask(id);
  if (!task) return null;
  const linkedContact = task.linkedContactId
    ? await getContact(task.linkedContactId)
    : null;
  return { task, linkedContact };
}

/** Spec 8 §21 — one calendar event for the meeting drawer. */
export async function getDashboardEventAction(
  id: string,
): Promise<CalendarEvent | null> {
  const gate = await billingReadGateError();
  if (gate || !validId(id)) return null;
  return getDashboardCalendarEvent(id);
}

/**
 * Spec 8 §5.3 — the role list for the add-team-member dialog, fetched when
 * the dialog opens rather than on every dashboard load. The save itself goes
 * through the users page's own `createMemberAction` (invitation + seat sync).
 */
export async function listDashboardTeamRolesAction(): Promise<TeamRole[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  try {
    return await listTeamRoles();
  } catch {
    return [];
  }
}
