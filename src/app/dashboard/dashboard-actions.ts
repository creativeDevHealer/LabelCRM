"use server";

import {
  emptyDashboardSnapshot,
  getDashboardCalendarEvent,
  getDashboardSnapshot,
  getDashboardTask,
  type DashboardRange,
  type DashboardSnapshot,
} from "@/lib/db/dashboard";
import {
  saveDashboardLayout,
  type DashboardLayout,
} from "@/lib/db/dashboard-layout";
import { getContact } from "@/lib/db/contacts";
import { listTeamRoles } from "@/lib/db/team";
import {
  getDashboardInsights,
  scopeSnapshotInsights,
  type DashboardInsightsRequest,
  type DashboardInsightsResult,
} from "@/lib/ai/dashboard-insights-service";
import { canViewTeamAiInsightsHere } from "@/lib/db/ai-insights";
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
  const [snapshot, canViewTeam] = await Promise.all([
    getDashboardSnapshot(range),
    canViewTeamAiInsightsHere(),
  ]);
  // Team-wide insight content only for holders of the Team AI permission.
  return scopeSnapshotInsights(snapshot, canViewTeam);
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
 * Spec 15/16 + Personal/Team insights (Ron, 2026-10-22) — the AI insights
 * widget.
 *
 * Runs on-demand from the client (after the initial server render) so the
 * page paint isn't blocked on an LLM call. `scope`:
 *   - 'personal' (default) — the caller's own slice of the data; every user.
 *   - 'team' — the whole account; REFUSED (`error: 'forbidden'`, nothing read,
 *     no model call) unless the caller is the owner or their role holds
 *     "צפייה בתובנות AI של הצוות".
 *
 * Answers are stored server-side (`ai_insights`) and reused while the
 * underlying metrics are unchanged; `refresh` regenerates. On any failure the
 * widget gets the heuristic set (never stored) or [] — see
 * lib/ai/dashboard-insights-service.
 */
export async function getDashboardInsightsAction(
  req: DashboardInsightsRequest,
): Promise<DashboardInsightsResult> {
  return getDashboardInsights(req);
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
