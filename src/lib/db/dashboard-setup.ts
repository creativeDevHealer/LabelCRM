/**
 * Spec 8 §5 — the dashboard's non-range data: which setup prompts to show,
 * and the team roster for the team-members widget.
 *
 * Read once on page load (in parallel with the snapshot) rather than on
 * every date-range change — none of it depends on the range.
 *
 * Server-only.
 */

import { createClient } from "@/lib/supabase/server";
import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { getCurrentTeamId } from "@/lib/db/teams";
import { listTeamMembers } from "@/lib/db/team";
import { getGoogleCalendarConfig } from "@/lib/google-calendar/client";
import { getFacebookConfig } from "@/lib/facebook/client";

export type DashboardTeamMember = {
  id: string;
  fullName: string;
  email: string;
  avatarUrl: string;
  roleName: string;
  active: boolean;
};

export type DashboardSetup = {
  /** §5.1 — the CURRENT USER's Google Calendar. Calendar connections are
   *  personal (user_integrations, own-row RLS), so this is per user. */
  calendarConnected: boolean;
  /** §5.2 — per TEAM: the team has any lead webhook, or any member of it
   *  has Facebook lead forms connected. */
  leadSourceConnected: boolean;
  /** §5.3 — the roster /dashboard/users shows, active members first. */
  teamMembers: DashboardTeamMember[];
  /** Full roster size, so the widget can say "+N" past the shown rows. */
  teamMemberTotal: number;
};

/** How many roster rows the widget renders — the rest is "+N". */
const MEMBERS_SHOWN = 6;

export const EMPTY_DASHBOARD_SETUP: DashboardSetup = {
  calendarConnected: false,
  leadSourceConnected: false,
  teamMembers: [],
  teamMemberTotal: 0,
};

export async function getDashboardSetup(): Promise<DashboardSetup> {
  if (!(await crmReadAllowed())) return EMPTY_DASHBOARD_SETUP;
  const teamId = await getCurrentTeamId();

  // A failed check shows the setup prompt, which is harmless; it must never
  // take the dashboard down with it.
  const [calendarConnected, leadSourceConnected, roster] = await Promise.all([
    getGoogleCalendarConfig()
      .then((cfg) => cfg !== null)
      .catch(() => false),
    teamId ? teamHasLeadSource(teamId).catch(() => false) : false,
    listTeamMembers().catch(() => []),
  ]);

  const sorted = [...roster].sort(
    (a, b) => Number(b.status === "active") - Number(a.status === "active"),
  );
  return {
    calendarConnected,
    leadSourceConnected,
    teamMembers: sorted.slice(0, MEMBERS_SHOWN).map((m) => ({
      id: m.id,
      fullName: m.fullName,
      email: m.email,
      avatarUrl: m.avatarUrl,
      roleName: m.roleName,
      active: m.status === "active",
    })),
    teamMemberTotal: roster.length,
  };
}

/**
 * QA 29-09 §9 — whether the current team has ANY lead source, for the
 * Contacts screen's "חיבור מקור לידים" emphasis. Unknown (no team, or the
 * check failed) answers true: a missed nudge beats a wrong one.
 */
export async function currentTeamHasLeadSource(): Promise<boolean> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return true;
  return teamHasLeadSource(teamId).catch(() => true);
}

/** Webhooks are team rows (readable through team RLS); Facebook is checked
 *  across the team's members. Either one is enough. */
async function teamHasLeadSource(teamId: string): Promise<boolean> {
  const supabase = await createClient();
  const [{ count: webhooks }, facebook] = await Promise.all([
    supabase
      .from("lead_webhooks")
      .select("id", { count: "exact", head: true })
      .eq("team_id", teamId),
    anyMemberHasFacebook(teamId),
  ]);
  return (webhooks ?? 0) > 0 || facebook;
}

/**
 * Whether ANY member of `teamId` has Facebook lead forms connected.
 *
 * `user_integrations` is own-rows-only under RLS, so the caller's client can
 * only ever see their own connection. The service-role client answers the
 * team question instead, under three constraints that keep it safe:
 *   - `teamId` is the caller's current team as resolved by getCurrentTeam(),
 *     which reads it through RLS — a forged switcher cookie resolves to
 *     nothing, never to someone else's team;
 *   - the lookup is limited to that team's owner + membership user ids;
 *   - only a count leaves this function — no tokens, no config, no ids.
 * Without a service key it degrades to the caller's own connection.
 */
async function anyMemberHasFacebook(teamId: string): Promise<boolean> {
  const admin = tryCreateAdminClient();
  if (!admin) return (await getFacebookConfig()) !== null;

  const [teamRes, membersRes] = await Promise.all([
    admin
      .from("teams")
      .select("owner_user_id")
      .eq("id", teamId)
      .maybeSingle<{ owner_user_id: string }>(),
    admin.from("team_memberships").select("user_id").eq("team_id", teamId),
  ]);
  const ids = new Set<string>();
  if (teamRes.data?.owner_user_id) ids.add(teamRes.data.owner_user_id);
  for (const m of (membersRes.data ?? []) as { user_id: string }[]) {
    if (m.user_id) ids.add(m.user_id);
  }
  if (ids.size === 0) return false;

  const { count, error } = await admin
    .from("user_integrations")
    .select("workspace_user_id", { count: "exact", head: true })
    .eq("integration_id", "facebook-lead-forms")
    .eq("state", "connected")
    .in("workspace_user_id", [...ids]);
  if (error) return (await getFacebookConfig()) !== null;
  return (count ?? 0) > 0;
}
