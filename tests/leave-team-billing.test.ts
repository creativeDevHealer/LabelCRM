import { afterEach, describe, expect, it, vi } from "vitest";
import { seatProrationBehavior } from "@/lib/stripe/subscription";

// Client decision 2026-10-22 §3: leaving or being removed lowers the seat
// count from the next renewal (monthly or yearly), with no refund now.
// Adding a user still charges the rest of the current period.

describe("seatProrationBehavior", () => {
  it("charges the remaining period when seats are added", () => {
    expect(seatProrationBehavior(1, 2)).toBe("create_prorations");
    expect(seatProrationBehavior(0, 3)).toBe("create_prorations");
  });
  it("never credits removed seats — they drop off at the next renewal", () => {
    expect(seatProrationBehavior(3, 2)).toBe("none");
    expect(seatProrationBehavior(1, 0)).toBe("none");
  });
});

describe("leaveTeamAction", () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock("@/lib/supabase/server");
    vi.doUnmock("@/lib/supabase/admin");
    vi.doUnmock("@/lib/db/teams");
    vi.doUnmock("@/lib/billing/seat-sync");
    vi.doUnmock("next/headers");
    vi.doUnmock("next/cache");
  });

  function setup(opts: { otherMembership: boolean }) {
    const rosterUpdates: unknown[] = [];
    const resync = vi.fn();
    const removeMembership = vi.fn(async () => ({}));
    // Minimal chainable query: every filter returns itself; terminal reads
    // resolve to the canned rows below.
    const table = (name: string) => {
      const q: Record<string, unknown> = {};
      const self = () => q;
      Object.assign(q, {
        select: self,
        eq: self,
        in: self,
        limit: async () => ({
          data: name === "team_memberships" && opts.otherMembership ? [{ id: "m" }] : [],
        }),
        maybeSingle: async () => ({ data: { owner_user_id: "owner" } }),
        update: (patch: unknown) => {
          rosterUpdates.push({ table: name, patch });
          return q;
        },
        then: (r: (v: unknown) => void) => r({ data: [{ id: "t1" }, { id: "t2" }] }),
      });
      return q;
    };
    vi.doMock("@/lib/supabase/server", () => ({
      createClient: async () => ({
        auth: { getClaims: async () => ({ data: { claims: { sub: "member" } } }) },
        from: table,
      }),
    }));
    vi.doMock("@/lib/supabase/admin", () => ({ tryCreateAdminClient: () => ({ from: table }) }));
    vi.doMock("@/lib/db/teams", async (orig) => ({
      ...(await orig<object>()),
      removeMembership,
    }));
    vi.doMock("@/lib/billing/seat-sync", () => ({ reconcileTeamSeatsBestEffort: resync }));
    vi.doMock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, delete: () => {} }) }));
    vi.doMock("next/cache", () => ({ revalidatePath: () => {} }));
    return { rosterUpdates, resync, removeMembership };
  }

  it("leaving works like being removed: roster row suspended, seats re-synced", async () => {
    const { rosterUpdates, resync, removeMembership } = setup({ otherMembership: false });
    const { leaveTeamAction } = await import("@/app/dashboard/teams/actions");
    expect(await leaveTeamAction("t1")).toEqual({});
    expect(removeMembership).toHaveBeenCalledWith({ teamId: "t1", userId: "member" });
    expect(rosterUpdates).toEqual([
      { table: "team_members", patch: expect.objectContaining({ status: "suspended" }) },
    ]);
    expect(resync).toHaveBeenCalledWith("t1");
  });

  it("someone still in another of the owner's teams stays a billable user", async () => {
    const { rosterUpdates, resync } = setup({ otherMembership: true });
    const { leaveTeamAction } = await import("@/app/dashboard/teams/actions");
    await leaveTeamAction("t1");
    expect(rosterUpdates).toEqual([]);
    expect(resync).toHaveBeenCalledWith("t1");
  });
});
