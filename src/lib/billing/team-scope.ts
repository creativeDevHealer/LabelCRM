/**
 * Team resolution for the service-role billing paths.
 *
 * Subscriptions are keyed by team, but the provisioning and renewal code runs
 * with the admin client outside any user session, so it can't use the
 * cookie-based `getCurrentTeamId()`. These helpers mirror the SQL
 * `personal_team_id()` — the earliest team a user owns — for the two cases
 * where a team has to be derived rather than read off the row:
 *
 *   - checkout sessions created before team-scoped billing shipped, which
 *     carry no team_id, and
 *   - trial eligibility checks, which are per person rather than per team.
 *
 * Server-only.
 */

import type { tryCreateAdminClient } from "@/lib/supabase/admin";

type AdminClient = NonNullable<ReturnType<typeof tryCreateAdminClient>>;

/** The user's personal team — the earliest team they own. Null when they own
 *  none, which the team backfill should make impossible. */
export async function personalTeamId(
  admin: AdminClient,
  userId: string,
): Promise<string | null> {
  const { data } = await admin
    .from("teams")
    .select("id")
    .eq("owner_user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle<{ id: string }>();
  return data?.id ?? null;
}

/**
 * Claim this person's one lifetime trial for `teamId`.
 *
 * Returns true only for the caller that actually inserted the grant. The
 * primary key on `user_id` makes this atomic, so two checkouts racing to start
 * a trial cannot both win. Trials are one per person rather than one per team
 * because a per-team trial would let anyone mint a fresh team for each new
 * free month.
 */
export async function claimTrialGrant(
  admin: AdminClient,
  userId: string,
  teamId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("billing_trial_grants")
    .upsert({ user_id: userId, team_id: teamId }, {
      onConflict: "user_id",
      ignoreDuplicates: true,
    })
    .select("user_id");
  if (error) {
    console.error("claimTrialGrant failed", error.message);
    return false;
  }
  // ignoreDuplicates → an existing grant returns no rows.
  return (data?.length ?? 0) > 0;
}

/** Whether this person has already consumed their lifetime trial. */
export async function trialAlreadyUsed(
  admin: AdminClient,
  userId: string,
): Promise<boolean> {
  const { data } = await admin
    .from("billing_trial_grants")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle<{ user_id: string }>();
  return Boolean(data);
}
