import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { postAuthDestination } from "@/lib/auth/redirects";
import { recordActivity } from "@/lib/activity-log";
import { trackLogin } from "@/lib/analytics/login";
import { trackEvent } from "@/lib/analytics/events";

/** An account created this recently is signing UP, not in: Supabase creates
 *  the user during this very OAuth exchange. Generous, because the event id
 *  is per user (`cr_<id>`), so Meta collapses any repeat. */
const NEW_ACCOUNT_WINDOW_MS = 10 * 60 * 1000;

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

  // Audit trail — OAuth + magic-link sign-ins land here. Same write
  // as the password-auth path so the activity grid shows every kind
  // of sign-in, not just the email/password ones.
  if (user) {
    const meta = user.user_metadata ?? {};
    await recordActivity({
      status: "success",
      userId: user.id,
      actorEmail: user.email ?? "",
      actorName:
        (meta.full_name as string | undefined) ??
        (meta.name as string | undefined) ??
        "",
    });
    // §41 user_logged_in — same event for Google and magic-link sign-ins, so
    // the console's login history is not silently password-only.
    await trackLogin({ userId: user.id, method: "oauth" });
  }

  // Open-redirect guard: `next` must be a strictly relative path so
  // an attacker can't pass `next=//evil.com` (protocol-relative) or
  // `next=https://evil.com` (absolute) and steal the authenticated
  // user's bounce. Only single-slash relative paths are honored.
  const safeNext =
    next && next.startsWith("/") && !next.startsWith("//") ? next : null;

  const destination =
    safeNext &&
    (safeNext.startsWith("/invite/") ||
      safeNext.startsWith("/sign/") ||
      user?.user_metadata?.onboarding_completed === true)
      ? safeNext
      : postAuthDestination(user);

  const response = NextResponse.redirect(`${origin}${destination}`);

  // Meta CompleteRegistration for Google sign-ups. The email path sets this
  // cookie after the OTP verify (verify/actions.ts); a Google sign-up never
  // passes through verify, so registrations through Google were never
  // reported — while their Subscribe was, leaving Meta with more subscribers
  // than registrations. MetaFunnelFlags fires the event on the next page.
  const createdAt = user?.created_at ? Date.parse(user.created_at) : NaN;
  if (user && Date.now() - createdAt < NEW_ACCOUNT_WINDOW_MS) {
    response.cookies.set("meta_cr", user.id, {
      path: "/",
      maxAge: 300,
      httpOnly: false,
      sameSite: "lax",
    });
    // Console funnel. A Google sign-up passes "code sent" and "code verified"
    // in one go (Google vouches for the address), so it records both — else
    // every Google registration would look like it vanished between steps.
    // Invitation sign-ups skip onboarding and are not acquisition.
    if (!safeNext?.startsWith("/invite/")) {
      await trackEvent({ type: "user_signed_up", userId: user.id, source: "google" });
      await trackEvent({ type: "email_verified", userId: user.id, source: "google" });
    }
  }

  return response;
}
