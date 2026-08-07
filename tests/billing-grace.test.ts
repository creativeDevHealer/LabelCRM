import { describe, it, expect, vi, beforeEach } from "vitest";
import type { BillingGrace, BillingSubscription } from "@/lib/db/billing-types";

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
vi.mock("@/lib/billing/grace", () => ({
  getCurrentGrace: () => getCurrentGrace(),
  consumeGraceAction: () => consumeGraceAction(),
}));

import {
  billingGateError,
  billingReadGateError,
  resolveBillingGate,
  BILLING_REQUIRED_MESSAGE,
  BILLING_GRACE_SPENT_MESSAGE,
} from "@/lib/billing/access";
import { graceRemaining } from "@/lib/db/billing-types";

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

function grace(overrides: Partial<BillingGrace> = {}): BillingGrace {
  return {
    actionsUsed: 4,
    actionLimit: 30,
    importedContacts: 812,
    grantedAt: "2026-08-06T09:00:00Z",
    expiresAt: "2026-08-20T09:00:00Z",
    exhaustedAt: null,
    active: true,
    ...overrides,
  };
}

/** The spent state as the database reports it: tombstoned and inactive. */
function spentGrace(): BillingGrace {
  return grace({
    actionsUsed: 30,
    exhaustedAt: "2026-08-07T12:00:00Z",
    active: false,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.BILLING_ENFORCE;
  process.env.BILLING_ENFORCE = "true";
  isTranzilaConfigured.mockReturnValue(true);
  getCurrentSubscription.mockResolvedValue(null);
  getCurrentGrace.mockResolvedValue(null);
  consumeGraceAction.mockResolvedValue(false);
  trialAvailable.mockResolvedValue(true);
});

describe("graceRemaining", () => {
  it("counts down to zero and never below", () => {
    expect(graceRemaining(grace({ actionsUsed: 4, actionLimit: 30 }))).toBe(26);
    expect(graceRemaining(grace({ actionsUsed: 31, actionLimit: 30 }))).toBe(0);
    expect(graceRemaining(null)).toBe(0);
  });
});

describe("resolveBillingGate with a grace grant", () => {
  it("grants access on a live grant with no subscription", async () => {
    getCurrentGrace.mockResolvedValue(grace());
    const gate = await resolveBillingGate();
    expect(gate.hasAccess).toBe(true);
    expect(gate.grace?.active).toBe(true);
    // No paywall is rendered, so there is nothing to offer a trial on.
    expect(gate.canStartTrial).toBe(false);
  });

  it("blocks once the grant is spent, and still offers the untouched trial", async () => {
    getCurrentGrace.mockResolvedValue(spentGrace());
    const gate = await resolveBillingGate();
    expect(gate.hasAccess).toBe(false);
    // Skipping payment was never the trial — it must survive the grant.
    expect(gate.canStartTrial).toBe(true);
    expect(gate.grace?.exhaustedAt).not.toBeNull();
  });

  it("never queries the grant when a subscription already grants access", async () => {
    getCurrentSubscription.mockResolvedValue(activeSub());
    const gate = await resolveBillingGate();
    expect(gate.hasAccess).toBe(true);
    expect(getCurrentGrace).not.toHaveBeenCalled();
  });

  it("reports no grant for a team that never took one", async () => {
    const gate = await resolveBillingGate();
    expect(gate.hasAccess).toBe(false);
    expect(gate.grace).toBeNull();
  });

  it("skips both lookups entirely when enforcement is off", async () => {
    delete process.env.BILLING_ENFORCE;
    const gate = await resolveBillingGate();
    expect(gate).toEqual({
      enforced: false,
      hasAccess: true,
      subscription: null,
      canStartTrial: false,
      grace: null,
    });
    expect(getCurrentGrace).not.toHaveBeenCalled();
  });
});

describe("billingGateError — metering", () => {
  it("spends one action per write and lets it through", async () => {
    consumeGraceAction.mockResolvedValue(true);
    expect(await billingGateError()).toBeNull();
    expect(consumeGraceAction).toHaveBeenCalledTimes(1);
  });

  it("blocks with the grace-specific message once the budget is gone", async () => {
    consumeGraceAction.mockResolvedValue(false);
    getCurrentGrace.mockResolvedValue(spentGrace());
    expect(await billingGateError()).toBe(BILLING_GRACE_SPENT_MESSAGE);
  });

  it("uses the generic message for a team that never had a grant", async () => {
    consumeGraceAction.mockResolvedValue(false);
    getCurrentGrace.mockResolvedValue(null);
    expect(await billingGateError()).toBe(BILLING_REQUIRED_MESSAGE);
  });

  it("does not meter a paying subscriber", async () => {
    getCurrentSubscription.mockResolvedValue(activeSub());
    expect(await billingGateError()).toBeNull();
    expect(consumeGraceAction).not.toHaveBeenCalled();
  });

  it("does not meter when enforcement is off", async () => {
    delete process.env.BILLING_ENFORCE;
    expect(await billingGateError()).toBeNull();
    expect(consumeGraceAction).not.toHaveBeenCalled();
  });

  it("allows housekeeping writes without spending an action", async () => {
    getCurrentGrace.mockResolvedValue(grace());
    expect(await billingGateError({ meter: false })).toBeNull();
    expect(consumeGraceAction).not.toHaveBeenCalled();
  });

  it("still blocks housekeeping writes once the grant is spent", async () => {
    getCurrentGrace.mockResolvedValue(spentGrace());
    expect(await billingGateError({ meter: false })).toBe(
      BILLING_GRACE_SPENT_MESSAGE,
    );
    expect(consumeGraceAction).not.toHaveBeenCalled();
  });
});

describe("billingReadGateError — reads are free", () => {
  it("allows reads under a live grant without spending an action", async () => {
    getCurrentGrace.mockResolvedValue(grace());
    expect(await billingReadGateError()).toBeNull();
    // This is the whole point of splitting the two gates: browsing the CRM
    // must not consume the budget the user was promised for real work.
    expect(consumeGraceAction).not.toHaveBeenCalled();
  });

  it("blocks reads once the grant is spent", async () => {
    getCurrentGrace.mockResolvedValue(spentGrace());
    expect(await billingReadGateError()).toBe(BILLING_GRACE_SPENT_MESSAGE);
  });

  it("blocks reads for a team with no subscription and no grant", async () => {
    expect(await billingReadGateError()).toBe(BILLING_REQUIRED_MESSAGE);
  });
});
