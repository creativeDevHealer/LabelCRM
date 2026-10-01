import { describe, it, expect } from "vitest";
import { bypassesSessionAuth } from "@/lib/auth/session-bypass-routes";

describe("bypassesSessionAuth", () => {
  it("allows API key routes", () => {
    expect(bypassesSessionAuth("/api/v1/contacts")).toBe(true);
    expect(bypassesSessionAuth("/api/v1/tasks")).toBe(true);
  });

  it("allows cron and billing webhooks", () => {
    expect(bypassesSessionAuth("/api/cron/reminders")).toBe(true);
    expect(bypassesSessionAuth("/api/cron/daily-maintenance")).toBe(true);
    expect(bypassesSessionAuth("/api/billing/tranzila/notify")).toBe(true);
    expect(bypassesSessionAuth("/api/billing/tranzila/return")).toBe(true);
  });

  it("allows integration OAuth callbacks and webhooks", () => {
    expect(
      bypassesSessionAuth("/api/integrations/google-calendar/callback"),
    ).toBe(true);
    expect(
      bypassesSessionAuth("/api/integrations/google-calendar/webhook"),
    ).toBe(true);
    expect(bypassesSessionAuth("/api/integrations/facebook/callback")).toBe(
      true,
    );
  });

  it("still requires session for user invoice downloads", () => {
    expect(bypassesSessionAuth("/api/billing/invoice/abc-123")).toBe(false);
  });

  it("still requires session for OAuth connect (user-initiated)", () => {
    expect(
      bypassesSessionAuth("/api/integrations/google-calendar/connect"),
    ).toBe(false);
  });

  it("serves Apple's domain-verification file without a session", () => {
    // Apple's verifier never logs in. It was redirected to /login, so the
    // domain could never pass Apple Pay verification.
    expect(
      bypassesSessionAuth("/.well-known/apple-developer-merchantid-domain-association"),
    ).toBe(true);
    expect(bypassesSessionAuth("/api/apple-pay-domain-association")).toBe(true);
    // Only the exact route — not a prefix that could open neighbours.
    expect(bypassesSessionAuth("/api/apple-pay-domain-association-x")).toBe(false);
  });

  it("allows existing public webhooks", () => {
    expect(bypassesSessionAuth("/api/webhooks/facebook/leadgen")).toBe(true);
    expect(bypassesSessionAuth("/api/auth/hooks/send-email")).toBe(true);
  });
});
