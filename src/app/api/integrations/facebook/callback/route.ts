/**
 * Facebook Lead Forms — OAuth callback.
 *
 * Receives the FB redirect with `code` + `state`. Verifies state cookie,
 * exchanges the code for a long-lived user token, fetches the user's
 * pages (with page access tokens), and persists everything. Then bounces
 * back to whichever dashboard page started the flow.
 *
 * Page WEBHOOK SUBSCRIPTION isn't done here — the user picks which
 * pages to monitor in the UI, then the toggle action subscribes/
 * unsubscribes individually. Connecting alone doesn't auto-subscribe
 * all pages (that could be 50+ for an agency account).
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  exchangeCodeForLongLivedToken,
  getFacebookUserProfile,
  getGrantedScopes,
  listUserPages,
  saveFacebookConfig,
} from "@/lib/facebook/client";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamId } from "@/lib/db/teams";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");
  const errorReason = url.searchParams.get("error_reason");

  const origin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || url.origin;

  const jar = await cookies();
  const returnPath =
    jar.get("fb_oauth_from")?.value || "/dashboard/integrations";
  jar.delete("fb_oauth_from");

  const back = (suffix: string) => {
    const sep = returnPath.includes("?") ? "&" : "?";
    const clean = suffix.startsWith("?") ? suffix.slice(1) : suffix;
    return NextResponse.redirect(`${origin}${returnPath}${sep}${clean}`);
  };

  if (error) {
    return back(
      `?fb=error&reason=${encodeURIComponent(errorReason ?? error)}`,
    );
  }
  if (!code) return back("?fb=error&reason=no_code");

  const cookieState = jar.get("fb_oauth_state")?.value;
  if (!cookieState || cookieState !== state) {
    return back("?fb=error&reason=state_mismatch");
  }
  jar.delete("fb_oauth_state");

  const redirectUri = `${origin}/api/integrations/facebook/callback`;

  try {
    // 1. Exchange code → long-lived user token.
    const tokens = await exchangeCodeForLongLivedToken({ code, redirectUri });

    // 2. Fetch the FB user profile so we can show "מחובר ל-{name}".
    const profile = await getFacebookUserProfile(tokens.access_token);

    // 3. Save the user_integrations config row, persisting the scopes
    //    the user actually granted (they may decline some).
    const scopes = await getGrantedScopes(tokens.access_token).catch(() => []);
    await saveFacebookConfig({
      user_access_token: tokens.access_token,
      user_id: profile.id,
      user_name: profile.name,
      expires_at: tokens.expires_at,
      scopes,
    });

    // 4. Fetch the user's pages and upsert them into facebook_pages.
    // Each row carries its OWN access token (per-page, not user).
    const pages = await listUserPages(tokens.access_token);
    if (pages.length > 0) {
      const supabase = await createClient();
      const { data: claims } = await supabase.auth.getClaims();
      const userId = claims?.claims?.sub;
      if (userId) {
        // Re-connecting must NOT disturb pages we already track. Writing a
        // flat `is_subscribed: false` here reset every page's toggle on each
        // reconnect (users reconnect whenever the token lapses or they
        // re-grant pages) — the page stayed subscribed on Meta's side while
        // our processor, which filters on is_subscribed, dropped every
        // incoming lead without a trace. Same for team_id: leads must keep
        // landing in the team chosen at first connect, not silently move to
        // whichever team happens to be active during a reconnect.
        const { data: existing } = await supabase
          .from("facebook_pages")
          .select("page_id, is_subscribed, team_id")
          .eq("workspace_user_id", userId);
        const previous = new Map(
          (existing ?? []).map((r) => [
            r.page_id as string,
            {
              isSubscribed: r.is_subscribed as boolean,
              teamId: (r.team_id as string | null) ?? null,
            },
          ]),
        );
        // Leads from newly-added pages land in the team that is selected
        // when the integration is connected.
        const currentTeamId = await getCurrentTeamId();
        await supabase.from("facebook_pages").upsert(
          pages.map((p) => {
            const prev = previous.get(p.id);
            return {
              workspace_user_id: userId,
              team_id: prev?.teamId ?? currentTeamId,
              page_id: p.id,
              page_name: p.name,
              page_access_token: p.access_token,
              // Preserve an existing toggle; default new pages to off so
              // nothing starts forwarding leads without the user asking.
              is_subscribed: prev?.isSubscribed ?? false,
            };
          }),
          { onConflict: "workspace_user_id,page_id" },
        );
      }
    }

    return back("?fb=connected");
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unknown";
    return back(`?fb=error&reason=${encodeURIComponent(msg)}`);
  }
}
