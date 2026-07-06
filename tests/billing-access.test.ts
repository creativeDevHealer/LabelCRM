import { describe, it, expect } from "vitest";
import {
  subscriptionGrantsAccess,
  type BillingSubscription,
} from "@/lib/db/billing-types";

function sub(overrides: Partial<BillingSubscription>): BillingSubscription {
  return {
    planId: "growth",
    cadence: "monthly",
    accessLevel: "active",
    isActive: true,
    trialActive: false,
    willRenew: true,
    periodType: "monthly",
    amount: 49.9,
    currency: "ILS",
    expiresAt: null,
    trialEndsAt: null,
    lastTransactionIndex: null,
    cardLast4: null,
    cardBrand: null,
    ...overrides,
  };
}

describe("subscriptionGrantsAccess", () => {
  it("denies when null", () => {
    expect(subscriptionGrantsAccess(null)).toBe(false);
  });

  it("grants for an active subscription with no expiry", () => {
    expect(subscriptionGrantsAccess(sub({}))).toBe(true);
  });

  it("grants during a trial that hasn't ended", () => {
    const future = new Date(Date.now() + 5 * 86400000).toISOString();
    expect(
      subscriptionGrantsAccess(
        sub({ accessLevel: "trial", trialActive: true, expiresAt: future }),
      ),
    ).toBe(true);
  });

  it("denies when expired", () => {
    const past = new Date(Date.now() - 86400000).toISOString();
    expect(subscriptionGrantsAccess(sub({ expiresAt: past }))).toBe(false);
  });

  it("denies when inactive", () => {
    expect(
      subscriptionGrantsAccess(
        sub({ accessLevel: "inactive", isActive: false }),
      ),
    ).toBe(false);
  });
});
