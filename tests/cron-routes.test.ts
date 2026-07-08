import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("@/lib/reminders/run-reminders", () => ({
  runReminders: vi.fn(async () => ({
    ok: true,
    sent: 0,
    skipped: 0,
    errors: [],
  })),
}));

vi.mock("@/lib/facebook/refresh-tokens", () => ({
  runFacebookTokenRefresh: vi.fn(async () => ({
    ok: true,
    refreshed: 0,
    skipped: 0,
    failed: 0,
  })),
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
});
