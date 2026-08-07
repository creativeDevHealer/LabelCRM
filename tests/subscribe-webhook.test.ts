import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// The webhook enriches from Supabase; stub the admin client out so these tests
// only assert the POST contract the Make scenario depends on.
vi.mock("@/lib/supabase/admin", () => ({ tryCreateAdminClient: () => null }));

import {
  notifySignupCompleted,
  notifyTrialStarted,
  notifySubscriptionPaid,
  notifySubscriptionStopped,
} from "@/lib/marketing/subscribe-webhook";

const URL = "https://hook.eu1.make.com/test";

/** The JSON body of the single fetch call made by the hook. */
function sentBody(fetchMock: ReturnType<typeof vi.fn>) {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe(URL);
  expect(init.method).toBe("POST");
  return JSON.parse(init.body as string);
}

describe("marketing subscribe webhook", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    process.env.MAKE_SUBSCRIBE_WEBHOOK_URL = URL;
    fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.MAKE_SUBSCRIBE_WEBHOOK_URL;
  });

  it("is inert when no webhook URL is configured", async () => {
    delete process.env.MAKE_SUBSCRIBE_WEBHOOK_URL;
    await notifyTrialStarted({
      userId: "u1",
      plan: "growth",
      cadence: "monthly",
      amount: 99,
      trialEndsAt: null,
      via: "notify",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends signup_completed with attribution and null plan fields", async () => {
    // Fires before the paywall, so there is no plan/amount yet — but the keys
    // must still be present as nulls, or Make's field mapping breaks whenever
    // a lead event arrives.
    await notifySignupCompleted({
      userId: "u1",
      attribution: { utm_source: "fb", utm_campaign: "spring" },
      occupation: "realtor",
      clientVolume: "1-10",
      mainGoal: "grow",
      leadSources: ["facebook", "referral"],
    });
    const body = sentBody(fetchMock);
    expect(body.event).toBe("signup_completed");
    expect(body.user_id).toBe("u1");
    expect(body.utm_source).toBe("fb");
    expect(body.utm_campaign).toBe("spring");
    expect(body.occupation).toBe("realtor");
    expect(body.lead_sources).toEqual(["facebook", "referral"]);
    expect(body.plan_type).toBe("lead");
    // Present-but-null, not missing.
    expect(body).toHaveProperty("plan", null);
    expect(body).toHaveProperty("amount", null);
    expect(body).toHaveProperty("currency", null);
  });

  it("sends trial_started with the trial end date", async () => {
    await notifyTrialStarted({
      userId: "u1",
      plan: "growth",
      cadence: "monthly",
      amount: 99,
      trialEndsAt: "2026-08-01T00:00:00.000Z",
      via: "notify",
    });
    const body = sentBody(fetchMock);
    expect(body.event).toBe("trial_started");
    expect(body.user_id).toBe("u1");
    expect(body.plan).toBe("growth");
    expect(body.amount).toBe(99);
    expect(body.currency).toBe("ILS");
    expect(body.trial_ends_at).toBe("2026-08-01T00:00:00.000Z");
    // Legacy fields the existing Make scenario reads.
    expect(body.plan_type).toBe("trial");
  });

  it("distinguishes the three subscription_paid moments", async () => {
    for (const [paymentType, expected] of [
      ["initial", "immediate"],
      ["trial_conversion", "trial_conversion"],
      ["renewal", "renewal"],
    ] as const) {
      fetchMock.mockClear();
      await notifySubscriptionPaid({
        userId: "u1",
        plan: "growth",
        cadence: "monthly",
        amount: 99,
        paymentType,
        transactionId: "txn-1",
      });
      const body = sentBody(fetchMock);
      expect(body.event).toBe("subscription_paid");
      expect(body.payment_type).toBe(paymentType);
      expect(body.transaction_id).toBe("txn-1");
      expect(body.plan_type).toBe("pay");
      expect(body.mode).toBe(expected);
    }
  });

  it("sends subscription_stopped with the reason and remaining access", async () => {
    await notifySubscriptionStopped({
      userId: "u1",
      plan: "growth",
      cadence: "monthly",
      amount: 99,
      reason: "canceled_by_user",
      accessUntil: "2026-09-01T00:00:00.000Z",
      wasTrial: true,
    });
    const body = sentBody(fetchMock);
    expect(body.event).toBe("subscription_stopped");
    expect(body.reason).toBe("canceled_by_user");
    expect(body.access_until).toBe("2026-09-01T00:00:00.000Z");
    expect(body.was_trial).toBe(true);
    expect(body.detail).toBeNull();
  });

  it("flattens UTM attribution onto every event", async () => {
    await notifyTrialStarted({
      userId: "u1",
      plan: "growth",
      cadence: "monthly",
      amount: 99,
      trialEndsAt: null,
      via: "notify",
      attribution: {
        utm_source: "fb",
        utm_medium: "cpc",
        utm_campaign: "spring",
        fbclid: "abc123",
        event_source_url: "https://x.io/?utm_source=fb",
      },
    });
    const body = sentBody(fetchMock);
    expect(body.utm_source).toBe("fb");
    expect(body.utm_medium).toBe("cpc");
    expect(body.utm_campaign).toBe("spring");
    expect(body.fbclid).toBe("abc123");
    expect(body.landing_url).toBe("https://x.io/?utm_source=fb");
  });

  it("carries paid-search attribution and request signals on signup_completed", async () => {
    // These arrive in the landing URL and were previously dropped, so the
    // scenario saw nothing for keyword-level or Google Ads traffic.
    await notifySignupCompleted({
      userId: "u1",
      attribution: {
        utm_source: "google",
        utm_term: "crm בעברית",
        utm_content: "headline-b",
        utm_keyword: "crm",
        utm_device: "mobile",
        gclid: "Cj0KEQ",
      },
      clientIpAddress: "203.0.113.9",
      clientUserAgent: "Mozilla/5.0",
    });
    const body = sentBody(fetchMock);
    expect(body.utm_term).toBe("crm בעברית");
    expect(body.utm_content).toBe("headline-b");
    expect(body.utm_keyword).toBe("crm");
    expect(body.utm_device).toBe("mobile");
    expect(body.gclid).toBe("Cj0KEQ");
    expect(body.user_agent_ip).toBe("203.0.113.9");
    expect(body.user_agent).toBe("Mozilla/5.0");
  });

  it("sends explicit nulls for the new fields too, so Make's mapping is stable", async () => {
    await notifySignupCompleted({ userId: "u1" });
    const body = sentBody(fetchMock);
    for (const key of [
      "utm_term",
      "utm_content",
      "utm_keyword",
      "utm_device",
      "gclid",
      "user_agent_ip",
      "user_agent",
    ]) {
      expect(body).toHaveProperty(key, null);
    }
  });

  it("sends explicit nulls when there is no attribution, so Make's mapping is stable", async () => {
    await notifySubscriptionPaid({
      userId: "u1",
      plan: "growth",
      cadence: "monthly",
      amount: 99,
      paymentType: "renewal",
    });
    const body = sentBody(fetchMock);
    expect(body).toHaveProperty("utm_source", null);
    expect(body).toHaveProperty("utm_campaign", null);
    expect(body).toHaveProperty("landing_url", null);
  });

  it("swallows transport failures so billing paths never break", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    await expect(
      notifySubscriptionStopped({
        userId: "u1",
        plan: "growth",
        cadence: "monthly",
        amount: 99,
        reason: "payment_failed",
        detail: "004",
      }),
    ).resolves.toBeUndefined();
  });
});
