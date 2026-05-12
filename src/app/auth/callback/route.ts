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

  const destination =
    next && user?.user_metadata?.onboarding_completed === true
      ? next
      : postAuthDestination(user);

  return NextResponse.redirect(`${origin}${destination}`);
}
