import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { bypassesSessionAuth } from "@/lib/auth/session-bypass-routes";
import {
  ANONYMOUS_ONBOARDING_ROUTES,
  POST_SIGNUP_ONBOARDING_START,
  isOnboardingRoute,
  isPostSignupRoute,
} from "@/lib/onboarding/funnel";

const PUBLIC_ROUTES = [
  "/login",
  "/signup",
  "/verify",
  "/forgot-password",
  "/reset-password",
  "/auth", // /auth/callback, /auth/signout, ...
  "/sign", // /sign/<token> — recipient-facing signing page
  "/invite", // /invite/<token> — team invitation accept / signup
  // Public legal documents, linked from the landing/auth footers. These must
  // stay reachable logged-out: the accessibility statement in particular has
  // to be available to anyone, and bouncing it to /login would defeat it.
  "/accessibility",
  "/terms",
  "/privacy",
  // Meta requires the data-deletion instructions to be reachable without
  // logging in — their reviewer opens it cold, and so does someone who has
  // already removed the app and therefore CANNOT sign in. Bouncing this to
  // /login fails App Review.
  "/data-deletion",
];

const isPublic = (pathname: string) =>
  PUBLIC_ROUTES.some((p) => pathname === p || pathname.startsWith(`${p}/`)) ||
  // Dev Corrections 13 — the onboarding questionnaire comes before Sign Up.
  ANONYMOUS_ONBOARDING_ROUTES.has(pathname) ||
  bypassesSessionAuth(pathname);

// The funnel's route order and its post-completion allowlist live in
// lib/onboarding/funnel so they can be tested — see the note there on why a
// wrong entry in that list is invisible rather than loud.

/**
 * The Super Admin console (Super Admin spec §3).
 *
 * Exempt from the onboarding funnel: an admin account that never completed the
 * customer onboarding flow would otherwise be bounced from /admin to
 * /onboarding forever. Access itself is enforced server-side by
 * `requireSuperAdmin()` in the console layout — this only stops the redirect
 * from firing first.
 */
const isAdminRoute = (pathname: string) =>
  pathname === "/admin" || pathname.startsWith("/admin/");

/**
 * Refresh the auth session on every request and gate protected routes.
 *
 * Returns a NextResponse with the latest session cookies attached.
 * Must be called from middleware so cookies stay in sync between
 * server and browser.
 */
export async function updateSession(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Server-to-server routes authenticate via API keys, cron secrets,
  // webhook HMAC, or OAuth state — skip session refresh entirely.
  if (bypassesSessionAuth(pathname)) {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Local JWT verification — validates the signature against the project's
  // cached JWKS public key. No network call to Supabase auth, unlike
  // `getUser()`. The SDK still refreshes near-expired tokens and pushes new
  // cookies through the `setAll` callback above.
  const { data: claimsData, error: claimsError } =
    await supabase.auth.getClaims();

  if (claimsError) {
    // Stale session — the refresh token in the cookie has been rotated,
    // revoked, or never existed. Drop the local session so this request's
    // downstream server components (and future requests) don't keep retrying
    // the refresh and spamming the log with `refresh_token_not_found`. The
    // `setAll` callback above will write deletion cookies onto both the
    // mutated request (visible to server components) and the response
    // (visible to the browser).
    await supabase.auth.signOut({ scope: "local" }).catch(() => {});
  }

  const claims = claimsData?.claims;
  const userId = claims?.sub;
  const userMetadata = claims?.user_metadata as
    | { onboarding_completed?: boolean }
    | undefined;

  // Unauthenticated request to a protected page → bounce to /login.
  if (!userId && !isPublic(pathname) && pathname !== "/") {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }

  if (userId) {
    const onboarded = userMetadata?.onboarding_completed === true;

    // Authenticated user hitting a public auth page → punt them forward.
    if (
      pathname === "/login" ||
      pathname === "/signup" ||
      pathname === "/verify"
    ) {
      const url = request.nextUrl.clone();
      // Not onboarded = signed up mid-flow: resume after the Sign Up step.
      url.pathname = onboarded ? "/dashboard" : POST_SIGNUP_ONBOARDING_START;
      url.search = "";
      return NextResponse.redirect(url);
    }

    // Pending onboarding → force them through it before anything else.
    if (!onboarded && !isOnboardingRoute(pathname) && !isAdminRoute(pathname)) {
      const url = request.nextUrl.clone();
      // They have an account, so Sign Up is behind them: resume there (that
      // step returns to the questionnaire if its answers are missing).
      url.pathname = POST_SIGNUP_ONBOARDING_START;
      url.search = "";
      return NextResponse.redirect(url);
    }

    // Already onboarded but trying to revisit onboarding → bounce home.
    //
    // Exception: the tail of the funnel runs *after* `onboarding_completed` is
    // flipped to true, so those routes must stay reachable to an onboarded
    // user or they are skipped rather than shown.
    //
    // QA 31/08 §7 — /onboarding/integrations was missing from this list, and
    // that (not the דלג button) is what "skipping the Excel step also skips
    // Google / WhatsApp / Facebook" actually was. `completeOnboarding` sets the
    // flag, /processing refreshes the session and pushes to /integrations, and
    // this branch then redirected straight to /dashboard. It fired whether the
    // import was completed OR skipped — nobody was reaching the integrations
    // step at all, and /onboarding/plan after it was equally unreachable.
    if (onboarded && isOnboardingRoute(pathname) && !isPostSignupRoute(pathname)) {
      const url = request.nextUrl.clone();
      url.pathname = "/dashboard";
      url.search = "";
      return NextResponse.redirect(url);
    }
  }

  return supabaseResponse;
}
