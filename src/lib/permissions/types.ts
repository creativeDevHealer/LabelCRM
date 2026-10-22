/**
 * Team permission model shared by server resolution (src/lib/db/teams.ts)
 * and the client PermissionsProvider. Mirrors the DB model:
 * `team_roles.module_permissions` ('none' | 'view' | 'edit' per module) and
 * `team_roles.system_permissions` capability flags. RLS enforces the same
 * rules server-side — the UI layer only decides what to SHOW.
 */

export type ModulePermission = "none" | "view" | "edit";

export const PERMISSION_MODULES = [
  "dashboard",
  "contacts",
  "tasks",
  "pipeline",
  "documents",
  "calendar",
] as const;

export type PermissionModule = (typeof PERMISSION_MODULES)[number];

export type TeamPermissions = {
  teamId: string | null;
  /** Owner of the currently selected team — full access everywhere. */
  isOwner: boolean;
  modules: Record<PermissionModule, ModulePermission>;
  system: {
    exportImport: boolean;
    architectureChanges: boolean;
    /** "צפייה בתובנות AI של הצוות" — may open the shared Team AI insights.
     *  Role capability `view_team_ai_insights`; enforced server-side by the
     *  insights action and by RLS on `ai_insights`. */
    viewTeamAiInsights: boolean;
  };
};

function allModules(level: ModulePermission): Record<PermissionModule, ModulePermission> {
  return Object.fromEntries(
    PERMISSION_MODULES.map((m) => [m, level]),
  ) as Record<PermissionModule, ModulePermission>;
}

/** Owner / fallback-when-unresolved permissions — everything allowed.
 *  Used as the provider default so an unwrapped tree fails open on the UI
 *  layer only (RLS still blocks actual writes). */
export function fullPermissions(teamId: string | null = null): TeamPermissions {
  return {
    teamId,
    isOwner: true,
    modules: allModules("edit"),
    system: {
      exportImport: true,
      architectureChanges: true,
      viewTeamAiInsights: true,
    },
  };
}

/** Role-less member: read-only everywhere — matches the RLS default. */
export function viewOnlyPermissions(teamId: string | null): TeamPermissions {
  return {
    teamId,
    isOwner: false,
    modules: allModules("view"),
    system: {
      exportImport: false,
      architectureChanges: false,
      viewTeamAiInsights: false,
    },
  };
}

/** Roles dialog ("ניהול תפקידים"): the owner, or an admin — a role holding
 *  the `architecture_changes` capability (Ron, 2026-10-23). Mirrors the
 *  `can_manage_team_roles` database helper that the team_roles RLS uses. */
export function canManageTeamRoles(perms: TeamPermissions): boolean {
  return perms.isOwner || perms.system.architectureChanges === true;
}

/** Team AI insights: the owner always; anyone else only through their role's
 *  `view_team_ai_insights` capability. */
export function canViewTeamAiInsights(perms: TeamPermissions): boolean {
  return perms.isOwner || perms.system.viewTeamAiInsights === true;
}
