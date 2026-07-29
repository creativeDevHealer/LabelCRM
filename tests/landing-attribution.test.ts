import { describe, it, expect, beforeEach, vi } from "vitest";

import {
  INIT_LANDING_COOKIE,
  LATEST_LANDING_COOKIE,
  hasUtmParams,
  readCookie,
  recordLandingUrl,
  utmsFromStoredLanding,
} from "@/lib/tracking/landing-attribution";

/** Minimal document.cookie stub with real set/get semantics. */
function stubCookieJar() {
  const jar = new Map<string, string>();
  vi.stubGlobal("document", {
    get cookie() {
      return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
    },
    set cookie(raw: string) {
      const [pair] = raw.split(";");
      const idx = pair.indexOf("=");
      jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1));
    },
  });
  return jar;
}

describe("hasUtmParams", () => {
  it("detects any utm_* parameter", () => {
    expect(hasUtmParams("?utm_source=fb")).toBe(true);
    expect(hasUtmParams("?a=1&utm_campaign=spring")).toBe(true);
  });

  it("ignores unrelated params", () => {
    expect(hasUtmParams("?fbclid=abc&ref=x")).toBe(false);
    expect(hasUtmParams("")).toBe(false);
  });
});

describe("recordLandingUrl", () => {
  beforeEach(stubCookieJar);

  it("sets both first- and last-touch on the very first page view", () => {
    recordLandingUrl("https://x.io/?utm_source=fb", "?utm_source=fb");
    expect(readCookie(INIT_LANDING_COOKIE)).toBe("https://x.io/?utm_source=fb");
    expect(readCookie(LATEST_LANDING_COOKIE)).toBe("https://x.io/?utm_source=fb");
  });

  it("never overwrites first touch", () => {
    recordLandingUrl("https://x.io/?utm_source=fb", "?utm_source=fb");
    recordLandingUrl("https://x.io/?utm_source=google", "?utm_source=google");
    expect(readCookie(INIT_LANDING_COOKIE)).toBe("https://x.io/?utm_source=fb");
  });

  it("advances last touch only for a URL carrying UTMs", () => {
    recordLandingUrl("https://x.io/?utm_source=fb", "?utm_source=fb");

    // Ordinary internal navigation — must not clobber last touch.
    recordLandingUrl("https://x.io/onboarding/plan", "");
    expect(readCookie(LATEST_LANDING_COOKIE)).toBe("https://x.io/?utm_source=fb");

    // A fresh campaign click does.
    recordLandingUrl("https://x.io/?utm_source=google", "?utm_source=google");
    expect(readCookie(LATEST_LANDING_COOKIE)).toBe("https://x.io/?utm_source=google");
  });
});

describe("utmsFromStoredLanding", () => {
  beforeEach(stubCookieJar);

  it("returns nothing when no landing url was stored", () => {
    expect(utmsFromStoredLanding()).toEqual({});
  });

  it("reads the UTMs back out of the stored landing url", () => {
    recordLandingUrl(
      "https://x.io/?utm_source=fb&utm_medium=cpc&utm_campaign=spring",
      "?utm_source=fb&utm_medium=cpc&utm_campaign=spring",
    );
    expect(utmsFromStoredLanding()).toMatchObject({
      utm_source: "fb",
      utm_medium: "cpc",
      utm_campaign: "spring",
    });
  });

  it("prefers last touch over first touch", () => {
    recordLandingUrl("https://x.io/?utm_source=fb", "?utm_source=fb");
    recordLandingUrl("https://x.io/?utm_source=google", "?utm_source=google");
    expect(utmsFromStoredLanding().utm_source).toBe("google");
  });

  it("falls back to first touch when last touch has no UTMs", () => {
    recordLandingUrl("https://x.io/?utm_source=fb", "?utm_source=fb");
    document.cookie = `${LATEST_LANDING_COOKIE}=https%3A%2F%2Fx.io%2Fplain`;
    expect(utmsFromStoredLanding().utm_source).toBe("fb");
  });

  it("survives a stored value that isn't a valid URL", () => {
    document.cookie = `${LATEST_LANDING_COOKIE}=not-a-url`;
    expect(() => utmsFromStoredLanding()).not.toThrow();
    expect(utmsFromStoredLanding()).toEqual({});
  });
});
