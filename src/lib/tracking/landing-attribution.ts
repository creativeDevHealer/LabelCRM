/**
 * Landing-URL attribution — remembers where a visitor came from.
 *
 * WHY THIS EXISTS
 * `captureAttribution()` reads UTM params off the CURRENT url, but it only runs
 * at checkout (/onboarding/plan). By then the visitor has navigated
 * landing → signup → verify → plan, and the UTMs are long gone from the
 * address bar — so every UTM field was being persisted empty. Only the Meta
 * cookies (_fbp/_fbc) survived, because they are cookies.
 *
 * The fix is the same one the client's GTM tag uses on their other sites: stash
 * the landing URL in a cookie on first paint and read it back at checkout. We
 * do it in first-party code rather than via the GTM tag so it does not depend
 * on GTM load order or consent state, and so the value is available to the
 * server action that persists the checkout session.
 *
 * COOKIE NAMES ARE DELIBERATELY IDENTICAL to the client's script
 * (`init_landing_url` / `latest_landing_url`) so the two implementations agree
 * if their tag is ever also loaded here — whichever runs first wins, and both
 * write the same shape.
 *
 *   init_landing_url    first touch  — set once, never overwritten
 *   latest_landing_url  last touch   — refreshed whenever a URL carries UTMs
 */

export const INIT_LANDING_COOKIE = "init_landing_url";
export const LATEST_LANDING_COOKIE = "latest_landing_url";

/**
 * Attribution window. The client's script passes 720 with a comment saying
 * "hours", but its own maths multiplies by 24*60*60*1000 — so it is really 720
 * *days*. We use a deliberate 90-day window instead: long enough for a
 * considered B2B purchase, short enough to stay honest about the claim.
 */
const MAX_AGE_DAYS = 90;

export function readCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const escaped = name.replace(/([.$?*|{}()[\]\\/+^])/g, "\\$1");
  const match = document.cookie.match(new RegExp("(?:^|; )" + escaped + "=([^;]*)"));
  return match ? decodeURIComponent(match[1]) : undefined;
}

function writeCookie(name: string, value: string): void {
  if (typeof document === "undefined") return;
  const expires = new Date(
    Date.now() + MAX_AGE_DAYS * 24 * 60 * 60 * 1000,
  ).toUTCString();
  // No `secure` — localhost is http. SameSite=Lax is enough here: this is a
  // first-party analytics cookie, never read cross-site.
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; samesite=lax`;
}

/** True when the query string carries at least one `utm_*` parameter. */
export function hasUtmParams(search: string): boolean {
  const params = new URLSearchParams(search);
  for (const key of params.keys()) {
    if (key.startsWith("utm_")) return true;
  }
  return false;
}

/**
 * Record the current URL as landing context. Safe to call on every page view —
 * first touch is written once, last touch only when the URL carries UTMs.
 */
export function recordLandingUrl(href: string, search: string): void {
  if (!href) return;

  if (!readCookie(INIT_LANDING_COOKIE)) {
    // First ever page view in this window — it is both first and last touch.
    writeCookie(INIT_LANDING_COOKIE, href);
    writeCookie(LATEST_LANDING_COOKIE, href);
    return;
  }

  // Returning visitor: a URL carrying UTMs means a new campaign click, so it
  // becomes the new last touch. Ordinary internal navigation is ignored.
  if (hasUtmParams(search)) {
    writeCookie(LATEST_LANDING_COOKIE, href);
  }
}

/**
 * UTM params from the remembered landing URLs, preferring last touch.
 * Returns an empty object when nothing was stored or the value is unparseable.
 */
export function utmsFromStoredLanding(): {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_ad?: string;
  utm_adset?: string;
  utm_term?: string;
  utm_content?: string;
  utm_keyword?: string;
  utm_device?: string;
  gclid?: string;
  landing_url?: string;
} {
  for (const name of [LATEST_LANDING_COOKIE, INIT_LANDING_COOKIE]) {
    const stored = readCookie(name);
    if (!stored) continue;
    let params: URLSearchParams;
    try {
      params = new URL(stored).searchParams;
    } catch {
      continue; // stored value isn't a URL — skip it rather than throw
    }
    const get = (k: string) => params.get(k) ?? undefined;
    const utms = {
      utm_source: get("utm_source"),
      utm_medium: get("utm_medium"),
      utm_campaign: get("utm_campaign"),
      utm_ad: get("utm_ad"),
      utm_adset: get("utm_adset"),
      utm_term: get("utm_term"),
      utm_content: get("utm_content"),
      utm_keyword: get("utm_keyword") ?? get("keyword"),
      utm_device: get("utm_device") ?? get("device"),
      gclid: get("gclid"),
      landing_url: stored,
    };
    if (utms.utm_source || utms.utm_medium || utms.utm_campaign) return utms;
  }
  return {};
}
