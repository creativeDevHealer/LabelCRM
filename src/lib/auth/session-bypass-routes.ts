/**
 * Routes that authenticate outside the Supabase session cookie.
 *
 * Middleware must not redirect these to /login — they use API keys,
 * cron secrets, webhook signatures, or OAuth state instead.
 */

const PREFIXES = [
  "/api/webhooks",
  "/api/auth/hooks",
  "/api/v1",
  "/api/cron",
  // RFC 8615 well-known URIs are read by machines that never hold a session —
  // Apple fetches the Pay domain-association file here to verify the domain.
  // The proxy runs BEFORE next.config rewrites, so it sees this raw path; it
  // was bouncing Apple to /login, and domain verification could never pass.
  "/.well-known",
] as const;

/** Exact paths or prefix matches for billing/integration server callbacks. */
const EXACT_OR_SUFFIX: { path: string; suffix?: string }[] = [
  { path: "/api/billing/tranzila/notify" },
  { path: "/api/billing/tranzila/return" },
  // Hosted Fields server-to-server backstop — carries no session cookie;
  // authenticity is enforced by re-reading the transaction from the Reports API.
  { path: "/api/billing/tranzila/hosted-notify" },
  // PayPlus authenticates by HMAC signature on the callback body, and the
  // return page is a public browser landing — neither carries a session cookie.
  { path: "/api/billing/payplus/callback" },
  { path: "/api/billing/payplus/return" },
  // Stripe authenticates by the `stripe-signature` header. It was missing from
  // this list, so every delivery was 307'd to /login and Stripe recorded the
  // endpoint as failing — no subscription change ever reached us by webhook.
  { path: "/api/billing/stripe/webhook" },
  { path: "/api/integrations", suffix: "/callback" },
  { path: "/api/integrations", suffix: "/webhook" },
  // §12 funnel beacon. Fires from the logged-OUT landing and signup pages, so
  // by definition it carries no session; the route itself accepts only two
  // fixed event names.
  { path: "/api/analytics/track" },
  // What /.well-known/apple-developer-merchantid-domain-association rewrites
  // to — a static public file, served from an env var.
  { path: "/api/apple-pay-domain-association" },
];

export function bypassesSessionAuth(pathname: string): boolean {
  if (PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return true;
  }
  for (const rule of EXACT_OR_SUFFIX) {
    if (!pathname.startsWith(rule.path)) continue;
    if (!rule.suffix) return pathname === rule.path;
    if (pathname.endsWith(rule.suffix)) return true;
  }
  return false;
}
