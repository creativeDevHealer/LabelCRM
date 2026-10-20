import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

let createdAt = new Date().toISOString();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      exchangeCodeForSession: async () => ({ error: null }),
      getUser: async () => ({
        data: {
          user: { id: "u1", email: "a@b.co", created_at: createdAt, user_metadata: {} },
        },
      }),
    },
  }),
}));
vi.mock("@/lib/activity-log", () => ({ recordActivity: async () => {} }));
vi.mock("@/lib/analytics/login", () => ({ trackLogin: async () => {} }));
vi.mock("@/lib/auth/redirects", () => ({ postAuthDestination: () => "/onboarding" }));
const trackEvent = vi.fn();
vi.mock("@/lib/analytics/events", () => ({ trackEvent: (...a: unknown[]) => trackEvent(...a) }));

const { GET } = await import("@/app/auth/callback/route");
const call = (next = "") =>
  GET(new NextRequest(`https://www.uselabel.io/auth/callback?code=c${next}`));

afterEach(() => {
  createdAt = new Date().toISOString();
  trackEvent.mockClear();
});

describe("auth callback → Meta CompleteRegistration", () => {
  it("a Google sign-up (account created just now) gets the meta_cr cookie", async () => {
    const res = await call();
    expect(res.cookies.get("meta_cr")?.value).toBe("u1");
    // Console drop-off view: a Google sign-up passes "sent" and "verified" at once.
    expect(trackEvent.mock.calls.map((c) => (c[0] as { type: string }).type)).toEqual([
      "user_signed_up",
      "email_verified",
    ]);
  });

  it("an invitation sign-up is not counted as acquisition", async () => {
    await call("&next=%2Finvite%2Fabc");
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it("a returning Google login does not", async () => {
    createdAt = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const res = await call();
    expect(res.cookies.get("meta_cr")).toBeUndefined();
    expect(trackEvent).not.toHaveBeenCalled();
  });
});
