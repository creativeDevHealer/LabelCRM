import { afterEach, describe, expect, it, vi } from "vitest";
import type { CustomerRow } from "@/lib/superadmin/types";

afterEach(() => {
  vi.resetModules();
  vi.doUnmock("@/lib/superadmin/access");
  vi.doUnmock("@/lib/superadmin/audit");
  vi.doUnmock("next/cache");
});

/** adminDb() whose rpc resolves to `rpc`, and whose teams table read resolves
 *  to `read` and update to `update`. */
function mockDb(opts: {
  rpc?: { data: unknown; error: unknown };
  read?: { data: unknown; error: unknown };
  update?: { error: unknown };
  onUpdate?: (patch: unknown) => void;
}) {
  const db = {
    rpc: async () => opts.rpc ?? { data: [], error: null },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => opts.read ?? { data: null, error: null } }),
      }),
      update: (patch: unknown) => {
        opts.onUpdate?.(patch);
        return { eq: async () => opts.update ?? { error: null } };
      },
    }),
  };
  vi.doMock("@/lib/superadmin/access", () => ({
    adminDb: () => db,
    requireSuperAdmin: async () => ({ userId: "admin1", email: "admin@x.co" }),
  }));
}

describe("loadTestTeamIds", () => {
  it("reads PostgREST's bare-value shape for a setof-uuid function", async () => {
    mockDb({ rpc: { data: ["t1", "t2"], error: null } });
    const { loadTestTeamIds } = await import("@/lib/superadmin/queries");
    expect([...(await loadTestTeamIds())].sort()).toEqual(["t1", "t2"]);
  });

  it("also reads the object-per-row shape", async () => {
    mockDb({ rpc: { data: [{ super_admin_test_team_ids: "t9" }], error: null } });
    const { loadTestTeamIds } = await import("@/lib/superadmin/queries");
    expect([...(await loadTestTeamIds())]).toEqual(["t9"]);
  });

  it("counts everyone when the migration is not pushed yet", async () => {
    mockDb({ rpc: { data: null, error: { message: "function does not exist" } } });
    const { loadTestTeamIds } = await import("@/lib/superadmin/queries");
    expect((await loadTestTeamIds()).size).toBe(0);
  });
});

describe("realCustomers", () => {
  it("drops test workspaces from the rows metrics are computed from", async () => {
    mockDb({});
    const { realCustomers } = await import("@/lib/superadmin/queries");
    const rows = [
      { teamId: "real", isTest: false },
      { teamId: "test", isTest: true },
    ] as CustomerRow[];
    expect(realCustomers(rows).map((r) => r.teamId)).toEqual(["real"]);
  });
});

describe("setTestWorkspaceAction", () => {
  function mockSideEffects() {
    const log = vi.fn();
    vi.doMock("@/lib/superadmin/audit", () => ({ logAdminAction: log }));
    vi.doMock("next/cache", () => ({ revalidatePath: () => {} }));
    return log;
  }

  it("stores the decision and audits before/after", async () => {
    const patches: unknown[] = [];
    mockDb({
      read: { data: { name: "dfgdgf", test_override: null }, error: null },
      onUpdate: (p) => patches.push(p),
    });
    const log = mockSideEffects();
    const { setTestWorkspaceAction } = await import("@/app/admin/actions");

    expect(await setTestWorkspaceAction("t1", true)).toEqual({});
    expect(patches).toEqual([{ test_override: true }]);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "set_test_workspace",
        teamId: "t1",
        before: { test_override: null },
        after: { test_override: true },
      }),
    );
  });

  it("says so plainly when the column is not migrated yet", async () => {
    mockDb({ read: { data: null, error: { message: "column does not exist" } } });
    const log = mockSideEffects();
    const { setTestWorkspaceAction } = await import("@/app/admin/actions");

    const res = await setTestWorkspaceAction("t1", true);
    expect(res.error).toMatch(/עדיין לא הופעל/);
    expect(log).not.toHaveBeenCalled();
  });
});
