import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ROLE_GUARD_MESSAGES,
  checkRoleChange,
  type RoleGuardContext,
} from "@/lib/permissions/role-guards";
import {
  canManageTeamRoles,
  fullPermissions,
  viewOnlyPermissions,
} from "@/lib/permissions/types";
import { fakeSupabase } from "./helpers/fake-supabase";

/**
 * Admins manage roles (Ron, 2026-10-23). "Admin" = a role holding the
 * `architecture_changes` capability. Owner always; admins like the owner;
 * plain members and read-only Super Admin impersonation never.
 */

const MIGRATION = readFileSync(
  join(__dirname, "..", "supabase", "migrations", "20261024130000_admins_manage_roles.sql"),
  "utf8",
);

const roles = {
  admin: { id: "r-admin", isSystem: true, admin: true },
  sales: { id: "r-sales", isSystem: true, admin: false },
  custom: { id: "r-custom", isSystem: false, admin: false },
  customAdmin: { id: "r-custom-admin", isSystem: false, admin: true },
};

function ctx(over: Partial<RoleGuardContext> = {}): RoleGuardContext {
  return {
    callerIsOwner: false,
    callerRoleIds: ["r-admin"],
    roles: [roles.admin, roles.sales, roles.custom],
    ...over,
  };
}

describe("who may open the roles dialog", () => {
  it("owner and admin-capable roles; not plain members or view-only sessions", () => {
    expect(canManageTeamRoles(fullPermissions("t1"))).toBe(true);
    const admin = viewOnlyPermissions("t1");
    admin.system.architectureChanges = true;
    expect(canManageTeamRoles(admin)).toBe(true);
    // A plain member and a §23 "View Workspace" session both resolve to this.
    expect(canManageTeamRoles(viewOnlyPermissions("t1"))).toBe(false);
  });
});

describe("checkRoleChange guardrails", () => {
  it("admin may edit any role's permissions, including other capabilities", () => {
    expect(checkRoleChange({ op: "update", roleId: "r-sales", nextAdmin: true }, ctx())).toBeNull();
    expect(checkRoleChange({ op: "update", roleId: "r-custom" }, ctx())).toBeNull();
    expect(checkRoleChange({ op: "create" }, ctx())).toBeNull();
    expect(checkRoleChange({ op: "delete", roleId: "r-custom" }, ctx())).toBeNull();
  });

  it("refuses removing the admin capability from the LAST admin-capable role", () => {
    const c = ctx({ callerRoleIds: [] }); // e.g. a §24 admin-mode impersonation
    expect(checkRoleChange({ op: "update", roleId: "r-admin", nextAdmin: false }, c)).toBe(
      ROLE_GUARD_MESSAGES.lastAdmin,
    );
    // Allowed once another admin-capable role exists.
    const two = ctx({ callerRoleIds: [], roles: [roles.admin, roles.customAdmin] });
    expect(checkRoleChange({ op: "update", roleId: "r-admin", nextAdmin: false }, two)).toBeNull();
    expect(checkRoleChange({ op: "delete", roleId: "r-custom-admin" }, two)).toBeNull();
    const lastCustom = ctx({ callerRoleIds: [], roles: [roles.customAdmin, roles.sales] });
    expect(checkRoleChange({ op: "delete", roleId: "r-custom-admin" }, lastCustom)).toBe(
      ROLE_GUARD_MESSAGES.lastAdmin,
    );
  });

  it("refuses an admin stripping their own admin rights", () => {
    const c = ctx({ callerRoleIds: ["r-custom-admin"], roles: [roles.admin, roles.customAdmin] });
    expect(
      checkRoleChange({ op: "update", roleId: "r-custom-admin", nextAdmin: false }, c),
    ).toBe(ROLE_GUARD_MESSAGES.ownRoleDemote);
    expect(checkRoleChange({ op: "delete", roleId: "r-custom-admin" }, c)).toBe(
      ROLE_GUARD_MESSAGES.ownRoleDelete,
    );
    // Renaming / changing modules on their own role is fine.
    expect(checkRoleChange({ op: "update", roleId: "r-custom-admin" }, c)).toBeNull();
  });

  it("the owner always may — no lock-out rule applies to them", () => {
    const owner = ctx({ callerIsOwner: true, callerRoleIds: ["r-admin"], roles: [roles.admin] });
    expect(checkRoleChange({ op: "update", roleId: "r-admin", nextAdmin: false }, owner)).toBeNull();
    expect(checkRoleChange({ op: "create", isSystem: true }, owner)).toBeNull();
  });

  it("system roles stay undeletable and only the owner creates them", () => {
    expect(checkRoleChange({ op: "delete", roleId: "r-sales" }, ctx())).toBe(
      ROLE_GUARD_MESSAGES.systemDelete,
    );
    expect(checkRoleChange({ op: "create", isSystem: true }, ctx())).toBe(
      ROLE_GUARD_MESSAGES.systemCreate,
    );
    expect(checkRoleChange({ op: "update", roleId: "nope" }, ctx())).toBe(
      ROLE_GUARD_MESSAGES.notFound,
    );
  });
});

describe("migration 20261024130000", () => {
  it("team_roles writes go through can_manage_team_roles, owner-only policies dropped", () => {
    for (const p of ["own_insert_team_roles", "own_update_team_roles", "own_delete_team_roles"]) {
      expect(MIGRATION).toContain(`drop policy if exists "${p}" on public.team_roles;`);
    }
    expect(MIGRATION).toMatch(
      /for insert with check \(public\.can_manage_team_roles\(workspace_user_id\)\)/,
    );
    expect(MIGRATION).toMatch(
      /using \(public\.can_manage_team_roles\(workspace_user_id\)\)\s+with check \(public\.can_manage_team_roles\(workspace_user_id\)\)/,
    );
    expect(MIGRATION).toMatch(
      /public\.can_manage_team_roles\(workspace_user_id\) and is_system = false/,
    );
  });

  it("admin = the capability (not the role name); view-only impersonation excluded", () => {
    const helper = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.is_team_roles_admin"),
      MIGRATION.indexOf("comment on function public.can_manage_team_roles"),
    );
    expect(helper).toContain("r.system_permissions ->> 'architecture_changes' = 'true'");
    expect(helper).not.toContain("מנהל מערכת");
    expect(helper).toContain("impersonated_team_ids(true)");
    expect(helper).not.toContain("impersonated_team_ids(false)");
    expect(helper).toContain("auth.uid() = p_workspace_user_id");
  });

  it("guard trigger: owner exempt, own-role + last-admin refusals, same messages as the app", () => {
    const guard = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.guard_team_role_change"),
      MIGRATION.indexOf("create trigger a_guard_team_role_change"),
    );
    expect(guard).toMatch(/if v_uid = v_ws then\s+return coalesce\(new, old\);/);
    expect(guard).toContain(ROLE_GUARD_MESSAGES.lastAdmin);
    expect(guard).toContain(ROLE_GUARD_MESSAGES.ownRoleDemote);
    expect(guard).toContain(ROLE_GUARD_MESSAGES.ownRoleDelete);
    expect(guard).toContain(ROLE_GUARD_MESSAGES.systemCreate);
    expect(MIGRATION).toMatch(
      /before insert or update or delete on public\.team_roles\s+for each row execute function public\.guard_team_role_change\(\)/,
    );
  });
});

/* ---------------------------------------------------------------------------
 * Server actions — the roles dialog's create / update / delete.
 * ------------------------------------------------------------------------- */

type Scenario = {
  userId: string;
  /** can_manage_team_roles RPC result; null = function missing (pre-migration). */
  rpc: boolean | null;
  architectureChanges?: boolean;
  memberRoleIds?: string[];
  roleRows?: RoleRow[];
};

type RoleRow = {
  id: string;
  is_system: boolean;
  system_permissions: Record<string, boolean>;
};

const defaultRoleRows: RoleRow[] = [
  { id: "r-admin", is_system: true, system_permissions: { architecture_changes: true } },
  { id: "r-sales", is_system: true, system_permissions: { architecture_changes: false } },
  { id: "r-custom", is_system: false, system_permissions: {} },
];

describe("role server actions", () => {
  const updateTeamRole = vi.fn(async () => ({ data: { id: "x" } }));
  const deleteTeamRole = vi.fn(async () => ({}));
  const createTeamRole = vi.fn(async () => ({ data: { id: "new" } }));

  beforeEach(() => {
    updateTeamRole.mockClear();
    deleteTeamRole.mockClear();
    createTeamRole.mockClear();
  });

  afterEach(() => {
    vi.resetModules();
    for (const m of [
      "@/lib/supabase/server",
      "@/lib/db/teams",
      "@/lib/db/team",
      "@/lib/billing/access",
      "next/cache",
      "@/app/dashboard/teams/actions",
      "@/lib/teams/send-invitation-email",
      "@/app/dashboard/settings/stripe-billing-actions",
    ]) {
      vi.doUnmock(m);
    }
  });

  async function load(s: Scenario) {
    const { client } = fakeSupabase(
      (call) => {
        if (call.table === "team_roles") return { data: s.roleRows ?? defaultRoleRows };
        if (call.table === "team_memberships") {
          return { data: (s.memberRoleIds ?? []).map((role_id) => ({ role_id })) };
        }
        return { data: null };
      },
      { sub: s.userId },
    );
    const rpc = vi.fn(async () =>
      s.rpc === null
        ? { data: null, error: { message: "function can_manage_team_roles does not exist" } }
        : { data: s.rpc, error: null },
    );
    vi.doMock("@/lib/supabase/server", () => ({
      createClient: async () => ({ ...client, rpc }),
    }));
    vi.doMock("@/lib/db/teams", () => ({
      getCurrentTeam: async () => ({ id: "t1", ownerUserId: "owner" }),
      getMyTeamPermissions: async () => {
        if (s.userId === "owner") return fullPermissions("t1");
        const p = viewOnlyPermissions("t1");
        p.system.architectureChanges = !!s.architectureChanges;
        return p;
      },
      createInvitation: vi.fn(),
      isTeamMemberEmail: vi.fn(),
      listTeamMemberIdentities: vi.fn(async () => []),
    }));
    vi.doMock("@/lib/db/team", () => ({
      createTeamRole,
      updateTeamRole,
      deleteTeamRole,
      createTeamMember: vi.fn(),
      deleteTeamMembers: vi.fn(),
      listTeamMembers: vi.fn(async () => []),
      updateTeamMember: vi.fn(),
      uploadTeamMemberAvatar: vi.fn(),
    }));
    vi.doMock("@/lib/billing/access", () => ({
      billingGateError: async () => null,
      billingReadGateError: async () => null,
    }));
    vi.doMock("next/cache", () => ({ revalidatePath: vi.fn() }));
    vi.doMock("@/app/dashboard/teams/actions", () => ({ createInvitationAction: vi.fn() }));
    vi.doMock("@/lib/teams/send-invitation-email", () => ({
      buildInvitationUrl: vi.fn(),
      sendInvitationEmail: vi.fn(),
    }));
    vi.doMock("@/app/dashboard/settings/stripe-billing-actions", () => ({
      syncSeatsAction: vi.fn(),
    }));
    const actions = await import("@/app/dashboard/users/actions");
    return { actions, rpc };
  }

  const patch = {
    name: "מכירות",
    systemPermissions: {
      export_import: true,
      architecture_changes: false,
      view_team_ai_insights: true,
    },
  };

  it("admin can update, create and delete roles", async () => {
    const { actions, rpc } = await load({ userId: "admin", rpc: true, memberRoleIds: ["r-admin"] });
    expect(await actions.updateRoleAction("r-sales", patch)).toEqual({ data: { id: "x" } });
    expect(updateTeamRole).toHaveBeenCalledWith("r-sales", patch);
    expect(rpc).toHaveBeenCalledWith("can_manage_team_roles", { p_workspace_user_id: "owner" });
    expect((await actions.createRoleAction({ name: "חדש" })).error).toBeUndefined();
    expect(createTeamRole).toHaveBeenCalledTimes(1);
    expect(await actions.deleteRoleAction("r-custom")).toEqual({});
    expect(deleteTeamRole).toHaveBeenCalledWith("r-custom");
  });

  it("plain member can't", async () => {
    const { actions } = await load({ userId: "member", rpc: false, memberRoleIds: ["r-sales"] });
    const res = await actions.updateRoleAction("r-sales", patch);
    expect(res.error).toBe("אין לך הרשאה לנהל תפקידים");
    expect((await actions.createRoleAction({ name: "x" })).error).toBeTruthy();
    expect((await actions.deleteRoleAction("r-custom")).error).toBeTruthy();
    expect(updateTeamRole).not.toHaveBeenCalled();
    expect(createTeamRole).not.toHaveBeenCalled();
    expect(deleteTeamRole).not.toHaveBeenCalled();
  });

  it("owner always can — even removing the last admin capability", async () => {
    const { actions } = await load({ userId: "owner", rpc: true, memberRoleIds: ["r-admin"] });
    const res = await actions.updateRoleAction("r-admin", patch);
    expect(res.error).toBeUndefined();
    expect(updateTeamRole).toHaveBeenCalledTimes(1);
  });

  it("last-admin guard refuses an admin demoting the only admin-capable role", async () => {
    // A §24 admin-mode impersonation holds no role, so only the last-admin
    // rule stands between it and a workspace with no admin role.
    const { actions } = await load({ userId: "super-admin", rpc: true, memberRoleIds: [] });
    const res = await actions.updateRoleAction("r-admin", patch);
    expect(res.error).toBe(ROLE_GUARD_MESSAGES.lastAdmin);
    expect(updateTeamRole).not.toHaveBeenCalled();
  });

  it("an admin can't demote their own role", async () => {
    const { actions } = await load({
      userId: "admin",
      rpc: true,
      memberRoleIds: ["r-admin"],
      roleRows: [
        ...defaultRoleRows,
        { id: "r-custom-admin", is_system: false, system_permissions: { architecture_changes: true } },
      ],
    });
    expect((await actions.updateRoleAction("r-admin", patch)).error).toBe(
      ROLE_GUARD_MESSAGES.ownRoleDemote,
    );
    expect(updateTeamRole).not.toHaveBeenCalled();
  });

  it("read-only impersonation (View Workspace) can't — the DB helper says no", async () => {
    const { actions } = await load({ userId: "super-admin", rpc: false, memberRoleIds: [] });
    expect((await actions.updateRoleAction("r-sales", patch)).error).toBe(
      "אין לך הרשאה לנהל תפקידים",
    );
    expect(updateTeamRole).not.toHaveBeenCalled();
  });

  it("before the migration: falls back to the role capability", async () => {
    const admin = await load({
      userId: "admin",
      rpc: null,
      architectureChanges: true,
      memberRoleIds: ["r-admin"],
    });
    expect((await admin.actions.updateRoleAction("r-sales", patch)).error).toBeUndefined();
    vi.resetModules();
    const member = await load({ userId: "member", rpc: null, memberRoleIds: ["r-sales"] });
    expect((await member.actions.updateRoleAction("r-sales", patch)).error).toBe(
      "אין לך הרשאה לנהל תפקידים",
    );
  });
});
