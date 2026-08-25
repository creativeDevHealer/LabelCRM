import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type Stripe from "stripe";

/**
 * Dev Corrections §1.6 — the Stripe subscription must reflect the selected
 * plan, the number of active seats, and changes to that number.
 *
 * `readSubscription` and `subscriptionLineItems` are pure, so they can be
 * tested directly. The SDK client is stubbed because importing the module
 * pulls it in, but nothing here calls the network.
 */

vi.mock("@/lib/stripe/client", () => ({
  getStripe: () => {
    throw new Error("network calls are not exercised in this test");
  },
  stripeErrorMessage: () => "",
}));

const {
  readSubscription,
  subscriptionLineItems,
} = await import("@/lib/stripe/subscription");

const ENV_KEYS = [
  "STRIPE_PRICE_GROWTH_MONTHLY",
  "STRIPE_PRICE_SEAT_MONTHLY",
] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

/* ------------------------------------------------------------------ */

describe("line items (§1.6, §12)", () => {
  it("omits the seat item for a workspace of one", () => {
    // A solo customer's invoice must not carry a "0 × ₪29" line.
    const items = subscriptionLineItems("growth", "monthly", 1);
    expect(items).toHaveLength(1);
    expect(items[0].quantity).toBe(1);
  });

  it("adds a seat item priced per EXTRA user", () => {
    // 3 active users → plan × 1 + seats × 2 (the first is included).
    const items = subscriptionLineItems("growth", "monthly", 3);
    expect(items).toHaveLength(2);
    expect(items[0].quantity).toBe(1);
    expect(items[1].quantity).toBe(2);
  });

  it("builds inline prices in agorot when no price book is configured", () => {
    const [plan, seat] = subscriptionLineItems("growth", "monthly", 2);
    // ₪129 and ₪29, in the currency's minor unit.
    expect(plan.price_data?.unit_amount).toBe(12900);
    expect(seat!.price_data?.unit_amount).toBe(2900);
    expect(plan.price_data?.currency).toBe("ils");
    expect(plan.price_data?.recurring?.interval).toBe("month");
  });

  it("prefers a configured Price id over an inline price", () => {
    process.env.STRIPE_PRICE_GROWTH_MONTHLY = "price_growth_test";
    process.env.STRIPE_PRICE_SEAT_MONTHLY = "price_seat_test";
    const [plan, seat] = subscriptionLineItems("growth", "monthly", 4);
    expect(plan.price).toBe("price_growth_test");
    expect(plan.price_data).toBeUndefined();
    expect(seat!.price).toBe("price_seat_test");
    expect(seat!.quantity).toBe(3);
  });

  it("uses a yearly interval for the yearly cadence", () => {
    const [plan] = subscriptionLineItems("advanced", "yearly", 1);
    expect(plan.price_data?.recurring?.interval).toBe("year");
  });
});

/* ------------------------------------------------------------------ */

/** Minimal Stripe subscription shaped like the ones the webhook receives. */
function fakeSub(over: Partial<Record<string, unknown>> = {}): Stripe.Subscription {
  const base = {
    id: "sub_123",
    customer: "cus_123",
    status: "active",
    cancel_at_period_end: false,
    trial_end: null,
    current_period_end: 1800000000,
    metadata: { plan_id: "growth", cadence: "monthly", team_id: "t1", user_id: "u1" },
    default_payment_method: null,
    items: {
      data: [
        { id: "si_plan", quantity: 1, price: { unit_amount: 12900 } },
        { id: "si_seat", quantity: 2, price: { unit_amount: 2900 } },
      ],
    },
    ...over,
  };
  return base as unknown as Stripe.Subscription;
}

describe("reading a subscription back (§1.6)", () => {
  it("derives seats from the seat item's quantity", () => {
    // 2 extra seats + the included one = 3 active users.
    expect(readSubscription(fakeSub()).seats).toBe(3);
  });

  it("identifies the seat item regardless of Stripe's item order", () => {
    // Stripe does not guarantee `items.data` order. Taking data[0] as the plan
    // reported 2 seats here instead of 3 — and would have bumped the quantity
    // on the PLAN item during a seat sync.
    const reversed = fakeSub({
      items: {
        data: [
          { id: "si_seat", quantity: 2, price: { unit_amount: 2900 } },
          { id: "si_plan", quantity: 1, price: { unit_amount: 12900 } },
        ],
      },
    });
    expect(readSubscription(reversed).seats).toBe(3);
    expect(readSubscription(reversed).amount).toBe(187);
  });

  it("uses the configured seat Price id when a price book is in use", () => {
    process.env.STRIPE_PRICE_SEAT_MONTHLY = "price_seat_test";
    const sub = fakeSub({
      items: {
        data: [
          // Amounts deliberately inverted, so only the price id can decide.
          {
            id: "si_a",
            quantity: 4,
            price: { id: "price_seat_test", unit_amount: 90000 },
          },
          {
            id: "si_b",
            quantity: 1,
            price: { id: "price_plan_test", unit_amount: 100 },
          },
        ],
      },
    });
    expect(readSubscription(sub).seats).toBe(5);
  });

  it("reports one seat when the seat item has been removed", () => {
    const sub = fakeSub({
      items: { data: [{ id: "si_plan", quantity: 1, price: { unit_amount: 12900 } }] },
    });
    expect(readSubscription(sub).seats).toBe(1);
  });

  it("totals the recurring amount across both items (§12)", () => {
    // ₪129 + 2 × ₪29 = ₪187 — the spec's worked example, as Stripe sees it.
    expect(readSubscription(fakeSub()).amount).toBe(187);
  });

  it("takes plan and cadence from metadata, not from price ids", () => {
    // Inline `price_data` mints an anonymous price per checkout, so the id
    // carries no plan information; metadata is the only channel that works in
    // both pricing modes.
    const state = readSubscription(
      fakeSub({ metadata: { plan_id: "advanced", cadence: "yearly" } }),
    );
    expect(state.planId).toBe("advanced");
    expect(state.cadence).toBe("yearly");
  });

  it("defaults cadence to monthly when metadata is missing", () => {
    const state = readSubscription(fakeSub({ metadata: {} }));
    expect(state.cadence).toBe("monthly");
  });
});

describe("status mapping", () => {
  it("keeps access while Stripe is still retrying the card", () => {
    // past_due / unpaid mean dunning is in progress. Cutting access off on the
    // first failed charge would undo the grace the legacy flow gives.
    for (const status of ["active", "past_due", "unpaid"]) {
      const state = readSubscription(fakeSub({ status }));
      expect(state.isActive, status).toBe(true);
      expect(state.accessLevel, status).toBe("active");
    }
  });

  it("treats trialing as trial access", () => {
    const state = readSubscription(
      fakeSub({ status: "trialing", trial_end: 1800000000 }),
    );
    expect(state.accessLevel).toBe("trial");
    expect(state.trialActive).toBe(true);
    expect(state.isActive).toBe(true);
  });

  it("revokes access once Stripe gives up", () => {
    for (const status of ["canceled", "incomplete_expired", "paused"]) {
      const state = readSubscription(fakeSub({ status }));
      expect(state.isActive, status).toBe(false);
      expect(state.accessLevel, status).toBe("inactive");
    }
  });

  it("keeps access but stops renewal for a pending cancellation (§13)", () => {
    // §13 — the customer paid for the period they are in and keeps it.
    const state = readSubscription(fakeSub({ cancel_at_period_end: true }));
    expect(state.isActive).toBe(true);
    expect(state.willRenew).toBe(false);
    expect(state.currentPeriodEnd).not.toBeNull();
  });

  it("never reports willRenew on an inactive subscription", () => {
    const state = readSubscription(fakeSub({ status: "canceled" }));
    expect(state.willRenew).toBe(false);
  });
});

describe("card metadata", () => {
  it("extracts the card when the payment method is expanded", () => {
    const state = readSubscription(
      fakeSub({
        default_payment_method: { card: { last4: "4242", brand: "visa" } },
      }),
    );
    expect(state.cardLast4).toBe("4242");
    expect(state.cardBrand).toBe("visa");
  });

  it("survives an unexpanded payment method", () => {
    const state = readSubscription(fakeSub({ default_payment_method: "pm_1" }));
    expect(state.cardLast4).toBeNull();
    expect(state.cardBrand).toBeNull();
  });
});
