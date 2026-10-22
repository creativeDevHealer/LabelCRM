/**
 * Admins manage roles (Ron, 2026-10-23) — server-side authorisation for the
 * roles dialog ("ניהול תפקידים").
 *
 * Who: the owner, or a member whose role holds the admin capability
 * (`architecture_changes`), or a Super Admin in "Login as Admin" mode. The
 * database helper `can_manage_team_roles` is the source of truth (the
 * team_roles RLS calls it); before migration 20261024130000 exists the same
 * rule is evaluated from the resolved role permissions.
 *
 * Server-only.
 */

import { createClient } from "@/lib/supabase/server";
import { getCurrentTeam, getMyTeamPermissions, type Team } from "@/lib/db/teams";
import { canManageTeamRoles } from "@/lib/permissions/types";
import type { RoleGuardContext } from "@/lib/permissions/role-guards";

export type RoleManagementContext = {
  team: Team;
  userId: string;
  allowed: boolean;
  guard: RoleGuardContext;
};

export const ROLE_MANAGEMENT_FORBIDDEN = "אין לך הרשאה לנהל תפקידים";

export async function roleManagementContext(): Promise<RoleManagementContext | null> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return null;
  const team = await getCurrentTeam();
  if (!team) return null;
  const workspace = team.ownerUserId;

  let allowed: boolean | null = null;
  try {
    const { data, error } = await supabase.rpc("can_manage_team_roles", {
      p_workspace_user_id: workspace,
    });
    if (!error && typeof data === "boolean") allowed = data;
  } catch {
    allowed = null;
  }
  if (allowed === null) {
    const perms = await getMyTeamPermissions();
    allowed = perms.teamId === team.id && canManageTeamRoles(perms);
  }

  const [{ data: roleRows }, { data: memberships }] = await Promise.all([
    supabase
      .from("team_roles")
      .select("id, is_system, system_permissions")
      .eq("workspace_user_id", workspace),
    supabase.from("team_memberships").select("role_id").eq("user_id", userId),
  ]);
  const roles = (
    (roleRows ?? []) as {
      id: string;
      is_system: boolean;
      system_permissions: Record<string, unknown> | null;
    }[]
  ).map((r) => ({
    id: r.id,
    isSystem: !!r.is_system,
    admin: r.system_permissions?.architecture_changes === true,
  }));
  const roleIds = new Set(roles.map((r) => r.id));
  const callerRoleIds = ((memberships ?? []) as { role_id: string | null }[])
    .map((m) => m.role_id)
    .filter((id): id is string => !!id && roleIds.has(id));

  return {
    team,
    userId,
    allowed,
    guard: { callerIsOwner: userId === workspace, callerRoleIds, roles },
  };
}
