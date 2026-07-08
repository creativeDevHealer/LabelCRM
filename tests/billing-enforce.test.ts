import { describe, it, expect, vi, beforeEach } from "vitest";
import type { BillingSubscription } from "@/lib/db/billing-types";

const getCurrentSubscription = vi.fn();
const isTranzilaConfigured = vi.fn();

vi.mock("@/lib/db/billing", () => ({
  getCurrentSubscription: () => getCurrentSubscription(),
}));
vi.mock("@/lib/tranzila/client", () => ({
  isTranzilaConfigured: () => isTranzilaConfigured(),
}));

import {
  billingEnforced,
  billingGateError,
  resolveBillingGate,
  BILLING_REQUIRED_MESSAGE,
} from "@/lib/billing/access";

function activeSub(overrides: Partial<BillingSubscription> = {}): BillingSubscription {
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

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.BILLING_ENFORCE;
});

describe("billingEnforced", () => {
  it("is off unless the flag is set AND Tranzila is configured", () => {
    isTranzilaConfigured.mockReturnValue(true);
    expect(billingEnforced()).toBe(false); // flag unset

    process.env.BILLING_ENFORCE = "true";
    isTranzilaConfigured.mockReturnValue(false);
    expect(billingEnforced()).toBe(false); // not configured

    isTranzilaConfigured.mockReturnValue(true);
    expect(billingEnforced()).toBe(true);
  });
});

describe("resolveBillingGate", () => {
  it("grants access without a DB read when enforcement is off", async () => {
    isTranzilaConfigured.mockReturnValue(true); // flag unset -> not enforced
    const gate = await resolveBillingGate();
    expect(gate).toEqual({ enforced: false, hasAccess: true, subscription: null });
    expect(getCurrentSubscription).not.toHaveBeenCalled();
  });

  it("reflects the subscription when enforced", async () => {
    process.env.BILLING_ENFORCE = "true";
    isTranzilaConfigured.mockReturnValue(true);
    getCurrentSubscription.mockResolvedValue(activeSub());
    const gate = await resolveBillingGate();
    expect(gate.enforced).toBe(true);
    expect(gate.hasAccess).toBe(true);
  });
});

describe("billingGateError", () => {
  it("returns null when enforcement is off", async () => {
    isTranzilaConfigured.mockReturnValue(true);
    expect(await billingGateError()).toBeNull();
    expect(getCurrentSubscription).not.toHaveBeenCalled();
  });

  it("returns null for an active subscriber", async () => {
    process.env.BILLING_ENFORCE = "true";
    isTranzilaConfigured.mockReturnValue(true);
    getCurrentSubscription.mockResolvedValue(activeSub());
    expect(await billingGateError()).toBeNull();
  });

  it("returns the gate message when access has lapsed", async () => {
    process.env.BILLING_ENFORCE = "true";
    isTranzilaConfigured.mockReturnValue(true);
    getCurrentSubscription.mockResolvedValue(
      activeSub({ isActive: false, accessLevel: "inactive" }),
    );
    expect(await billingGateError()).toBe(BILLING_REQUIRED_MESSAGE);
  });

  it("returns the gate message when there is no subscription", async () => {
    process.env.BILLING_ENFORCE = "true";
    isTranzilaConfigured.mockReturnValue(true);
    getCurrentSubscription.mockResolvedValue(null);
    expect(await billingGateError()).toBe(BILLING_REQUIRED_MESSAGE);
  });
});
