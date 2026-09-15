import { describe, it, expect } from "vitest";
import {
  WELCOME_COPY,
  WELCOME_KEY,
  isWelcomePreview,
  parseWelcomeVideo,
  shouldAutoShowWelcome,
  stateAfterReset,
} from "@/lib/walkthrough/welcome";

/**
 * Spec 8 §2 — the first-login welcome popup.
 *
 * The decision function is what keeps it (a) off until the video exists,
 * (b) away from every user who already had the product, and (c) fail-closed
 * when the state read fails — the action reports that as `disabled`.
 */

const VIDEO = "https://example.com/welcome.mp4";

describe("copy", () => {
  it("uses the spec's exact wording", () => {
    expect(WELCOME_COPY.title).toBe("ברוכים הבאים ל-Label 🎉");
    expect(WELCOME_COPY.body).toBe(
      "הכנו לכם סרטון קצר שיעזור לכם להכיר את המערכת ולהתחיל לעבוד.",
    );
    expect(WELCOME_COPY.cta).toBe("צפייה בסרטון");
  });
});

describe("shouldAutoShowWelcome", () => {
  it("shows once for a brand-new user", () => {
    expect(
      shouldAutoShowWelcome({ videoUrl: VIDEO, disabled: false, seen: [] }),
    ).toBe(true);
  });

  it("stays off until a video is configured", () => {
    for (const videoUrl of [null, undefined, "", "   "]) {
      expect(
        shouldAutoShowWelcome({ videoUrl, disabled: false, seen: [] }),
      ).toBe(false);
    }
  });

  it("never shows to existing users (they have seen the initial tour)", () => {
    expect(
      shouldAutoShowWelcome({
        videoUrl: VIDEO,
        disabled: false,
        seen: ["initial"],
      }),
    ).toBe(false);
  });

  it("never shows twice", () => {
    expect(
      shouldAutoShowWelcome({
        videoUrl: VIDEO,
        disabled: false,
        seen: [WELCOME_KEY],
      }),
    ).toBe(false);
  });

  it("fails closed when walkthroughs are disabled or the read failed", () => {
    expect(
      shouldAutoShowWelcome({ videoUrl: VIDEO, disabled: true, seen: [] }),
    ).toBe(false);
  });
});

describe("isWelcomePreview", () => {
  it("recognises ?welcome=1 only", () => {
    expect(isWelcomePreview("?welcome=1")).toBe(true);
    expect(isWelcomePreview("?tab=x&welcome=1")).toBe(true);
    expect(isWelcomePreview("?welcome=0")).toBe(false);
    expect(isWelcomePreview("?welcome")).toBe(false);
    expect(isWelcomePreview("")).toBe(false);
  });
});

describe("parseWelcomeVideo", () => {
  it("embeds YouTube links in every common shape", () => {
    for (const url of [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ",
      "https://youtube.com/shorts/dQw4w9WgXcQ",
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=10",
    ]) {
      const v = parseWelcomeVideo(url);
      expect(v, url).toMatchObject({ kind: "embed", provider: "youtube" });
      expect(v && v.src, url).toContain(
        "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?",
      );
    }
  });

  it("embeds Vimeo links, keeping an unlisted video's hash", () => {
    expect(parseWelcomeVideo("https://vimeo.com/76979871")).toEqual({
      kind: "embed",
      provider: "vimeo",
      src: "https://player.vimeo.com/video/76979871?autoplay=1",
    });
    expect(parseWelcomeVideo("https://vimeo.com/76979871/abc123ef")?.src).toBe(
      "https://player.vimeo.com/video/76979871?autoplay=1&h=abc123ef",
    );
    expect(
      parseWelcomeVideo("https://player.vimeo.com/video/76979871?h=abc123ef")
        ?.src,
    ).toBe("https://player.vimeo.com/video/76979871?autoplay=1&h=abc123ef");
  });

  it("plays anything else as a direct video file", () => {
    expect(parseWelcomeVideo(VIDEO)).toEqual({ kind: "file", src: VIDEO });
    expect(parseWelcomeVideo("/videos/welcome.mp4")).toEqual({
      kind: "file",
      src: "/videos/welcome.mp4",
    });
  });

  it("rejects what it cannot safely play", () => {
    for (const url of [
      "",
      null,
      "not a url",
      "javascript:alert(1)",
      "//evil.example/x.mp4",
      "https://www.youtube.com/watch",
      "https://vimeo.com/channels/staffpicks",
    ]) {
      expect(parseWelcomeVideo(url), String(url)).toBeNull();
    }
  });
});

describe("stateAfterReset (Profile → Help → הצג שוב)", () => {
  it("clears the tours but keeps the welcome key", () => {
    expect(
      stateAfterReset({
        initial: "2026-09-01T00:00:00.000Z",
        contacts: "2026-09-02T00:00:00.000Z",
        [WELCOME_KEY]: "2026-09-01T00:00:00.000Z",
      }),
    ).toEqual({ [WELCOME_KEY]: "2026-09-01T00:00:00.000Z" });
  });

  it("stamps the welcome key for users who pre-date the popup", () => {
    // Otherwise a reset would make them look like a brand-new account.
    const now = "2026-09-15T10:00:00.000Z";
    expect(stateAfterReset({ initial: "2026-01-01" }, now)).toEqual({
      [WELCOME_KEY]: now,
    });
    expect(stateAfterReset(null, now)).toEqual({ [WELCOME_KEY]: now });
  });
});
