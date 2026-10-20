import { describe, expect, it } from "vitest";
import {
  filterCustomers,
  isPaying,
  monthlyValue,
  resolveHealth,
  resolveStatus,
} from "@/lib/superadmin/queries";
import type { CustomerRow } from "@/lib/superadmin/types";

/**
 * Super Admin §21 (status), §15 (MRR) and §32 (health rules).
 *
 * These three functions decide what every customer-facing number in the
 * console means — which workspaces count as paying, what MRR they contribute,
 * and who shows up as at risk. They are pure, so they are the part of the
 * feature worth pinning down.
 */

const DAY = 86_400_000;
const NOW = Date.parse("2026-08-12T12:00:00.000Z");
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
const ahead = (days: number) => new Date(NOW + days * DAY).toISOString();

type Sub = Parameters<typeof resolveStatus>[0];

function sub(overrides: Partial<NonNullable<Sub>> = {}): NonNullable<Sub> {
  return {
    team_id: "t1",
    purchased_by_user_id: "u1",
    plan_id: "label.growth.monthly",
    cadence: "monthly",
    access_level: "active",
    is_active: true,
    trial_active: false,
    will_renew: true,
    amount: 49.9,
    currency: "ILS",
    expires_at: ahead(20),
    trial_ends_at: null,
    cancelled_at: null,
    created_at: ago(60),
    updated_at: ago(1),
    ...overrides,
  };
}

describe("resolveStatus (§21)", () => {
  it("treats a workspace with no subscription as free", () => {
    expect(resolveStatus(undefined, NOW)).toBe("free");
  });

  it("recognises an active paid subscription", () => {
    expect(resolveStatus(sub(), NOW)).toBe("paying");
  });

  it("recognises a running trial", () => {
    expect(
      resolveStatus(
        sub({ trial_active: true, access_level: "trial", trial_ends_at: ahead(5) }),
        NOW,
      ),
    ).toBe("trial");
  });

  it("reports a cancelled subscription as cancelled, not expired", () => {
    // The distinction matters: an expired row would be invisible to the churn
    // KPI, which is exactly the number cancellations must feed.
    const cancelled = sub({
      will_renew: false,
      cancelled_at: ago(3),
      expires_at: ago(1),
    });
    expect(resolveStatus(cancelled, NOW)).toBe("cancelled");
  });

  it("reports a lapsed subscription that was never cancelled as expired", () => {
    expect(resolveStatus(sub({ expires_at: ago(2) }), NOW)).toBe("expired");
  });

  it("does not count an expired trial as a live trial", () => {
    const stale = sub({
      trial_active: true,
      access_level: "trial",
      trial_ends_at: ago(1),
      expires_at: ago(1),
    });
    expect(resolveStatus(stale, NOW)).toBe("expired");
  });

  it("agrees with isPaying", () => {
    expect(isPaying(sub(), NOW)).toBe(true);
    expect(isPaying(sub({ expires_at: ago(1) }), NOW)).toBe(false);
    expect(isPaying(undefined, NOW)).toBe(false);
  });
});

describe("monthlyValue (§15 MRR)", () => {
  it("counts a monthly plan at face value", () => {
    expect(monthlyValue(sub({ amount: 49.9, cadence: "monthly" }))).toBeCloseTo(
      49.9,
    );
  });

  it("amortises a yearly plan across twelve months", () => {
    // Counting an annual payment at face value would spike MRR on the day of
    // sale and collapse it the next month.
    expect(monthlyValue(sub({ amount: 600, cadence: "yearly" }))).toBe(50);
    expect(monthlyValue(sub({ amount: 600, cadence: "annual" }))).toBe(50);
  });

  it("treats a missing amount as zero rather than NaN", () => {
    expect(monthlyValue(sub({ amount: null }))).toBe(0);
  });
});

describe("resolveHealth (§32)", () => {
  const base = {
    status: "paying" as const,
    registeredAt: ago(120),
    trialEndsAt: null,
    now: NOW,
  };

  it("calls a recently-active paying customer healthy", () => {
    expect(
      resolveHealth({
        ...base,
        lastActivityAt: ago(1),
        activatedAt: ago(100),
      }),
    ).toEqual({ health: "healthy", reason: "" });
  });

  it("flags a workspace that never performed a meaningful action", () => {
    expect(
      resolveHealth({
        ...base,
        status: "trial",
        lastActivityAt: null,
        activatedAt: null,
      }),
    ).toEqual({ health: "at_risk", reason: "never_activated" });
  });

  it("gives a brand-new workspace a grace period before flagging it", () => {
    // Signing up an hour ago is not a churn signal.
    const fresh = resolveHealth({
      ...base,
      status: "trial",
      registeredAt: ago(1),
      lastActivityAt: null,
      activatedAt: null,
    });
    expect(fresh.reason).not.toBe("never_activated");
  });

  it("flags a trial ending soon with no recent activity", () => {
    expect(
      resolveHealth({
        ...base,
        status: "trial",
        trialEndsAt: ahead(3),
        lastActivityAt: ago(9),
        activatedAt: ago(20),
      }),
    ).toEqual({ health: "at_risk", reason: "trial_at_risk" });
  });

  it("does not flag a trial that is active, even if it ends soon", () => {
    expect(
      resolveHealth({
        ...base,
        status: "trial",
        trialEndsAt: ahead(2),
        lastActivityAt: ago(1),
        activatedAt: ago(20),
      }).health,
    ).toBe("healthy");
  });

  it("flags a paying customer silent for two weeks", () => {
    expect(
      resolveHealth({
        ...base,
        lastActivityAt: ago(20),
        activatedAt: ago(100),
      }),
    ).toEqual({ health: "at_risk", reason: "paying_at_risk" });
  });

  it("prefers the 30-day inactive reason over the 14-day paying one", () => {
    // Both rules match at 40 days; the more severe, more general one should
    // win so the reason column says something actionable.
    expect(
      resolveHealth({
        ...base,
        lastActivityAt: ago(40),
        activatedAt: ago(100),
      }),
    ).toEqual({ health: "at_risk", reason: "inactive" });
  });

  it("marks a week of silence as needing attention, not at risk", () => {
    expect(
      resolveHealth({
        ...base,
        lastActivityAt: ago(9),
        activatedAt: ago(100),
      }),
    ).toEqual({ health: "attention", reason: "" });
  });
});

describe("filterCustomers (§21 / §35)", () => {
  const row = (over: Partial<CustomerRow>): CustomerRow => ({
    teamId: "t1",
    companyName: "חברת בדיקה",
    ownerUserId: "u1",
    ownerName: "דנה כהן",
    ownerEmail: "dana@example.com",
    ownerPhone: "+972501234567",
    userCount: 3,
    plan: "label.growth.monthly",
    status: "paying",
    workspaceStatus: "active",
    registeredAt: ago(100),
    trialEndsAt: null,
    subscriptionStartedAt: ago(90),
    cancelledAt: null,
    lastActivityAt: ago(1),
    contactsCount: 42,
    aiUsed: true,
    whatsappConnected: true,
    health: "healthy",
    riskReason: "",
    amount: 49.9,
    currency: "ILS",
    isTest: false,
    testOverride: null,
    ...over,
  });

  const rows = [
    row({ teamId: "a" }),
    row({
      teamId: "b",
      companyName: "אחרת בעמ",
      ownerName: "משה לוי",
      ownerEmail: "moshe@other.co.il",
      status: "trial",
      aiUsed: false,
      whatsappConnected: false,
      userCount: 1,
      lastActivityAt: ago(20),
      health: "at_risk",
    }),
  ];

  it("filters by status", () => {
    expect(filterCustomers(rows, { status: ["trial"] }, NOW).map((r) => r.teamId)).toEqual(
      ["b"],
    );
  });

  it("filters by inactivity window", () => {
    expect(
      filterCustomers(rows, { activity: "inactive14" }, NOW).map((r) => r.teamId),
    ).toEqual(["b"]);
    expect(filterCustomers(rows, { activity: "today" }, NOW).map((r) => r.teamId)).toEqual(
      ["a"],
    );
  });

  it("filters by WhatsApp and AI", () => {
    expect(
      filterCustomers(rows, { whatsapp: "not_connected" }, NOW).map((r) => r.teamId),
    ).toEqual(["b"]);
    expect(filterCustomers(rows, { ai: "yes" }, NOW).map((r) => r.teamId)).toEqual(["a"]);
  });

  it("searches across company, owner, email, phone and ids (§35)", () => {
    expect(filterCustomers(rows, { search: "other.co.il" }, NOW).map((r) => r.teamId))
      .toEqual(["b"]);
    expect(filterCustomers(rows, { search: "דנה" }, NOW).map((r) => r.teamId)).toEqual([
      "a",
    ]);
    expect(filterCustomers(rows, { search: "972501234567" }, NOW)).toHaveLength(2);
  });

  it("treats a workspace that has never been active as infinitely inactive", () => {
    const never = [row({ teamId: "c", lastActivityAt: null })];
    expect(filterCustomers(never, { activity: "inactive30" }, NOW)).toHaveLength(1);
    expect(filterCustomers(never, { activity: "last7" }, NOW)).toHaveLength(0);
  });

  it("combines filters conjunctively", () => {
    expect(
      filterCustomers(rows, { status: ["trial"], ai: "yes" }, NOW),
    ).toHaveLength(0);
  });
});
