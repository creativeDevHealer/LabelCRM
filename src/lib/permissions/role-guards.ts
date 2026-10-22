/**
 * Admins manage roles (Ron, 2026-10-23) — the lock-out guardrails, as a pure
 * function. The database enforces the same rules in the
 * `guard_team_role_change` trigger (migration 20261024130000); the server
 * actions run this first so a refused change gets a clear Hebrew message
 * without a round-trip, and so the rules are unit-testable.
 *
 * "Admin" is the capability `system_permissions.architecture_changes`, not a
 * role name, so a renamed admin role keeps working.
 *
 * Rules, for every caller except the workspace owner (ownership grants full
 * rights regardless of roles — the owner can never be locked out):
 *   - removing the admin capability from, or deleting, the LAST admin-capable
 *     role in the workspace is refused;
 *   - removing the admin capability from, or deleting, a role the caller holds
 *     is refused (no self-demotion);
 *   - nobody but the owner may create a system role. (Clearing `is_system` or
 *     moving a role between workspaces is refused in the database; the app
 *     never sends either.)
 */

export type RoleGuardRole = {
  id: string;
  isSystem: boolean;
  /** `system_permissions.architecture_changes`. */
  admin: boolean;
};

export type RoleChange =
  | { op: "create"; isSystem?: boolean }
  | { op: "update"; roleId: string; nextAdmin?: boolean }
  | { op: "delete"; roleId: string };

export type RoleGuardContext = {
  /** Caller owns the workspace (team owner). */
  callerIsOwner: boolean;
  /** Role ids the caller holds in this workspace's teams. */
  callerRoleIds: string[];
  /** Every role in the workspace, as currently stored. */
  roles: RoleGuardRole[];
};

export const ROLE_GUARD_MESSAGES = {
  notFound: "התפקיד לא נמצא",
  systemCreate: "לא ניתן ליצור תפקיד מערכת",
  systemDelete: "לא ניתן למחוק תפקיד מערכת",
  ownRoleDelete: "לא ניתן למחוק את התפקיד שלך — היית מאבד/ת את הרשאות הניהול",
  ownRoleDemote: "לא ניתן להסיר את הרשאת הניהול מהתפקיד שלך",
  lastAdmin:
    "זהו התפקיד האחרון עם הרשאת ניהול — יש להשאיר לפחות תפקיד מנהל אחד",
} as const;

/** Null when the change is allowed, otherwise the refusal message. */
export function checkRoleChange(
  change: RoleChange,
  ctx: RoleGuardContext,
): string | null {
  if (change.op === "create") {
    return change.isSystem && !ctx.callerIsOwner
      ? ROLE_GUARD_MESSAGES.systemCreate
      : null;
  }

  const role = ctx.roles.find((r) => r.id === change.roleId);
  if (!role) return ROLE_GUARD_MESSAGES.notFound;
  if (change.op === "delete" && role.isSystem) {
    return ROLE_GUARD_MESSAGES.systemDelete;
  }
  if (ctx.callerIsOwner) return null;

  const losesAdmin =
    role.admin &&
    (change.op === "delete" ||
      (change.nextAdmin !== undefined && !change.nextAdmin));
  if (!losesAdmin) return null;

  if (ctx.callerRoleIds.includes(role.id)) {
    return change.op === "delete"
      ? ROLE_GUARD_MESSAGES.ownRoleDelete
      : ROLE_GUARD_MESSAGES.ownRoleDemote;
  }
  const othersAdmin = ctx.roles.some((r) => r.id !== role.id && r.admin);
  return othersAdmin ? null : ROLE_GUARD_MESSAGES.lastAdmin;
}
