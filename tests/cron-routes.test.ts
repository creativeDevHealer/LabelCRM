import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("@/lib/reminders/run-reminders", () => ({
  runReminders: vi.fn(async () => ({
    ok: true,
    sent: 0,
    skipped: 0,
    errors: [],
  })),
}));

// Delegating factories (not inline vi.fn) so each test can re-arm the
// Facebook steps — the point of several tests below is that they FAIL.
const runFacebookTokenRefresh = vi.fn();
const runFacebookLeadBackfill = vi.fn();

vi.mock("@/lib/facebook/refresh-tokens", () => ({
  runFacebookTokenRefresh: (...args: unknown[]) =>
    runFacebookTokenRefresh(...args),
}));

vi.mock("@/lib/facebook/lead-backfill", () => ({
  runFacebookLeadBackfill: (...args: unknown[]) =>
    runFacebookLeadBackfill(...args),
}));

vi.mock("@/lib/observability/report", () => ({
  reportError: vi.fn(async () => {}),
}));

describe("cron route authorization", () => {
  const originalSecret = process.env.CRON_SECRET;
  const originalSite = process.env.NEXT_PUBLIC_SITE_URL;

  beforeEach(() => {
    process.env.CRON_SECRET = "test-cron-secret";
    process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
    runFacebookTokenRefresh.mockReset().mockResolvedValue({
      ok: true,
      refreshed: 0,
      skipped: 0,
      failed: 0,
    });
    runFacebookLeadBackfill.mockReset().mockResolvedValue({
      ok: true,
      pages: 0,
      imported: 0,
      failed: 0,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ ok: true, charged: 0 }),
      })),
    );
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalSecret;
    if (originalSite === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
    else process.env.NEXT_PUBLIC_SITE_URL = originalSite;
    vi.unstubAllGlobals();
  });

  it("reminders rejects requests without the cron secret", async () => {
    const { GET } = await import("@/app/api/cron/reminders/route");
    const res = await GET(new Request("http://localhost/api/cron/reminders"));
    expect(res.status).toBe(401);
  });

  it("reminders runs when bearer matches CRON_SECRET", async () => {
    const { GET } = await import("@/app/api/cron/reminders/route");
    const res = await GET(
      new Request("http://localhost/api/cron/reminders", {
        headers: { authorization: "Bearer test-cron-secret" },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
  });

  it("daily-maintenance rejects unauthorized callers", async () => {
    const { GET } = await import("@/app/api/cron/daily-maintenance/route");
    const res = await GET(
      new Request("http://localhost/api/cron/daily-maintenance"),
    );
    expect(res.status).toBe(401);
  });

  it("daily-maintenance chains facebook refresh and billing charge", async () => {
    const { GET } = await import("@/app/api/cron/daily-maintenance/route");
    const res = await GET(
      new Request("http://localhost/api/cron/daily-maintenance", {
        headers: { authorization: "Bearer test-cron-secret" },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      facebook: { ok: boolean };
      billing: Record<string, unknown>;
    };
    expect(body.ok).toBe(true);
    expect(body.facebook.ok).toBe(true);
    expect(fetch).toHaveBeenCalledWith(
      "http://localhost:3000/api/cron/charge-tranzila",
      expect.objectContaining({
        headers: { authorization: "Bearer test-cron-secret" },
      }),
    );
  });

  /* ---------------------------------------------------------------------
   * Revenue protection. Under the 30-day-trial model this cron is the only
   * thing that ever collects money — the checkout takes a ₪1 verify hold
   * and the real charge happens here at trial end. So the billing step must
   * be unreachable by any Facebook failure, and must not sit behind the
   * slow lead backfill where a duration-budget overrun would skip it.
   * ------------------------------------------------------------------ */

  it("charges billing BEFORE the facebook work", async () => {
    const { GET } = await import("@/app/api/cron/daily-maintenance/route");
    await GET(
      new Request("http://localhost/api/cron/daily-maintenance", {
        headers: { authorization: "Bearer test-cron-secret" },
      }),
    );
    const billingOrder = (fetch as unknown as { mock: { invocationCallOrder: number[] } })
      .mock.invocationCallOrder[0];
    expect(billingOrder).toBeLessThan(
      runFacebookTokenRefresh.mock.invocationCallOrder[0],
    );
    expect(billingOrder).toBeLessThan(
      runFacebookLeadBackfill.mock.invocationCallOrder[0],
    );
  });

  it("still charges billing when the facebook token refresh throws", async () => {
    runFacebookTokenRefresh.mockRejectedValue(new Error("graph down"));
    const { GET } = await import("@/app/api/cron/daily-maintenance/route");
    const res = await GET(
      new Request("http://localhost/api/cron/daily-maintenance", {
        headers: { authorization: "Bearer test-cron-secret" },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      billing: { ok: boolean };
      facebook: { ok: boolean };
    };
    expect(body.billing.ok).toBe(true);
    expect(body.facebook.ok).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("still charges billing when the lead backfill throws", async () => {
    runFacebookLeadBackfill.mockRejectedValue(new Error("backfill exploded"));
    const { GET } = await import("@/app/api/cron/daily-maintenance/route");
    const res = await GET(
      new Request("http://localhost/api/cron/daily-maintenance", {
        headers: { authorization: "Bearer test-cron-secret" },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      billing: { ok: boolean };
      facebookBackfill: { ok: boolean };
    };
    expect(body.billing.ok).toBe(true);
    expect(body.facebookBackfill.ok).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reports a billing failure without aborting the rest of the run", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("charge route unreachable");
      }),
    );
    const { GET } = await import("@/app/api/cron/daily-maintenance/route");
    const res = await GET(
      new Request("http://localhost/api/cron/daily-maintenance", {
        headers: { authorization: "Bearer test-cron-secret" },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      billing: { ok: boolean; error?: string };
      facebook: { ok: boolean };
    };
    expect(body.billing.ok).toBe(false);
    expect(body.facebook.ok).toBe(true);
  });
});
