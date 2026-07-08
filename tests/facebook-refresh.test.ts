import { describe, it, expect, vi, beforeEach } from "vitest";

const tryCreateAdminClient = vi.fn();
const refreshLongLivedUserToken = vi.fn();
const getGrantedScopes = vi.fn();
const listUserPages = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({
  tryCreateAdminClient: () => tryCreateAdminClient(),
}));

vi.mock("@/lib/facebook/client", () => ({
  refreshLongLivedUserToken: (...args: unknown[]) =>
    refreshLongLivedUserToken(...args),
  getGrantedScopes: (...args: unknown[]) => getGrantedScopes(...args),
  listUserPages: (...args: unknown[]) => listUserPages(...args),
}));

import { runFacebookTokenRefresh } from "@/lib/facebook/refresh-tokens";

function mockAdmin(integrations: unknown[]) {
  const integrationQuery = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockImplementation(function (this: unknown, col: string) {
      if (col === "state") {
        return Promise.resolve({ data: integrations, error: null });
      }
      return integrationQuery;
    }),
    update: vi.fn().mockReturnThis(),
  };

  tryCreateAdminClient.mockReturnValue({
    from: vi.fn((table: string) => {
      if (table === "user_integrations") return integrationQuery;
      if (table === "facebook_pages") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockResolvedValue({ data: [], error: null }),
          upsert: vi.fn().mockResolvedValue({ error: null }),
        };
      }
      return integrationQuery;
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.FB_APP_ID = "app";
  process.env.FB_APP_SECRET = "secret";
});

describe("runFacebookTokenRefresh", () => {
  it("no-ops when FB credentials are missing", async () => {
    delete process.env.FB_APP_ID;
    const res = await runFacebookTokenRefresh();
    expect(res.ok).toBe(true);
    expect(res.scanned).toBe(0);
  });

  it("refreshes tokens inside the 10-day window", async () => {
    const exp = new Date(Date.now() + 5 * 86400000).toISOString();
    mockAdmin([
      {
        workspace_user_id: "u1",
        config: {
          user_access_token: "old-token",
          user_id: "fb1",
          user_name: "Test",
          expires_at: exp,
          scopes: [],
        },
      },
    ]);
    refreshLongLivedUserToken.mockResolvedValue({
      access_token: "new-token",
      expires_at: new Date(Date.now() + 60 * 86400000).toISOString(),
    });
    getGrantedScopes.mockResolvedValue(["pages_read_engagement"]);
    listUserPages.mockResolvedValue([]);

    const res = await runFacebookTokenRefresh();
    expect(res.ok).toBe(true);
    expect(res.scanned).toBe(1);
    expect(res.refreshed).toBe(1);
    expect(refreshLongLivedUserToken).toHaveBeenCalledWith("old-token");
  });

  it("counts expired tokens without attempting refresh", async () => {
    const exp = new Date(Date.now() - 86400000).toISOString();
    mockAdmin([
      {
        workspace_user_id: "u1",
        config: {
          user_access_token: "dead",
          expires_at: exp,
        },
      },
    ]);

    const res = await runFacebookTokenRefresh();
    expect(res.expired).toBe(1);
    expect(res.refreshed).toBe(0);
    expect(refreshLongLivedUserToken).not.toHaveBeenCalled();
  });
});
