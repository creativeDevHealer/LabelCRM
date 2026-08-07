/**
 * Onboarding shortcut for users who arrive through a team invitation.
 *
 * The standard flow (profile → activity → CRM import → plan) exists to set a
 * new business up with its own workspace. None of it applies to someone
 * joining a workspace that already exists, and its final step is the paywall —
 * which an invited member should never see, because access inside the team
 * they joined comes from that team's subscription, not their own.
 *
 * Middleware gates every route on `user_metadata.onboarding_completed`
 * ([lib/supabase/middleware.ts]), so simply redirecting to /dashboard is not
 * enough: without the flag the request bounces straight back to /onboarding.
 * These helpers set it, and make the invited team the active one.
 *
 * Server-only.
 */

import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { CURRENT_TEAM_COOKIE, COOKIE_MAX_AGE_DAYS } from "@/lib/db/teams";

/** Make `teamId` the team the user is working in. */
export async function enterInvitedTeam(teamId: string): Promise<void> {
  const jar = await cookies();
  jar.set(CURRENT_TEAM_COOKIE, teamId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: COOKIE_MAX_AGE_DAYS * 24 * 60 * 60,
  });
}

/**
 * Mark an invited user as onboarded and drop them into their new team.
 *
 * Writes the name and phone captured on the invitation form, flips
 * `onboarding_completed` in both `profiles` (source of truth) and
 * `user_metadata` (the fast path middleware reads), then refreshes the
 * session.
 *
 * That refresh is not optional. `updateUser` persists metadata to the user
 * record but does NOT re-issue the access token in the cookie, so the next
 * request's middleware would still read `onboarding_completed: false` from a
 * stale JWT and bounce /dashboard → /onboarding forever. The standard flow hits
 * the same trap — see the same call in onboarding/migration/actions.ts.
 *
 * Returns an error string on failure, or null on success.
 */
export async function completeInvitedOnboarding(input: {
  userId: string;
  fullName: string;
  phone: string;
}): Promise<string | null> {
  const supabase = await createClient();

  const { error: profileErr } = await supabase
    .from("profiles")
    .update({
      ...(input.fullName ? { full_name: input.fullName } : {}),
      ...(input.phone ? { phone: input.phone } : {}),
      onboarding_completed: true,
    })
    .eq("id", input.userId);
  if (profileErr) return profileErr.message;

  const { error: metaErr } = await supabase.auth.updateUser({
    data: { onboarding_completed: true },
  });
  if (metaErr) return metaErr.message;

  const { error: refreshErr } = await supabase.auth.refreshSession();
  if (refreshErr) return refreshErr.message;

  return null;
}
