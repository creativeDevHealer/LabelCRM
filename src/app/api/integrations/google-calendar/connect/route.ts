/**
 * Spec 9.1 — Google Calendar connect handler.
 *
 * GET /api/integrations/google-calendar/connect?from=<path>
 *   → 302 to Google's consent screen with our redirect URI + state.
 *
 * The state cookie pairs with the `state` in the callback to defend
 * against CSRF on the redirect URI. The `from` cookie stashes the
 * dashboard path the user started from (e.g. `/dashboard/calendar`)
 * so the callback bounces them back THERE, not to a default page.
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import crypto from "node:crypto";
import { buildGoogleAuthUrl } from "@/lib/google-calendar/client";
import { createClient } from "@/lib/supabase/server";
import { googleSignInEmail } from "@/lib/auth/google-identity";

// Dev Corrections §32-§35 — the onboarding integration steps bounce through
// the same OAuth routes, so the allowlist covers /onboarding as well as
// /dashboard. Both are first-party app paths; the guard exists to stop an
// open redirect to another ORIGIN, which a leading-slash path cannot express.
function isAllowedReturnPath(path: string): boolean {
  return path.startsWith("/dashboard") || path.startsWith("/onboarding");
}

export async function GET(req: Request) {
  const reqUrl = new URL(req.url);
  const origin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || reqUrl.origin;
  const redirectUri = `${origin}/api/integrations/google-calendar/callback`;

  // A user who signed in with Google gets that account pre-selected, so the
  // connect is a single consent screen with no account chooser.
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const loginHint = googleSignInEmail(claimsData?.claims) ?? undefined;

  const state = crypto.randomBytes(24).toString("hex");
  const url = buildGoogleAuthUrl({
    redirectUri,
    state,
    prompt: "consent",
    loginHint,
  });

  // Resolve where to return after OAuth completes. Priority:
  //   1. ?from=<path> query param (caller passed it explicitly)
  //   2. Referer header (the page that linked here)
  //   3. /dashboard/integrations (sane fallback)
  // We accept only relative dashboard paths to avoid being used as
  // an open-redirect for arbitrary URLs.
  const fromParam = reqUrl.searchParams.get("from");
  let returnPath = "/dashboard/integrations";
  if (fromParam && isAllowedReturnPath(fromParam)) {
    returnPath = fromParam;
  } else {
    const referer = req.headers.get("referer");
    if (referer) {
      try {
        const refUrl = new URL(referer);
        if (
          refUrl.origin === origin &&
          isAllowedReturnPath(refUrl.pathname)
        ) {
          returnPath = refUrl.pathname + refUrl.search;
        }
      } catch {
        /* invalid referer — fall through to default */
      }
    }
  }

  const jar = await cookies();
  jar.set("gcal_oauth_state", state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 10, // 10 min
    path: "/",
  });
  jar.set("gcal_oauth_from", returnPath, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 10,
    path: "/",
  });

  return NextResponse.redirect(url);
}
