import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/supabase/admin", () => ({
  tryCreateAdminClient: () => ({
    from: () => ({
      select: () => ({
        is: () => ({
          returns: async () => ({
            data: [{ email: "Yuvlev1996@gmail.com" }, { email: "evolize.io@gmail.com" }],
          }),
        }),
      }),
    }),
  }),
}));

const { isWhitelistedEmail } = await import("@/lib/superadmin/access");

describe("isWhitelistedEmail", () => {
  it("matches a row stored with capitals", async () => {
    expect(await isWhitelistedEmail("yuvlev1996@gmail.com")).toBe(true);
  });
  it("matches regardless of how the login email is cased", async () => {
    expect(await isWhitelistedEmail("Evolize.io@gmail.com")).toBe(true);
  });
  it("rejects emails not on the list", async () => {
    expect(await isWhitelistedEmail("developerevolize@gmail.com")).toBe(false);
  });
});
