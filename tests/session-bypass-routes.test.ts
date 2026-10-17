import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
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
    // Was missing: Stripe's deliveries were 307'd to /login for weeks.
    expect(bypassesSessionAuth("/api/billing/stripe/webhook")).toBe(true);
  });

  it("lets every server-to-server route folder through", () => {
    // Webhook-shaped routes are called by machines with no session cookie. A
    // new one that is not added to the bypass list fails silently in
    // production (the caller just sees a redirect), so catch it here.
    const apiDir = join(process.cwd(), "src", "app", "api");
    const machineSegment = /^(webhooks?|notify|hosted-notify|callback|hooks)$/;
    const missing: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (!statSync(full).isDirectory()) continue;
        if (machineSegment.test(name)) {
          const route = "/" + relative(join(process.cwd(), "src", "app"), full).split(sep).join("/");
          // Dynamic segments: probe with a concrete value.
          const probe = route.replace(/\[[^\]]+\]/g, "x");
          if (!bypassesSessionAuth(probe)) missing.push(route);
        }
        walk(full);
      }
    };
    walk(apiDir);
    expect(missing).toEqual([]);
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
