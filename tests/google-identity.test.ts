import { describe, expect, it } from "vitest";
import { googleSignInEmail } from "@/lib/auth/google-identity";

describe("googleSignInEmail", () => {
  it("returns the email for a Google sign-in", () => {
    expect(
      googleSignInEmail({
        email: "dana@gmail.com",
        app_metadata: { provider: "google", providers: ["google"] },
      }),
    ).toBe("dana@gmail.com");
  });

  it("recognises Google as a linked (non-primary) provider", () => {
    expect(
      googleSignInEmail({
        email: "dana@gmail.com",
        app_metadata: { provider: "email", providers: ["email", "google"] },
      }),
    ).toBe("dana@gmail.com");
  });

  it("returns null for email/password users", () => {
    expect(
      googleSignInEmail({
        email: "dana@example.com",
        app_metadata: { provider: "email", providers: ["email"] },
      }),
    ).toBeNull();
  });

  it("returns null without claims or without an email", () => {
    expect(googleSignInEmail(null)).toBeNull();
    expect(
      googleSignInEmail({ app_metadata: { provider: "google" } }),
    ).toBeNull();
  });
});
