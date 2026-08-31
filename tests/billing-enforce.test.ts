import { describe, it, expect, vi, beforeEach } from "vitest";
import type { BillingSubscription } from "@/lib/db/billing-types";

const getCurrentSubscription = vi.fn();
const trialAvailable = vi.fn();
const isTranzilaConfigured = vi.fn();
const getCurrentGrace = vi.fn();
const consumeGraceAction = vi.fn();

vi.mock("@/lib/db/billing", () => ({
  getCurrentSubscription: () => getCurrentSubscription(),
  trialAvailable: () => trialAvailable(),
}));
vi.mock("@/lib/tranzila/client", () => ({
  isTranzilaConfigured: () => isTranzilaConfigured(),
}));
// Real grace lookups reach for cookies() and blow up outside a request scope.
// This suite covers the subscription path only — the grant path has its own
// suite in billing-grace.test.ts — so stub it to "no grant, nothing to spend".
vi.mock("@/lib/billing/grace", () => ({
  getCurrentGrace: () => getCurrentGrace(),
  consumeGraceAction: () => consumeGraceAction(),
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
  getCurrentGrace.mockResolvedValue(null);
  consumeGraceAction.mockResolvedValue(false);
});

describe("billingEnforced", () => {
  it("is off unless the flag is set AND a payment provider is configured", () => {
    isTranzilaConfigured.mockReturnValue(true);
    expect(billingEnforced()).toBe(false); // flag unset

    process.env.BILLING_ENFORCE = "true";
    isTranzilaConfigured.mockReturnValue(false);
    expect(billingEnforced()).toBe(false); // not configured

    isTranzilaConfigured.mockReturnValue(true);
    expect(billingEnforced()).toBe(true);
  });

  it("follows the ACTIVE provider, not Tranzila specifically", () => {
    // QA 31/08 §11 — this was a live trap. The check used to be
    // `isTranzilaConfigured()` alone, from when Tranzila was the only
    // provider. §1.4 moves new subscriptions to Stripe, so the first deploy
    // running Stripe without Tranzila keys would have silently switched the
    // paywall OFF for every customer — and the paywall is precisely what makes
    // "1 team = 1 subscription" mean anything.
    process.env.BILLING_ENFORCE = "true";
    process.env.PAYMENT_PROVIDER = "stripe";
    isTranzilaConfigured.mockReturnValue(false);

    process.env.STRIPE_SECRET_KEY = "";
    expect(billingEnforced()).toBe(false); // Stripe chosen but unkeyed

    process.env.STRIPE_SECRET_KEY = "sk_test_x";
    expect(billingEnforced()).toBe(true); // keyed — enforce, Tranzila absent

    delete process.env.PAYMENT_PROVIDER;
    delete process.env.STRIPE_SECRET_KEY;
  });
});

describe("resolveBillingGate", () => {
  it("grants access without a DB read when enforcement is off", async () => {
    isTranzilaConfigured.mockReturnValue(true); // flag unset -> not enforced
    const gate = await resolveBillingGate();
    expect(gate).toEqual({
      enforced: false,
      hasAccess: true,
      subscription: null,
      canStartTrial: false,
      grace: null,
    });
    expect(getCurrentSubscription).not.toHaveBeenCalled();
    expect(trialAvailable).not.toHaveBeenCalled();
    expect(getCurrentGrace).not.toHaveBeenCalled();
  });

  it("reflects the subscription when enforced", async () => {
    process.env.BILLING_ENFORCE = "true";
    isTranzilaConfigured.mockReturnValue(true);
    getCurrentSubscription.mockResolvedValue(activeSub());
    const gate = await resolveBillingGate();
    expect(gate.enforced).toBe(true);
    expect(gate.hasAccess).toBe(true);
  });

  it("never offers a trial to someone who already has access", async () => {
    process.env.BILLING_ENFORCE = "true";
    isTranzilaConfigured.mockReturnValue(true);
    getCurrentSubscription.mockResolvedValue(activeSub());
    const gate = await resolveBillingGate();
    expect(gate.canStartTrial).toBe(false);
    // Not even asked — an active subscriber can't be shown a trial offer.
    expect(trialAvailable).not.toHaveBeenCalled();
  });

  it("offers a trial in an unpaid team when the person still has theirs", async () => {
    // The invited-member case: they joined someone else's paid team, never saw
    // the onboarding plan step, and have now switched into a team of their own.
    process.env.BILLING_ENFORCE = "true";
    isTranzilaConfigured.mockReturnValue(true);
    getCurrentSubscription.mockResolvedValue(null);
    trialAvailable.mockResolvedValue(true);
    const gate = await resolveBillingGate();
    expect(gate.hasAccess).toBe(false);
    expect(gate.canStartTrial).toBe(true);
  });

  it("shows paid plans only once the trial has been consumed", async () => {
    process.env.BILLING_ENFORCE = "true";
    isTranzilaConfigured.mockReturnValue(true);
    getCurrentSubscription.mockResolvedValue(null);
    trialAvailable.mockResolvedValue(false);
    const gate = await resolveBillingGate();
    expect(gate.hasAccess).toBe(false);
    expect(gate.canStartTrial).toBe(false);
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
