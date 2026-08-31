/**
 * The onboarding funnel's route order, and which parts of it survive
 * completion.
 *
 * Extracted from the middleware because getting this list wrong is invisible.
 * QA 31/08 §7 was reported as "skipping the Excel import also skips
 * Google / WhatsApp / Facebook", and the cause was one route missing from the
 * post-completion allowlist: `completeOnboarding` sets
 * `onboarding_completed = true` on the import step, and every `/onboarding/*`
 * route not named here is redirected to `/dashboard` from that moment on.
 * Nothing errors. The user simply never sees the screen.
 *
 * Client-safe: pure data, no imports, so the middleware (edge) and a test can
 * both read it.
 */

/**
 * The funnel in order. The first three run BEFORE `onboarding_completed` is
 * set; the last three run after it.
 */
export const ONBOARDING_FUNNEL = [
  "/onboarding/profile",
  "/onboarding/activity",
  "/onboarding/migration",
  "/onboarding/processing",
  "/onboarding/integrations",
  "/onboarding/plan",
] as const;

/**
 * Routes that must stay reachable to an already-onboarded user.
 *
 * `completeOnboarding` runs on the migration step, but the funnel continues for
 * three more screens: /processing does the import, /integrations offers Google,
 * WhatsApp and Facebook (§7), and /plan sells the subscription. Anything not
 * listed here is unreachable the instant the flag flips — which reads to the
 * user as a skipped step, not as an error.
 *
 * Derived from ONBOARDING_FUNNEL rather than retyped, so adding a screen after
 * /processing cannot silently omit it from the allowlist.
 */
export const POST_SIGNUP_ROUTES: ReadonlySet<string> = new Set(
  ONBOARDING_FUNNEL.slice(ONBOARDING_FUNNEL.indexOf("/onboarding/processing")),
);

/** Is this an onboarding route at all? */
export function isOnboardingRoute(pathname: string): boolean {
  return pathname === "/onboarding" || pathname.startsWith("/onboarding/");
}

/** Does this route run after `onboarding_completed` is set? */
export function isPostSignupRoute(pathname: string): boolean {
  return POST_SIGNUP_ROUTES.has(pathname);
}
