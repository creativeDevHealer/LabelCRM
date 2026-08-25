/**
 * Facebook Lead Forms — connect handler.
 *
 * GET /api/integrations/facebook/connect?from=<dashboard-path>
 *   → 302 to Facebook's OAuth dialog.
 *
 * Mirrors the Google Calendar connect handler's CSRF pattern: random
 * state cookie verified on callback, sanitized `from` for the bounce.
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import crypto from "node:crypto";
import { buildFacebookAuthUrl } from "@/lib/facebook/client";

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
  const redirectUri = `${origin}/api/integrations/facebook/callback`;

  const state = crypto.randomBytes(24).toString("hex");
  const url = buildFacebookAuthUrl({ redirectUri, state });

  // Where to bounce after callback. Open-redirect guard — only
  // /dashboard paths allowed.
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
        /* invalid referer — fall through */
      }
    }
  }

  const jar = await cookies();
  jar.set("fb_oauth_state", state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 10,
    path: "/",
  });
  jar.set("fb_oauth_from", returnPath, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 10,
    path: "/",
  });

  return NextResponse.redirect(url);
}
