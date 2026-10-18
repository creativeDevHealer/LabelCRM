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

const { GET } = await import("@/app/auth/callback/route");
const call = () => GET(new NextRequest("https://www.uselabel.io/auth/callback?code=c"));

afterEach(() => {
  createdAt = new Date().toISOString();
});

describe("auth callback → Meta CompleteRegistration", () => {
  it("a Google sign-up (account created just now) gets the meta_cr cookie", async () => {
    const res = await call();
    expect(res.cookies.get("meta_cr")?.value).toBe("u1");
  });

  it("a returning Google login does not", async () => {
    createdAt = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const res = await call();
    expect(res.cookies.get("meta_cr")).toBeUndefined();
  });
});
