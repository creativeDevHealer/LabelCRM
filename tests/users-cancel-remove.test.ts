import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeSupabase,
  filterValue,
  type FakeCall,
  type FakeResult,
} from "./helpers/fake-supabase";

/**
 * BUG-005 — User Management: pending invitations were billed, and there was
 * no way to cancel one or remove a single user.
 *
 * These cover the server actions: who may act, what is refused (the owner's
 * own row; cancelling someone who already joined), what is written (invitation
 * revoked, roster row deleted, invitee inserted as pending) and that the seat
 * count is re-synced afterwards.
 */

const h = vi.hoisted(() => ({
  resolve: (() => ({ data: null })) as (call: FakeCall) => FakeResult,
  claims: { sub: "owner-1", email: "owner@example.com" } as Record<string, unknown>,
  calls: [] as FakeCall[],
  team: { id: "t1", ownerUserId: "owner-1", name: "צוות", slug: "t", createdAt: "" } as {
    id: string;
    ownerUserId: string;
    name: string;
    slug: string;
    createdAt: string;
  } | null,
  deleteTeamMembers: vi.fn(async (ids: string[]) => {
    void ids;
    return {} as { error?: string };
  }),
  createTeamMember: vi.fn(async (input: unknown, opts?: unknown) => {
    void input;
    void opts;
    return { data: { id: "m-new" } } as { data?: unknown; error?: string };
  }),
  syncSeatsAction: vi.fn(async () => ({ seats: 1, changed: false })),
  createInvitationAction: vi.fn(async () => ({ invitation: { id: "inv" } })),
  isTeamMemberEmail: vi.fn(async () => false),
  billingGateError: vi.fn(async () => null as string | null),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const { client, calls } = fakeSupabase(h.resolve, h.claims);
    // Every action creates a single client; expose its call log.
    h.calls = calls;
    return client;
  },
}));
vi.mock("@/lib/db/team", () => ({
  createTeamMember: h.createTeamMember,
  createTeamRole: vi.fn(),
  deleteTeamMembers: h.deleteTeamMembers,
  deleteTeamRole: vi.fn(),
  listTeamMembers: vi.fn(async () => []),
  updateTeamMember: vi.fn(),
  updateTeamRole: vi.fn(),
  uploadTeamMemberAvatar: vi.fn(),
}));
vi.mock("@/lib/db/teams", () => ({
  createInvitation: vi.fn(),
  getCurrentTeam: async () => h.team,
  isTeamMemberEmail: h.isTeamMemberEmail,
  listTeamMemberIdentities: vi.fn(async () => []),
}));
vi.mock("@/app/dashboard/teams/actions", () => ({
  createInvitationAction: h.createInvitationAction,
}));
vi.mock("@/lib/teams/send-invitation-email", () => ({
  buildInvitationUrl: vi.fn(),
  sendInvitationEmail: vi.fn(),
}));
vi.mock("@/lib/billing/access", () => ({
  billingGateError: h.billingGateError,
  billingReadGateError: vi.fn(async () => null),
}));
vi.mock("@/app/dashboard/settings/stripe-billing-actions", () => ({
  syncSeatsAction: h.syncSeatsAction,
}));

const actions = await import("@/app/dashboard/users/actions");

type Row = { id: string; email: string; status: string; user_id: string | null };

/** Resolver for a roster holding `rows`, with `pendingEmails` outstanding. */
function world(rows: Row[], pendingEmails: string[] = []) {
  h.resolve = (call) => {
    if (call.table === "team_members" && call.op === "select") {
      const id = filterValue(call, "eq", "id");
      const ids = filterValue(call, "in", "id") as string[] | undefined;
      if (call.terminal === "maybeSingle") {
        return { data: rows.find((r) => r.id === id) ?? null };
      }
      return { data: rows.filter((r) => !ids || ids.includes(r.id)) };
    }
    if (call.table === "teams") return { data: [{ id: "t1" }] };
    if (call.table === "team_invitations" && call.op === "select") {
      const email = filterValue(call, "eq", "email_lower");
      return {
        data: pendingEmails.includes(String(email)) ? [{ id: "inv-1" }] : [],
      };
    }
    return { data: null };
  };
}

const revokes = () =>
  h.calls.filter((c) => c.table === "team_invitations" && c.op === "update");

beforeEach(() => {
  h.claims = { sub: "owner-1", email: "owner@example.com" };
  h.team = { id: "t1", ownerUserId: "owner-1", name: "צוות", slug: "t", createdAt: "" };
  h.calls = [];
  h.deleteTeamMembers.mockClear();
  h.createTeamMember.mockClear();
  h.syncSeatsAction.mockClear();
  h.createInvitationAction.mockClear();
  h.isTeamMemberEmail.mockReset();
  h.isTeamMemberEmail.mockResolvedValue(false);
  h.billingGateError.mockReset();
  h.billingGateError.mockResolvedValue(null);
});

const OWNER_ROW: Row = { id: "m-owner", email: "Owner@Example.com", status: "active", user_id: null };
const INVITEE: Row = { id: "m-inv", email: "invitee@example.com", status: "pending", user_id: null };
const LEGACY_INVITEE: Row = { id: "m-leg", email: "legacy@example.com", status: "active", user_id: null };
const MEMBER: Row = { id: "m-mem", email: "member@example.com", status: "active", user_id: "u-mem" };

describe("cancelInvitationAction", () => {
  it("revokes the invitation, removes the roster row and re-syncs seats", async () => {
    world([OWNER_ROW, INVITEE], ["invitee@example.com"]);
    expect(await actions.cancelInvitationAction("m-inv")).toEqual({});
    expect(h.deleteTeamMembers).toHaveBeenCalledWith(["m-inv"]);
    const [revoke] = revokes();
    expect(revoke).toBeDefined();
    expect(filterValue(revoke, "in", "email_lower")).toEqual(["invitee@example.com"]);
    expect(filterValue(revoke, "is", "accepted_at")).toBeNull();
    expect(h.syncSeatsAction).toHaveBeenCalledTimes(1);
  });

  it("also cancels a legacy invitee stored as active before the fix", async () => {
    world([OWNER_ROW, LEGACY_INVITEE], ["legacy@example.com"]);
    expect(await actions.cancelInvitationAction("m-leg")).toEqual({});
    expect(h.deleteTeamMembers).toHaveBeenCalledWith(["m-leg"]);
  });

  it("refuses someone who already joined — that is a removal", async () => {
    world([OWNER_ROW, MEMBER]);
    const res = await actions.cancelInvitationAction("m-mem");
    expect(res.error).toMatch(/כבר הצטרף/);
    expect(h.deleteTeamMembers).not.toHaveBeenCalled();
    expect(revokes()).toHaveLength(0);
  });

  it("refuses the owner's own row", async () => {
    world([OWNER_ROW]);
    const res = await actions.cancelInvitationAction("m-owner");
    expect(res.error).toBe("לא ניתן להסיר את בעל הצוות");
    expect(h.deleteTeamMembers).not.toHaveBeenCalled();
  });

  it("refuses a non-owner", async () => {
    h.claims = { sub: "u-mem", email: "member@example.com" };
    world([OWNER_ROW, INVITEE], ["invitee@example.com"]);
    const res = await actions.cancelInvitationAction("m-inv");
    expect(res.error).toBe("רק בעל הצוות יכול לנהל משתמשים");
    expect(h.deleteTeamMembers).not.toHaveBeenCalled();
  });

  it("is not blocked by the billing paywall (it only lowers the bill)", async () => {
    h.billingGateError.mockResolvedValueOnce("נדרש מנוי");
    world([OWNER_ROW, INVITEE], ["invitee@example.com"]);
    expect(await actions.cancelInvitationAction("m-inv")).toEqual({});
  });
});

describe("removeMemberAction", () => {
  it("removes a member, revokes stray invitations and re-syncs seats", async () => {
    world([OWNER_ROW, MEMBER]);
    expect(await actions.removeMemberAction("m-mem")).toEqual({});
    expect(h.deleteTeamMembers).toHaveBeenCalledWith(["m-mem"]);
    expect(revokes()).toHaveLength(1);
    expect(h.syncSeatsAction).toHaveBeenCalledTimes(1);
  });

  it("never removes the owner, matched by email case-insensitively", async () => {
    world([OWNER_ROW, MEMBER]);
    const res = await actions.removeMemberAction("m-owner");
    expect(res.error).toBe("לא ניתן להסיר את בעל הצוות");
    expect(h.deleteTeamMembers).not.toHaveBeenCalled();
    expect(h.syncSeatsAction).not.toHaveBeenCalled();
  });

  it("never removes the owner, matched by linked account", async () => {
    world([{ ...OWNER_ROW, email: "old-address@example.com", user_id: "owner-1" }]);
    const res = await actions.removeMemberAction("m-owner");
    expect(res.error).toBe("לא ניתן להסיר את בעל הצוות");
  });

  it("reports an unknown row instead of silently succeeding", async () => {
    world([OWNER_ROW]);
    expect((await actions.removeMemberAction("nope")).error).toBe("המשתמש לא נמצא");
  });
});

describe("deleteMembersAction (bulk)", () => {
  it("refuses a selection that includes the owner", async () => {
    world([OWNER_ROW, MEMBER]);
    const res = await actions.deleteMembersAction(["m-owner", "m-mem"]);
    expect(res.error).toBe("לא ניתן להסיר את בעל הצוות");
    expect(h.deleteTeamMembers).not.toHaveBeenCalled();
  });

  it("deletes the rest, revokes their invitations and re-syncs seats", async () => {
    world([OWNER_ROW, MEMBER, INVITEE], ["invitee@example.com"]);
    expect(await actions.deleteMembersAction(["m-mem", "m-inv"])).toEqual({});
    expect(h.deleteTeamMembers).toHaveBeenCalledWith(["m-mem", "m-inv"]);
    expect(filterValue(revokes()[0], "in", "email_lower")).toEqual([
      "member@example.com",
      "invitee@example.com",
    ]);
    expect(h.syncSeatsAction).toHaveBeenCalledTimes(1);
  });
});

describe("createMemberAction", () => {
  const input = {
    fullName: "דנה",
    email: "new@example.com",
    phone: "0501234567",
    avatarUrl: "",
    roleId: null,
    roleName: "",
  };

  it("adds an invitee as pending, not active (the root cause)", async () => {
    world([OWNER_ROW]);
    await actions.createMemberAction(input);
    expect(h.createTeamMember).toHaveBeenCalledWith(input, {
      persistedStatus: "pending",
    });
    expect(h.createInvitationAction).toHaveBeenCalledTimes(1);
  });

  it("adds an email-less directory row as active (no invitation to wait for)", async () => {
    world([OWNER_ROW]);
    await actions.createMemberAction({ ...input, email: "" });
    expect(h.createTeamMember).toHaveBeenCalledWith({ ...input, email: "" }, {});
    expect(h.createInvitationAction).not.toHaveBeenCalled();
  });

  it("adds someone already in the team as active without re-inviting", async () => {
    h.isTeamMemberEmail.mockResolvedValue(true);
    world([OWNER_ROW]);
    await actions.createMemberAction(input);
    expect(h.createTeamMember).toHaveBeenCalledWith(input, {});
    expect(h.createInvitationAction).not.toHaveBeenCalled();
  });
});
