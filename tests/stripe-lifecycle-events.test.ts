import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

const invoices: { id: string; amount_paid: number; created: number }[] = [];
vi.mock("@/lib/stripe/client", () => ({
  getStripe: () => ({ invoices: { list: async () => ({ data: invoices }) } }),
}));
vi.mock("@/lib/stripe/subscription", () => ({
  readSubscription: () => ({
    planId: "basic",
    cadence: "yearly",
    amount: 990,
    trialEnd: "2026-11-01T00:00:00.000Z",
  }),
}));
vi.mock("@/lib/tracking/meta/server", () => ({
  fetchUserContact: async () => ({ email: "a@b.co", phone: null }),
}));
const make = {
  notifyTrialStarted: vi.fn(),
  notifySubscriptionPaid: vi.fn(),
  notifySubscriptionStopped: vi.fn(),
};
vi.mock("@/lib/marketing/subscribe-webhook", () => make);
const meta = {
  emitSubscribe: vi.fn(),
  emitInitialPayment: vi.fn(),
  emitPurchase: vi.fn(),
  metaUser: () => ({}),
};
vi.mock("@/lib/tracking/meta/events", () => meta);
const analytics = { trackEvent: vi.fn() };
vi.mock("@/lib/analytics/events", () => analytics);

const { emitStripeLifecycleEvents } = await import("@/lib/stripe/lifecycle-events");

const sub = (over: Partial<Stripe.Subscription> = {}) =>
  ({
    id: "sub_1",
    status: "active",
    trial_end: 1761955200,
    metadata: { user_id: "u1", plan_id: "basic", cadence: "yearly", meta_utm_source: "facebook" },
    ...over,
  }) as unknown as Stripe.Subscription;

const ev = (type: string, object: object) =>
  ({ type, data: { object } }) as unknown as Stripe.Event;

const paid = (id: string, reason: string, created: number) =>
  ev("invoice.paid", { id, amount_paid: 99000, billing_reason: reason, created });

beforeEach(() => {
  vi.clearAllMocks();
  invoices.length = 0;
});

describe("Stripe lifecycle → Meta + Make", () => {
  it("trial checkout: Make trial_started + Meta Subscribe at value 0", async () => {
    await emitStripeLifecycleEvents(
      ev("checkout.session.completed", { id: "cs_1", mode: "subscription", amount_total: 0, metadata: {} }),
      sub({ status: "trialing" }),
    );
    expect(make.notifyTrialStarted).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", plan: "basic", amount: 990, via: "stripe",
        attribution: expect.objectContaining({ utm_source: "facebook" }) }),
    );
    expect(meta.emitSubscribe).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "cs_1", value: 0 }));
    // A trial is not a paying customer in the console funnel.
    expect(analytics.trackEvent).toHaveBeenCalledTimes(1);
    expect(analytics.trackEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "trial_started" }));
  });

  it("first charge after the trial: subscription_paid / trial_conversion + InitialPayment", async () => {
    invoices.push({ id: "in_1", amount_paid: 99000, created: 200 });
    await emitStripeLifecycleEvents(paid("in_1", "subscription_cycle", 200), sub());
    expect(make.notifySubscriptionPaid).toHaveBeenCalledWith(
      expect.objectContaining({ paymentType: "trial_conversion", amount: 990, transactionId: "in_1" }),
    );
    expect(meta.emitInitialPayment).toHaveBeenCalled();
    expect(meta.emitPurchase).not.toHaveBeenCalled();
    expect(analytics.trackEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "subscription_started" }),
    );
  });

  it("immediate purchase: subscription_paid / initial, no trial_started", async () => {
    await emitStripeLifecycleEvents(
      ev("checkout.session.completed", { id: "cs_2", mode: "subscription", amount_total: 99000, metadata: {} }),
      sub(),
    );
    expect(make.notifyTrialStarted).not.toHaveBeenCalled();
    await emitStripeLifecycleEvents(paid("in_0", "subscription_create", 100), sub());
    expect(make.notifySubscriptionPaid).toHaveBeenCalledWith(
      expect.objectContaining({ paymentType: "initial", via: "stripe" }),
    );
  });

  it("later cycle: subscription_paid / renewal + Purchase", async () => {
    invoices.push({ id: "in_1", amount_paid: 99000, created: 200 }, { id: "in_2", amount_paid: 99000, created: 300 });
    await emitStripeLifecycleEvents(paid("in_2", "subscription_cycle", 300), sub());
    expect(make.notifySubscriptionPaid).toHaveBeenCalledWith(expect.objectContaining({ paymentType: "renewal" }));
    expect(meta.emitPurchase).toHaveBeenCalled();
    // A renewal is not a new paying customer.
    expect(analytics.trackEvent).not.toHaveBeenCalled();
  });

  it("ignores the trial's zero invoice and proration invoices", async () => {
    await emitStripeLifecycleEvents(
      ev("invoice.paid", { id: "in_z", amount_paid: 0, billing_reason: "subscription_create", created: 1 }),
      sub(),
    );
    await emitStripeLifecycleEvents(paid("in_p", "subscription_update", 5), sub());
    expect(make.notifySubscriptionPaid).not.toHaveBeenCalled();
    expect(meta.emitInitialPayment).not.toHaveBeenCalled();
  });

  it("dunning exhausted: subscription_stopped / payment_failed; user cancels are left to the cancel flow", async () => {
    await emitStripeLifecycleEvents(
      ev("customer.subscription.deleted", {}),
      sub({ status: "canceled", cancellation_details: { reason: "cancellation_requested" } } as never),
    );
    expect(make.notifySubscriptionStopped).not.toHaveBeenCalled();

    await emitStripeLifecycleEvents(
      ev("customer.subscription.deleted", {}),
      sub({ status: "canceled", cancellation_details: { reason: "payment_failed" } } as never),
    );
    expect(make.notifySubscriptionStopped).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "payment_failed", wasTrial: true }),
    );
  });
});
