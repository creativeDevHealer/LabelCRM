import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  canViewTeamAiInsights,
  fullPermissions,
  viewOnlyPermissions,
} from "@/lib/permissions/types";
import { DEFAULT_SYSTEM_PERMISSIONS } from "@/lib/db/team-types";
import { fakeSupabase } from "./helpers/fake-supabase";

/**
 * Personal vs Team AI insights (Ron, 2026-10-22) — the new role capability
 * "צפייה בתובנות AI של הצוות" (`view_team_ai_insights`):
 *   owner → always; admin role → ON by default; every other role → OFF.
 */

const MIGRATION = readFileSync(
  join(__dirname, "..", "supabase", "migrations", "20261023130000_ai_insights.sql"),
  "utf8",
);

describe("permission defaults", () => {
  it("owner always has team insights", () => {
    expect(canViewTeamAiInsights(fullPermissions("t1"))).toBe(true);
  });

  it("a member without a role has personal only", () => {
    expect(canViewTeamAiInsights(viewOnlyPermissions("t1"))).toBe(false);
  });

  it("new custom roles start without it", () => {
    expect(DEFAULT_SYSTEM_PERMISSIONS.view_team_ai_insights).toBe(false);
  });

  it("the owner flag wins even if the role flag is off", () => {
    const p = fullPermissions("t1");
    p.system.viewTeamAiInsights = false;
    expect(canViewTeamAiInsights(p)).toBe(true);
  });

  it("new workspaces: admin role seeded ON, the three other system roles OFF", () => {
    const seed = MIGRATION.slice(
      MIGRATION.indexOf("create or replace function public.seed_default_team_roles"),
    );
    const rolesBlock = seed.slice(0, seed.indexOf("on conflict do nothing"));
    const perRole = rolesBlock.split(/\(uid, '/).slice(1);
    const flag = (chunk: string) =>
      /'view_team_ai_insights', (true|false)/.exec(chunk)?.[1];
    const byName = Object.fromEntries(
      perRole.map((c) => [c.slice(0, c.indexOf("'")), flag(c)]),
    );
    expect(byName).toEqual({
      "מנהל מערכת": "true",
      "מנהל מכירות": "false",
      "איש מכירות": "false",
      "תמיכה": "false",
    });
  });

  it("existing roles: backfilled once, admin ON, never overriding a set flag", () => {
    const update = MIGRATION.slice(
      MIGRATION.indexOf("update public.team_roles"),
      MIGRATION.indexOf("create or replace function public.seed_default_team_roles"),
    );
    expect(update).toMatch(/name = 'מנהל מערכת'/);
    expect(update).toMatch(/is_system and/);
    expect(update).toMatch(
      /where not \(coalesce\(system_permissions, '\{\}'::jsonb\) \? 'view_team_ai_insights'\)/,
    );
  });

  it("RLS: team rows gated by the helper, personal rows by user_id", () => {
    expect(MIGRATION).toMatch(
      /scope = 'team' and public\.can_view_team_ai_insights\(team_id\)/,
    );
    expect(MIGRATION).toMatch(/scope = 'personal'\s+and user_id = auth\.uid\(\)/);
    expect(MIGRATION).toMatch(/alter table public\.ai_insights enable row level security/);
    // The helper fails closed: only an explicit 'true' grants it.
    expect(MIGRATION).toMatch(/system_permissions ->> 'view_team_ai_insights' = 'true'/);
  });
});

describe("getMyTeamPermissions resolves the role flag", () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock("@/lib/supabase/server");
    vi.doUnmock("next/headers");
  });

  async function resolveFor(opts: {
    userId: string;
    systemPermissions: Record<string, boolean> | null;
  }) {
    const { client } = fakeSupabase(
      (call) => {
        if (call.table === "teams") {
          return {
            data: {
              id: "t1",
              owner_user_id: "owner",
              name: "צוות",
              slug: "team",
              created_at: "2026-01-01",
            },
          };
        }
        if (call.table === "team_memberships") return { data: { role_id: "r1" } };
        if (call.table === "team_roles") {
          return {
            data: {
              module_permissions: { dashboard: "view" },
              system_permissions: opts.systemPermissions,
            },
          };
        }
        return { data: null };
      },
      { sub: opts.userId },
    );
    vi.doMock("@/lib/supabase/server", () => ({ createClient: async () => client }));
    vi.doMock("next/headers", () => ({
      cookies: async () => ({ get: () => ({ value: "t1" }) }),
    }));
    const { getMyTeamPermissions } = await import("@/lib/db/teams");
    return getMyTeamPermissions();
  }

  it("member whose role grants it", async () => {
    const p = await resolveFor({
      userId: "member",
      systemPermissions: { view_team_ai_insights: true },
    });
    expect(p.isOwner).toBe(false);
    expect(canViewTeamAiInsights(p)).toBe(true);
  });

  it("member whose role lacks the key (pre-migration row) gets personal only", async () => {
    const p = await resolveFor({
      userId: "member",
      systemPermissions: { export_import: true },
    });
    expect(canViewTeamAiInsights(p)).toBe(false);
  });

  it("owner regardless of role", async () => {
    const p = await resolveFor({ userId: "owner", systemPermissions: null });
    expect(canViewTeamAiInsights(p)).toBe(true);
  });
});
