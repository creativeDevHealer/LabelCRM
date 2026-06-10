import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { postAuthDestination } from "@/lib/auth/redirects";

/**
 * OAuth + magic-link callback. Supabase redirects here with a `code` after the
 * user authenticates with Google or clicks an email link. We exchange the code
 * for a session and forward the user — honoring an explicit `next` only when
 * onboarding is complete; otherwise we route them through onboarding first.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next");

  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=missing_code`);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent(error.message)}`,
    );
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Open-redirect guard: `next` must be a strictly relative path so
  // an attacker can't pass `next=//evil.com` (protocol-relative) or
  // `next=https://evil.com` (absolute) and steal the authenticated
  // user's bounce. Only single-slash relative paths are honored.
  const safeNext =
    next && next.startsWith("/") && !next.startsWith("//") ? next : null;

  const destination =
    safeNext && user?.user_metadata?.onboarding_completed === true
      ? safeNext
      : postAuthDestination(user);

  return NextResponse.redirect(`${origin}${destination}`);
}
