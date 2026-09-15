/**
 * First-login welcome popup — Spec 8 §2.
 *
 * Shown once, on the first dashboard entry after registration, before the
 * initial walkthrough. Switched OFF until the video exists: with
 * `NEXT_PUBLIC_WELCOME_VIDEO_URL` unset it never auto-shows, and QA previews
 * it with `/dashboard?welcome=1` (placeholder video area, nothing persisted).
 *
 * First-login detection needs no migration. It reuses `walkthrough_state`:
 * the popup is due only when neither `initial` (the first-entry tour) nor
 * `welcome` has been recorded. Every user who already had the product when
 * this shipped has `initial`, so existing users never see it.
 *
 * Client-safe and pure — the server action imports `stateAfterReset` too.
 */

export const WELCOME_KEY = "welcome";

/** Spec 8 §2 — exact copy. */
export const WELCOME_COPY = {
  title: "ברוכים הבאים ל-Label 🎉",
  body: "הכנו לכם סרטון קצר שיעזור לכם להכיר את המערכת ולהתחיל לעבוד.",
  cta: "צפייה בסרטון",
  close: "סגירה",
  placeholder: "הסרטון יתווסף בקרוב",
} as const;

/** The query flag QA uses to preview the popup without persisting anything. */
export const WELCOME_PREVIEW_PARAM = "welcome";

export function isWelcomePreview(search: string): boolean {
  return new URLSearchParams(search).get(WELCOME_PREVIEW_PARAM) === "1";
}

export function shouldAutoShowWelcome(input: {
  videoUrl: string | null | undefined;
  disabled: boolean;
  seen: Iterable<string>;
}): boolean {
  // No video → the feature is off. Disabled covers both the §19 opt-out and
  // a failed state read (which the action reports as disabled): fail closed.
  if (!input.videoUrl?.trim() || input.disabled) return false;
  const seen = new Set(input.seen);
  return !seen.has("initial") && !seen.has(WELCOME_KEY);
}

export type WelcomeVideo =
  | { kind: "file"; src: string }
  | { kind: "embed"; src: string; provider: "youtube" | "vimeo" };

/**
 * Turn the configured URL into something playable in place.
 *
 * YouTube and Vimeo page links become their embed players (autoplay, since
 * the player only mounts after the CTA was pressed — a user gesture); any
 * other http(s) or site-relative URL is treated as a direct video file.
 * Anything else (a typo, `javascript:`) is rejected rather than rendered.
 */
export function parseWelcomeVideo(
  raw: string | null | undefined,
): WelcomeVideo | null {
  const value = raw?.trim();
  if (!value) return null;
  if (value.startsWith("/") && !value.startsWith("//")) {
    return { kind: "file", src: value };
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;

  const host = url.hostname.replace(/^www\.|^m\./, "");
  const segments = url.pathname.split("/").filter(Boolean);

  if (host === "youtu.be" || host === "youtube.com" || host === "youtube-nocookie.com") {
    let id: string | null = null;
    if (host === "youtu.be") id = segments[0] ?? null;
    else if (segments[0] === "watch") id = url.searchParams.get("v");
    else if (["embed", "shorts", "live"].includes(segments[0] ?? "")) {
      id = segments[1] ?? null;
    }
    if (!id || !/^[\w-]{6,20}$/.test(id)) return null;
    return {
      kind: "embed",
      provider: "youtube",
      src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`,
    };
  }

  if (host === "vimeo.com" || host === "player.vimeo.com") {
    // vimeo.com/123, vimeo.com/123/abcdef (unlisted hash), player.vimeo.com/video/123
    const rest = segments[0] === "video" ? segments.slice(1) : segments;
    const id = rest[0];
    if (!id || !/^\d+$/.test(id)) return null;
    const hash = url.searchParams.get("h") ?? rest[1] ?? null;
    const params = new URLSearchParams({ autoplay: "1" });
    if (hash && /^[\da-f]+$/i.test(hash)) params.set("h", hash);
    return {
      kind: "embed",
      provider: "vimeo",
      src: `https://player.vimeo.com/video/${id}?${params.toString()}`,
    };
  }

  return { kind: "file", src: url.toString() };
}

/**
 * The walkthrough map written by "הצג שוב" (Profile → Help).
 *
 * Replaying the tutorials must not replay the welcome popup: it is a
 * first-login moment, not a tutorial. The key is kept, and stamped when it was
 * never written — a user who pre-dates the popup has no `welcome` key, and
 * after a reset they would otherwise look exactly like a brand-new account.
 */
export function stateAfterReset(
  prev: Record<string, string> | null | undefined,
  now: string = new Date().toISOString(),
): Record<string, string> {
  return { [WELCOME_KEY]: prev?.[WELCOME_KEY] ?? now };
}
