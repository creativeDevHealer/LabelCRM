/**
 * §28 — normalising the announcement CTA link.
 *
 * WHY THIS EXISTS
 * An admin typed `evolize.io` into the link field and the banner sent customers
 * to `uselabel.io/evolize.io`. That is not a bug in the banner: a bare
 * `href="evolize.io"` is a *relative* reference by definition, so the browser
 * resolves it against the current page. The value has to be made absolute
 * before it reaches the `href`, and "type the scheme yourself" is not a
 * reasonable thing to require of the person writing an announcement.
 *
 * WHAT IT ACCEPTS
 *   `evolize.io`              → `https://evolize.io`
 *   `www.evolize.io/pricing`  → `https://www.evolize.io/pricing`
 *   `http://x.co`             → unchanged (an explicit downgrade is deliberate)
 *   `/dashboard/settings`     → unchanged — a genuine in-app link, and the one
 *                               case where relative resolution is the point
 *   `mailto:` / `tel:`        → unchanged; both are ordinary CTA targets
 *   `javascript:…`, `data:…`  → dropped to `""`
 *
 * The scheme allow-list is the security half. This string is written straight
 * into an anchor's `href` on every customer's dashboard, so `javascript:` would
 * be stored XSS. Only Super Admins can reach the field today, but "only trusted
 * people can type here" is exactly the assumption that stops being true later,
 * and a deny-list would be the wrong shape — anything not recognised is
 * refused rather than passed through.
 *
 * Client-safe (no imports): the console form, the server action and the banner
 * all need the same answer.
 */

/** Schemes allowed to reach an `href`. Everything else is dropped. */
const ALLOWED_SCHEMES = ["http:", "https:", "mailto:", "tel:"];

/**
 * `scheme:` at the very start — RFC 3986 allows a letter, then letters, digits,
 * `+`, `-` or `.`.
 *
 * Note this is genuinely ambiguous with a host and port: `evolize.io:8080` is a
 * valid match, with `evolize.io:` read as the scheme. `HOST_PORT` below settles
 * which one it is.
 */
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * What follows the colon when the "scheme" was really a port — digits, then the
 * end of the string or the start of a path/query/fragment. No real scheme is
 * followed by a bare number, so this cleanly separates `evolize.io:8080/app`
 * from `javascript:alert(1)`.
 */
const HOST_PORT = /^\d+([/?#]|$)/;

/**
 * Make a user-typed CTA link safe and absolute.
 *
 * Returns `""` for anything empty or disallowed, which every caller already
 * treats as "no link" — the banner only renders the button when both the text
 * and the URL are non-empty.
 */
export function normaliseCtaUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return "";

  // Root-relative in-app links are intentional and already resolve correctly
  // ("/dashboard/settings?tab=billing"). Protocol-relative `//host` is NOT in
  // this group — it looks relative but is absolute, and inherits the page's
  // scheme, so it is normalised below instead.
  if (value.startsWith("/") && !value.startsWith("//")) return value;

  if (HAS_SCHEME.test(value)) {
    const colon = value.indexOf(":");
    const scheme = value.slice(0, colon + 1).toLowerCase();
    if (ALLOWED_SCHEMES.includes(scheme)) return value;
    // Not a scheme we allow — but it may not be a scheme at all. Fall through
    // to the https prefix only for a host:port; anything else is refused.
    if (!HOST_PORT.test(value.slice(colon + 1))) return "";
  }

  // No scheme: `evolize.io`, `www.evolize.io/x`, or `//evolize.io`. All of
  // these were meant as external links, so https is the assumption.
  return `https://${value.replace(/^\/+/, "")}`;
}
