import "server-only";

/**
 * What the full-page paywall needs to know about WHO is looking at it.
 *
 * Two facts the plan cards alone can't cover:
 *
 * 1. Only a team's owner may buy for it (`resolveBillingTeam`). Showing an
 *    invited member two purchase buttons that answer "רק בעל הצוות יכול
 *    לרכוש מנוי עבור הצוות" is a dead end — they need the owner's name, not
 *    a pricing table.
 *
 * 2. The paywall REPLACES the dashboard shell, and the team switcher lived in
 *    that shell's header. `listMyTeamsAction` is deliberately not billing-
 *    gated for exactly this reason — "a member whose own personal team is
 *    unpaid would otherwise ... be stranded there, unable to reach the paid
 *    team they belong to" — so the paywall has to carry its own switcher or
 *    it reintroduces the stranding that comment guards against.
 *
 * Server-only.
 */

import { createClient } from "@/lib/supabase/server";
import { getCurrentTeam, listMyTeams } from "@/lib/db/teams";

export type PaywallTeamOption = {
  id: string;
  name: string;
  isOwner: boolean;
};

export type PaywallContext = {
  teamId: string | null;
  teamName: string;
  /** Whether the viewer is allowed to buy for this team at all. */
  isOwner: boolean;
  /** Who to ask when the viewer isn't the owner. Null when unresolvable. */
  owner: { name: string; email: string } | null;
  /** Every team the viewer belongs to, including the gated one. */
  teams: PaywallTeamOption[];
};

type MemberProfile = {
  user_id: string;
  full_name: string | null;
  email: string | null;
};

/**
 * Identity of the team's owner, via the security-definer
 * `team_member_profiles` RPC. A plain select on `profiles` cannot work here:
 * its RLS is `auth.uid() = id`, so a member reading their owner's row gets
 * nothing back (see 20260807120000_team_member_profiles.sql).
 */
async function resolveOwner(
  teamId: string,
  ownerUserId: string,
): Promise<{ name: string; email: string } | null> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("team_member_profiles", {
    p_team_id: teamId,
  });
  const row = ((data ?? []) as MemberProfile[]).find(
    (r) => r.user_id === ownerUserId,
  );
  const name = row?.full_name?.trim() ?? "";
  const email = row?.email?.trim() ?? "";
  if (!name && !email) return null;
  return { name, email };
}

export async function resolvePaywallContext(
  userId: string,
): Promise<PaywallContext> {
  const [team, teams] = await Promise.all([getCurrentTeam(), listMyTeams()]);

  if (!team) {
    return { teamId: null, teamName: "", isOwner: false, owner: null, teams };
  }

  const isOwner = team.ownerUserId === userId;
  return {
    teamId: team.id,
    teamName: team.name,
    isOwner,
    // Only worth a query when the viewer actually needs someone to chase.
    owner: isOwner ? null : await resolveOwner(team.id, team.ownerUserId),
    teams,
  };
}
