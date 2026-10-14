import { afterEach, describe, expect, it, vi } from "vitest";
import { trackingFromMetadata } from "@/lib/stripe/checkout";
import { renderAuthEmail } from "@/lib/email/auth-templates";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("trackMeta before the base pixel has loaded", () => {
  it("buffers the call for MetaPixel to replay instead of dropping it", async () => {
    vi.stubEnv("NEXT_PUBLIC_META_PIXEL_ID", "123");
    vi.resetModules();
    const win: Record<string, unknown> = {};
    vi.stubGlobal("window", win);
    const { trackMeta } = await import("@/lib/tracking/meta/client");

    trackMeta("ViewContent", { a: 1 }, "vc_1");
    expect(win.__metaPending).toEqual([
      ["track", "ViewContent", { a: 1 }, { eventID: "vc_1" }],
    ]);

    const calls: unknown[][] = [];
    win.fbq = (...args: unknown[]) => calls.push(args);
    trackMeta("Subscribe");
    expect(calls).toEqual([["track", "Subscribe", {}]]);
  });
});

describe("trackingFromMetadata", () => {
  it("reads the meta_* keys back into attribution + request signals", () => {
    const t = trackingFromMetadata({
      team_id: "t1",
      plan_id: "basic",
      meta_fbp: "fb.1.1.2",
      meta_utm_source: "facebook",
      meta_ip: "1.2.3.4",
      meta_ua: "Mozilla",
    });
    expect(t.attribution).toMatchObject({ fbp: "fb.1.1.2", utm_source: "facebook" });
    expect(t.attribution).not.toHaveProperty("ip");
    expect(t.clientIpAddress).toBe("1.2.3.4");
    expect(t.clientUserAgent).toBe("Mozilla");
  });

  it("returns null attribution for a session created before tracking existed", () => {
    expect(trackingFromMetadata({ team_id: "t1" }).attribution).toBeNull();
  });
});

describe("signup OTP email", () => {
  const email = () =>
    renderAuthEmail({
      user: { email: "a@b.co" },
      email_data: {
        token: "960438",
        token_hash: "h",
        redirect_to: "",
        email_action_type: "signup",
        site_url: "https://www.uselabel.io",
      },
    });

  it("uses the branded layout with the code isolated LTR", () => {
    const { html, subject, text } = email();
    expect(subject).toBe("קוד אימות להרשמה ל-Label");
    expect(html).toContain("/assets/email/logo.png");
    expect(html).toMatch(/<p dir="ltr"[^>]*>960438<\/p>/);
    expect(html).toContain("אם לא ביקשת פעולה זו");
    expect(text).toContain("960438");
  });
});
