import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, type FakeCall, type FakeResult } from "./helpers/fake-supabase";

/**
 * BUG-005 — the User Management roster DAL.
 *
 *   - Invitees who have not joined are projected as `invitationPending` (and
 *     not active), including legacy rows stored as 'active' before the fix.
 *   - "Deactivate" persists a value the status check constraint accepts.
 *   - An invitee cannot be switched to active by hand (that would bill a seat
 *     for someone who never joined).
 */

const h = vi.hoisted(() => ({
  resolve: (() => ({ data: null })) as (call: FakeCall) => FakeResult,
  calls: [] as FakeCall[],
  rows: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const { client, calls } = fakeSupabase(h.resolve, {
      sub: "owner-1",
      email: "owner@example.com",
    });
    // Keep one log across the several clients a DAL call creates.
    const push = calls.push.bind(calls);
    calls.push = (...c: FakeCall[]) => {
      h.calls.push(...c);
      return push(...c);
    };
    return client;
  },
}));
vi.mock("@/lib/billing/dal-gate", () => ({ crmReadAllowed: async () => true }));
vi.mock("@/lib/db/teams", () => ({
  getCurrentTeam: async () => ({ id: "t1", ownerUserId: "owner-1" }),
}));
vi.mock("@/lib/db/paged-read", () => ({
  fetchAllRows: async () => ({ rows: h.rows, error: null }),
}));

const { listTeamMembers, updateTeamMember } = await import("@/lib/db/team");

function memberRow(over: Record<string, unknown>) {
  return {
    id: "x",
    full_name: "",
    email: "",
    phone: "",
    avatar_url: "",
    role_id: null,
    role_name: "",
    status: "active",
    last_login_at: null,
    created_at: "2026-10-01T00:00:00Z",
    removed_at: null,
    email_verified: false,
    verification_sent_at: null,
    user_id: null,
    ...over,
  };
}

beforeEach(() => {
  h.calls = [];
  h.rows = [];
});

describe("listTeamMembers", () => {
  it("projects invitees as pending and not active", async () => {
    h.rows = [
      memberRow({ id: "owner", email: "Owner@example.com" }),
      memberRow({ id: "member", email: "member@example.com", user_id: "u-m" }),
      memberRow({ id: "new", email: "new@example.com", status: "pending" }),
      memberRow({ id: "legacy", email: "legacy@example.com" }),
      memberRow({ id: "directory", email: "" }),
    ];
    h.resolve = (call) => {
      if (call.table === "teams") return { data: [{ id: "t1" }] };
      if (call.table === "team_invitations") {
        return {
          data: [
            { email: "member@example.com", accepted_at: "2026-10-02", revoked_at: null },
            { email: "new@example.com", accepted_at: null, revoked_at: null },
            { email: "legacy@example.com", accepted_at: null, revoked_at: null },
          ],
        };
      }
      return { data: null };
    };

    const members = await listTeamMembers();
    const by = Object.fromEntries(members.map((m) => [m.id, m]));

    expect(by.owner.invitationPending).toBe(false);
    expect(by.owner.status).toBe("active");
    expect(by.member.invitationPending).toBe(false);
    expect(by.member.status).toBe("active");
    expect(by.new.invitationPending).toBe(true);
    expect(by.new.status).toBe("inactive");
    // Stored 'active' by the old add-user path, never accepted.
    expect(by.legacy.invitationPending).toBe(true);
    expect(by.legacy.status).toBe("inactive");
    expect(by.directory.invitationPending).toBe(false);
  });
});

describe("updateTeamMember status writes", () => {
  it("persists 'deactivate' as a value the check constraint accepts", async () => {
    h.resolve = (call) => {
      if (call.op === "select" && call.terminal === "maybeSingle") {
        return { data: { status: "active" } };
      }
      if (call.op === "update") {
        return { data: memberRow({ id: "m", status: "suspended", user_id: "u" }) };
      }
      return { data: null };
    };
    const res = await updateTeamMember("m", { status: "inactive" });
    expect(res.error).toBeUndefined();
    const update = h.calls.find((c) => c.table === "team_members" && c.op === "update");
    expect((update?.payload as { status: string }).status).toBe("suspended");
    expect(res.data?.status).toBe("inactive");
  });

  it("refuses to activate an invitee who has not joined", async () => {
    h.resolve = (call) => {
      if (call.op === "select" && call.terminal === "maybeSingle") {
        return { data: { status: "pending" } };
      }
      return { data: null };
    };
    const res = await updateTeamMember("m", { status: "active" });
    expect(res.error).toMatch(/טרם אישר/);
    expect(h.calls.some((c) => c.op === "update")).toBe(false);
  });
});
