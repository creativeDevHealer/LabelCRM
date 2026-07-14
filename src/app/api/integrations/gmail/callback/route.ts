/**
 * Dev Corrections §9.1 — Gmail OAuth callback. Verifies the CSRF state
 * cookie, exchanges the code, persists tokens on the user_integrations
 * 'gmail' row, and bounces back to the page that started the flow.
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { exchangeCodeForTokens } from "@/lib/google-calendar/client";
import { upsertUserIntegration } from "@/lib/db/integrations";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  const origin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || url.origin;

  const jar = await cookies();
  const returnPath =
    jar.get("gmail_oauth_from")?.value || "/dashboard/integrations";
  const expectedState = jar.get("gmail_oauth_state")?.value;
  jar.delete("gmail_oauth_from");
  jar.delete("gmail_oauth_state");

  const back = (suffix: string) =>
    NextResponse.redirect(`${origin}${returnPath}${suffix}`);

  if (error) return back(`?gmail=error&reason=${encodeURIComponent(error)}`);
  if (!code || !state || state !== expectedState) {
    return back("?gmail=error&reason=state_mismatch");
  }

  try {
    const tokens = await exchangeCodeForTokens({
      code,
      redirectUri: `${origin}/api/integrations/gmail/callback`,
    });
    const res = await upsertUserIntegration({
      integrationId: "gmail",
      state: "connected",
      config: {
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        expiry: tokens.expiry,
        email: tokens.email ?? "",
      },
    });
    if (res.error) {
      return back(`?gmail=error&reason=${encodeURIComponent(res.error)}`);
    }
    return back("?gmail=connected");
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unknown";
    return back(`?gmail=error&reason=${encodeURIComponent(msg)}`);
  }
}
