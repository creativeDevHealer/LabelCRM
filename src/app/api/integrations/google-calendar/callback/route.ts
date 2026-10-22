/**
 * Spec 9.1 — Google Calendar OAuth callback.
 *
 * Google redirects here after the user consents. We:
 *   1. Verify the state cookie matches.
 *   2. Exchange `code` for access + refresh tokens.
 *   3. Persist them on the `user_integrations` row.
 *   4. Bounce the user back to the page they started from
 *      (cookie `gcal_oauth_from`, set by the /connect handler) with
 *      `?gcal=connected` so the originating page's `gcal=*` effect
 *      can pick it up.
 *
 * If the cookie isn't set (e.g. cookie expired, or someone hit the
 * callback URL directly), we fall back to /dashboard/integrations.
 *
 * Errors → same return path, but with `?gcal=error&reason=...` so
 * the page can render the failure inline.
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  exchangeCodeForTokens,
  saveGoogleCalendarConfig,
} from "@/lib/google-calendar/client";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  const origin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || url.origin;

  const jar = await cookies();
  // Where to bounce back. The /connect handler stashed this; it's
  // already been sanitized to a /dashboard path so safe to use.
  const returnPath =
    jar.get("gcal_oauth_from")?.value || "/dashboard/integrations";
  // Don't re-use the cookie after this redirect — one-shot.
  jar.delete("gcal_oauth_from");

  const back = (suffix: string) => {
    // Merge our suffix with any existing query string on the return
    // path so we don't clobber the user's prior filters/state.
    const sep = returnPath.includes("?") ? "&" : "?";
    // Strip the leading `?` from suffix since we already added `sep`.
    const cleanSuffix = suffix.startsWith("?") ? suffix.slice(1) : suffix;
    return NextResponse.redirect(
      `${origin}${returnPath}${sep}${cleanSuffix}`,
    );
  };

  if (error) return back(`?gcal=error&reason=${encodeURIComponent(error)}`);
  if (!code) return back(`?gcal=error&reason=no_code`);

  const cookieState = jar.get("gcal_oauth_state")?.value;
  // Best-effort CSRF defense — Google's OAuth flow uses `state` for
  // exactly this purpose.
  if (!cookieState || cookieState !== state) {
    return back(`?gcal=error&reason=state_mismatch`);
  }
  jar.delete("gcal_oauth_state");

  const redirectUri = `${origin}/api/integrations/google-calendar/callback`;

  try {
    const tokens = await exchangeCodeForTokens({ code, redirectUri });
    if (!tokens.refresh_token) {
      // Google only returns a refresh_token on FIRST consent. If the
      // user already granted before, we have to revoke + reconnect.
      return back(`?gcal=error&reason=no_refresh_token`);
    }
    await saveGoogleCalendarConfig({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      expiry: tokens.expiry,
      email: tokens.email,
      calendar_id: "primary",
    });
    // Unified "Google" connection: the same grant includes gmail.send, so
    // mirror the tokens onto the 'gmail' integration row that the email
    // broadcast consumer reads — one Google connect powers calendar + email.
    const { upsertUserIntegration } = await import("@/lib/db/integrations");
    await upsertUserIntegration({
      integrationId: "gmail",
      state: "connected",
      config: {
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        expiry: tokens.expiry,
        email: tokens.email ?? "",
      },
    });
    // BUG-014 — reconnecting re-adds the Google calendars this account had
    // removed from Label; the full import below dedupes on the event id.
    const { clearMyRemovedGoogleCalendars } = await import(
      "@/lib/google-calendar/removed-calendars"
    );
    await clearMyRemovedGoogleCalendars();
    // Initial full sync immediately after connect.
    const { syncGoogleCalendarAction } = await import(
      "@/app/dashboard/integrations/google-calendar-actions"
    );
    await syncGoogleCalendarAction();
    return back(`?gcal=connected`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unknown";
    return back(`?gcal=error&reason=${encodeURIComponent(msg)}`);
  }
}
