import { describe, expect, it } from "vitest";
import {
  countBillableRoster,
  seatBreakdown,
  teamActiveSeats,
  type SeatRosterRow,
} from "@/lib/entitlements/seats";
import {
  SEAT_PRICING_NOTE,
  formatBreakdownAmount,
  seatPricingNote,
} from "@/lib/db/settings-types";
import { fakeSupabase, filterValue } from "./helpers/fake-supabase";

/**
 * BUG-005 — invitees who have not accepted were billed as active users.
 *
 * The rule: a roster row bills only when it is `active` AND it is not an
 * unlinked row whose email still has an outstanding invitation.
 */

const owner: SeatRosterRow = {
  email: "owner@example.com",
  status: "active",
  user_id: null, // older workspaces seeded the owner row without a link
};
const member: SeatRosterRow = {
  email: "member@example.com",
  status: "active",
  user_id: "u-member",
};

describe("countBillableRoster", () => {
  it("does not bill a pending invitee", () => {
    const rows: SeatRosterRow[] = [
      owner,
      member,
      { email: "invitee@example.com", status: "pending", user_id: null },
    ];
    expect(countBillableRoster(rows, new Set(["invitee@example.com"]))).toBe(2);
  });

  it("does not bill a legacy invitee stored as active before the fix", () => {
    const rows: SeatRosterRow[] = [
      owner,
      { email: "Invitee@Example.com", status: "active", user_id: null },
    ];
    // Case-insensitive: roster emails are stored as typed, invitations
    // lowercased.
    expect(countBillableRoster(rows, new Set(["invitee@example.com"]))).toBe(1);
  });

  it("bills an accepted member even if another invitation is outstanding", () => {
    // Linked to an account = they joined (e.g. a second team of the same
    // owner invited them too).
    expect(
      countBillableRoster([owner, member], new Set(["member@example.com"])),
    ).toBe(2);
  });

  it("still bills unlinked rows that have no outstanding invitation", () => {
    // The owner's own row, and directory rows that predate invitations.
    expect(countBillableRoster([owner], new Set())).toBe(1);
  });

  it("never bills inactive / suspended / on-hold rows", () => {
    const rows: SeatRosterRow[] = [
      owner,
      { email: "a@x.com", status: "suspended", user_id: "a" },
      { email: "b@x.com", status: "on_hold", user_id: "b" },
      { email: "c@x.com", status: "inactive", user_id: "c" },
    ];
    expect(countBillableRoster(rows, new Set())).toBe(1);
  });
});

describe("teamActiveSeats", () => {
  it("excludes invitees with an outstanding invitation", async () => {
    const { client, calls } = fakeSupabase((call) => {
      if (call.table === "teams" && call.terminal === "maybeSingle") {
        return { data: { owner_user_id: "owner-1" } };
      }
      if (call.table === "teams") return { data: [{ id: "t1" }, { id: "t2" }] };
      if (call.table === "team_members") {
        return {
          data: [
            owner,
            member,
            { email: "legacy@example.com", status: "active", user_id: null },
          ],
        };
      }
      if (call.table === "team_invitations") {
        return { data: [{ email: "legacy@example.com" }] };
      }
      return { data: null };
    });
    // The admin client type is far wider than what the count touches.
    const seats = await teamActiveSeats(client as never, "t1");
    expect(seats).toBe(2);

    // Outstanding = not accepted, not revoked, across every team the owner
    // owns (the roster is per owner).
    const inv = calls.find((c) => c.table === "team_invitations")!;
    expect(filterValue(inv, "in", "team_id")).toEqual(["t1", "t2"]);
    expect(filterValue(inv, "is", "accepted_at")).toBeNull();
    expect(filterValue(inv, "is", "revoked_at")).toBeNull();
  });

  it("clamps to the included seat when the roster read fails", async () => {
    const { client } = fakeSupabase((call) => {
      if (call.table === "teams" && call.terminal === "maybeSingle") {
        return { data: { owner_user_id: "owner-1" } };
      }
      if (call.table === "team_members") return { error: { message: "boom" } };
      return { data: [] };
    });
    expect(await teamActiveSeats(client as never, "t1")).toBe(1);
  });
});

describe("pricing breakdown shows numbers that add up", () => {
  it("prints the yearly seat price to the agora, not rounded to 209", () => {
    const b = seatBreakdown("growth", "yearly", 3);
    expect(b.seatPrice).toBe(208.8);
    expect(formatBreakdownAmount(b.seatPrice)).toBe("208.80");
    // What the customer sees: "2 × 208.80 ₪ = 417.60 ₪".
    expect(formatBreakdownAmount(b.seatAmount)).toBe("417.60");
    expect(
      Number(formatBreakdownAmount(b.seatPrice)) * b.extraSeats,
    ).toBeCloseTo(Number(formatBreakdownAmount(b.seatAmount)), 2);
  });

  it("every displayed line multiplies and sums exactly, both cadences", () => {
    for (const cadence of ["monthly", "yearly"] as const) {
      for (const plan of ["basic", "growth", "advanced"]) {
        for (const seats of [2, 3, 7, 12]) {
          const b = seatBreakdown(plan, cadence, seats);
          const shown = (n: number) => Math.round(Number(formatBreakdownAmount(n)) * 100);
          expect(shown(b.seatPrice) * b.extraSeats).toBe(shown(b.seatAmount));
          expect(shown(b.planAmount) + shown(b.seatAmount)).toBe(shown(b.total));
        }
      }
    }
  });

  it("keeps whole amounts bare", () => {
    expect(formatBreakdownAmount(29)).toBe("29");
    expect(formatBreakdownAmount(187)).toBe("187");
  });

  it("quotes the seat price in the subscriber's own cadence", () => {
    expect(seatPricingNote("monthly", 29)).toBe(SEAT_PRICING_NOTE);
    expect(seatPricingNote("yearly", 208.8)).toBe(
      "+ ₪208.80 לשנה לכל משתמש פעיל נוסף",
    );
  });
});
