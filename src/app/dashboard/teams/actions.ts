"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import {
  CURRENT_TEAM_COOKIE,
  COOKIE_MAX_AGE_DAYS,
  acceptInvitation,
  countOwnedTeams,
  createInvitation,
  createTeam,
  getCurrentTeam,
  isTeamMemberEmail,
  listMyTeams,
  listTeamInvitations,
  listTeamMembers,
  lookupInvitationByToken,
  removeMembership,
  renameTeam,
  revokeInvitation,
  updateMembershipRole,
  MAX_OWNED_TEAMS,
  type TeamInvitation,
  type TeamWithRole,
} from "@/lib/db/teams";
import {
  buildInvitationUrl,
  sendInvitationEmail,
} from "@/lib/teams/send-invitation-email";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";
import { reconcileTeamSeatsBestEffort } from "@/lib/billing/seat-sync";
import { tryCreateAdminClient } from "@/lib/supabase/admin";

/* ===========================================================================
 * Server actions exposed to client components for the team-management UX.
 *
 * Two surfaces:
 *   - the dashboard header's TeamSwitcher (list + switch)
 *   - the team-management page under /dashboard/users (invite + revoke +
 *     remove + list)
 *
 * Each action is a server boundary — no client code touches Supabase
 * directly; RLS still enforces ownership / membership, the actions just
 * wrap the queries with friendly Hebrew error messages.
 * ========================================================================= */

/* ---------------------------------------------------------------------------
 * Listing + switching
 * ------------------------------------------------------------------------- */

/**
 * Deliberately NOT billing-gated. Now that the paywall is per team, a member
 * whose own personal team is unpaid would otherwise get an empty switcher and
 * be stranded there, unable to reach the paid team they belong to. The team
 * list is navigation, not CRM data, and RLS still limits it to teams the user
 * actually belongs to.
 */
export async function listMyTeamsAction(): Promise<{
  teams: TeamWithRole[];
  currentTeamId: string | null;
}> {
  const teams = await listMyTeams();
  const current = await getCurrentTeam();
  return { teams, currentTeamId: current?.id ?? null };
}

/**
 * How many more companies this user may create — QA 31/08 §9.
 *
 * Read by the switcher so the "new company" entry can show "3/10" and disable
 * itself at the cap, instead of offering an action that is guaranteed to fail.
 */
export async function teamCapacityAction(): Promise<{
  owned: number;
  max: number;
}> {
  return { owned: await countOwnedTeams(), max: MAX_OWNED_TEAMS };
}

/**
 * Create a team and switch into it — QA 31/08 §9.
 *
 * Deliberately NOT billing-gated, for the same reason `listMyTeamsAction` is
 * not: the gate is per team, and the team being created does not exist yet.
 * Gating on the CURRENT team would mean a user whose first company lapsed
 * could not open a second one — while §11 wants exactly that second
 * subscription. The new team is paywalled on arrival, which is the correct
 * place for the ask.
 *
 * Switching in as part of the same action is the behaviour that makes it feel
 * finished: creating a company and being left looking at the previous one
 * reads as a failure.
 */
export async function createTeamAction(name: string): Promise<{
  teamId?: string;
  error?: string;
}> {
  const { team, error } = await createTeam(name);
  if (error || !team) return { error: error ?? "יצירת הצוות נכשלה" };

  const jar = await cookies();
  jar.set(CURRENT_TEAM_COOKIE, team.id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: COOKIE_MAX_AGE_DAYS * 24 * 60 * 60,
  });
  revalidatePath("/", "layout");
  return { teamId: team.id };
}

export async function switchTeamAction(teamId: string): Promise<{
  ok?: boolean;
  error?: string;
}> {
  // RLS enforces that the user belongs to this team. If they don't,
  // the membership lookup below returns nothing and we refuse.
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { error: "Not signed in" };

  const { data: m } = await supabase
    .from("team_memberships")
    .select("id")
    .eq("user_id", userId)
    .eq("team_id", teamId)
    .maybeSingle();
  if (!m) return { error: "אין לך גישה לצוות זה" };

  const jar = await cookies();
  jar.set(CURRENT_TEAM_COOKIE, teamId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: COOKIE_MAX_AGE_DAYS * 24 * 60 * 60,
  });
  // Force a full revalidation — every page is potentially team-scoped.
  revalidatePath("/", "layout");
  return { ok: true };
}

/** An ILIKE pattern matching `value` exactly, case-insensitively. Roster
 *  emails are stored as typed, invitations lowercased. */
function likeExact(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/* ---------------------------------------------------------------------------
 * Invitation creation — admin sends an email to invite someone.
 * ------------------------------------------------------------------------- */

export async function createInvitationAction(input: {
  teamId: string;
  email: string;
  roleId: string | null;
}): Promise<{ invitation?: TeamInvitation; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const email = input.email.trim().toLowerCase();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return { error: "כתובת מייל לא תקינה" };
  }

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const inviterUserId = claims?.claims?.sub;
  if (!inviterUserId) return { error: "Not signed in" };

  // Verify the caller owns the team they're inviting into. RLS would
  // catch a sneaky teamId in the insert, but we want a clean error
  // message rather than a constraint-violation toast.
  const { data: team } = await supabase
    .from("teams")
    .select("id, name, owner_user_id")
    .eq("id", input.teamId)
    .maybeSingle<{ id: string; name: string; owner_user_id: string }>();
  if (!team || team.owner_user_id !== inviterUserId) {
    return { error: "אין הרשאה להזמין לצוות זה" };
  }

  // Refuse to invite somebody who is already in the team. Accepting such an
  // invitation is a no-op — the membership already exists — so the row would
  // sit "pending" for good while the person visibly has access, which is
  // indistinguishable from a broken invite.
  const alreadyIn = await isTeamMemberEmail(input.teamId, email);
  if (alreadyIn) {
    return { error: "המשתמש כבר חבר בצוות" };
  }

  const res = await createInvitation({
    teamId: input.teamId,
    email,
    roleId: input.roleId,
  });
  if (res.error || !res.invitation) {
    return { error: res.error ?? "יצירת ההזמנה נכשלה" };
  }

  // Put them on the User Management roster straight away, as "pending".
  // Previously an invitation wrote only an invitation row, so the invitee was
  // invisible on the page the owner uses to assign a role or deactivate them —
  // even after they accepted and could read team data. `accept_team_invitation`
  // flips this row to active.
  //
  // Best-effort: the invitation itself is already created, and failing here
  // would strand the owner with no way to resend.
  {
    const { data: role } = input.roleId
      ? await supabase
          .from("team_roles")
          .select("name")
          .eq("id", input.roleId)
          .maybeSingle<{ name: string }>()
      : { data: null };
    // BUG-005 — this used to be an upsert on `workspace_user_id,email`. The
    // only unique index is on `(workspace_user_id, lower(email)) WHERE
    // email <> ''`, which ON CONFLICT cannot infer from those columns, so
    // every call failed and only logged. The row the add-user dialog had just
    // inserted as 'active' therefore stayed 'active' — and billed a seat for
    // someone who had not accepted. Look the row up instead.
    const { data: existing } = await supabase
      .from("team_members")
      .select("id, status")
      .eq("workspace_user_id", team.owner_user_id)
      .ilike("email", likeExact(email))
      .maybeSingle<{ id: string; status: string }>();
    const { error: rosterErr } = existing
      ? await supabase
          .from("team_members")
          .update({
            role_id: input.roleId,
            role_name: role?.name ?? "",
            // Someone already active on this owner's roster (a member of
            // another of their teams) stays active: flipping them to pending
            // would end the memberships they already hold.
            ...(existing.status === "active" ? {} : { status: "pending" }),
          })
          .eq("id", existing.id)
      : await supabase.from("team_members").insert({
          workspace_user_id: team.owner_user_id,
          email,
          full_name: "",
          role_id: input.roleId,
          role_name: role?.name ?? "",
          status: "pending",
        });
    if (rosterErr) {
      console.error("[teams] roster write failed", rosterErr.message);
    }
  }

  // Fetch the inviter's profile for a personalized email "from" line.
  const { data: inviterProfile } = await supabase
    .from("profiles")
    .select("full_name")
    .eq("id", inviterUserId)
    .maybeSingle();
  const inviterName = inviterProfile?.full_name?.trim() || "";

  // Fire the invitation email. We don't block the action on email
  // send success — the invitation row is the source of truth, and the
  // admin can always copy the invite URL from the pending list if
  // delivery fails. Email errors are logged to the action result so
  // the UI can show "sent" vs "could not send" vs "no email service".
  const sendResult = await sendInvitationEmail({
    toEmail: email,
    teamName: team.name,
    inviterName,
    inviteUrl: buildInvitationUrl(res.invitation.token),
    roleName: res.invitation.roleName,
  });

  revalidatePath("/dashboard/users");
  return {
    invitation: res.invitation,
    error: sendResult.sent ? undefined : `הזמנה נוצרה אך שליחת המייל נכשלה: ${sendResult.reason}`,
  };
}

/* ---------------------------------------------------------------------------
 * Invitation lifecycle — revoke, accept, lookup
 * ------------------------------------------------------------------------- */

export async function revokeInvitationAction(id: string): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const supabase = await createClient();
  const { data: inv } = await supabase
    .from("team_invitations")
    .select("team_id, email")
    .eq("id", id)
    .maybeSingle<{ team_id: string; email: string }>();
  const res = await revokeInvitation(id);
  if (!res.error && inv) {
    // BUG-005 — the invitee's roster row was created as 'pending' with the
    // invitation. Once nothing is outstanding for them it is an orphan that
    // would sit on User Management forever, so it goes with the invitation.
    await dropOrphanedPendingRosterRow(inv.team_id, inv.email);
    await reconcileTeamSeatsBestEffort(inv.team_id);
  }
  revalidatePath("/dashboard/users");
  return res;
}

/** Delete the owner's 'pending' roster row for this email when none of the
 *  owner's teams still has an outstanding invitation for it. Never touches
 *  an active row. Best-effort. */
async function dropOrphanedPendingRosterRow(
  teamId: string,
  email: string,
): Promise<void> {
  try {
    const supabase = await createClient();
    const { data: team } = await supabase
      .from("teams")
      .select("owner_user_id")
      .eq("id", teamId)
      .maybeSingle<{ owner_user_id: string }>();
    if (!team) return;
    const { data: owned } = await supabase
      .from("teams")
      .select("id")
      .eq("owner_user_id", team.owner_user_id);
    const teamIds = ((owned ?? []) as { id: string }[]).map((t) => t.id);
    const { data: still } = await supabase
      .from("team_invitations")
      .select("id")
      .in("team_id", teamIds.length ? teamIds : [teamId])
      .eq("email_lower", email.trim().toLowerCase())
      .is("accepted_at", null)
      .is("revoked_at", null)
      .limit(1);
    if ((still ?? []).length > 0) return;
    await supabase
      .from("team_members")
      .delete()
      .eq("workspace_user_id", team.owner_user_id)
      .eq("status", "pending")
      .ilike("email", likeExact(email.trim()));
  } catch (err) {
    console.error(
      "[teams] pending roster cleanup failed",
      err instanceof Error ? err.message : String(err),
    );
  }
}

export async function acceptInvitationAction(token: string): Promise<{
  team?: { id: string; name: string };
  error?: string;
}> {
  const res = await acceptInvitation(token);
  if (res.error || !res.team) return res;

  // Per the spec — switch the user straight into the team they just
  // joined so they see its data without an extra click.
  const jar = await cookies();
  jar.set(CURRENT_TEAM_COOKIE, res.team.id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: COOKIE_MAX_AGE_DAYS * 24 * 60 * 60,
  });
  revalidatePath("/", "layout");
  return res;
}

export async function lookupInvitationAction(token: string) {
  return await lookupInvitationByToken(token);
}

/* ---------------------------------------------------------------------------
 * Team management — listings + member removal
 * ------------------------------------------------------------------------- */

export async function listTeamRosterAction(teamId: string): Promise<{
  members: Array<{
    membershipId: string;
    userId: string;
    fullName: string;
    email: string;
    avatarUrl: string;
    roleId: string | null;
    joinedAt: string;
    isOwner: boolean;
  }>;
  invitations: TeamInvitation[];
  error?: string;
}> {
  const gate = await billingReadGateError();
  if (gate) return { members: [], invitations: [], error: gate };
  const supabase = await createClient();
  // Resolve owner so we can flag who's the admin in the UI.
  const { data: team } = await supabase
    .from("teams")
    .select("owner_user_id")
    .eq("id", teamId)
    .maybeSingle<{ owner_user_id: string }>();

  const { memberships, users } = await listTeamMembers(teamId);
  const invitations = await listTeamInvitations(teamId);
  return {
    members: memberships.map((m) => {
      const u = users.get(m.userId);
      return {
        membershipId: m.id,
        userId: m.userId,
        fullName: u?.fullName ?? "",
        // Carried through so the UI has something to identify a member by
        // when their profile has no name yet — previously dropped here, which
        // left the dialog with nothing but a placeholder.
        email: u?.email ?? "",
        avatarUrl: u?.avatarUrl ?? "",
        roleId: m.roleId,
        joinedAt: m.joinedAt,
        isOwner: team?.owner_user_id === m.userId,
      };
    }),
    invitations,
  };
}

export async function removeTeamMemberAction(input: {
  teamId: string;
  userId: string;
}): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await removeMembership(input);
  if (!res.error) {
    // BUG-005 — losing the membership ends access, but the roster row stayed
    // 'active' and kept billing a seat for someone who can no longer sign
    // in. Deactivate it once they hold no membership in any of the owner's
    // teams (the roster is per owner, so a member of a sibling team is
    // still a user).
    await deactivateRosterRowIfGone(input.teamId, input.userId);
    await reconcileTeamSeatsBestEffort(input.teamId);
  }
  revalidatePath("/dashboard/users");
  return res;
}

/** Best-effort: mark the removed member's roster row 'suspended' when they
 *  have no membership left in the owner's teams. RLS limits the roster write
 *  to the owner, so the owner's own session is used when the owner removes
 *  someone; a member LEAVING has no such right, so that path passes the
 *  service-role client (after the action has checked who is leaving). */
async function deactivateRosterRowIfGone(
  teamId: string,
  userId: string,
  db?: Awaited<ReturnType<typeof createClient>> | NonNullable<ReturnType<typeof tryCreateAdminClient>>,
): Promise<void> {
  try {
    const supabase = db ?? (await createClient());
    const { data: team } = await supabase
      .from("teams")
      .select("owner_user_id")
      .eq("id", teamId)
      .maybeSingle<{ owner_user_id: string }>();
    if (!team || team.owner_user_id === userId) return;
    const { data: owned } = await supabase
      .from("teams")
      .select("id")
      .eq("owner_user_id", team.owner_user_id);
    const teamIds = ((owned ?? []) as { id: string }[]).map((t) => t.id);
    if (teamIds.length) {
      const { data: left } = await supabase
        .from("team_memberships")
        .select("id")
        .eq("user_id", userId)
        .in("team_id", teamIds)
        .limit(1);
      if ((left ?? []).length > 0) return;
    }
    await supabase
      .from("team_members")
      .update({ status: "suspended", removed_at: new Date().toISOString() })
      .eq("workspace_user_id", team.owner_user_id)
      .eq("user_id", userId)
      .eq("status", "active");
  } catch (err) {
    console.error(
      "[teams] roster deactivate failed",
      err instanceof Error ? err.message : String(err),
    );
  }
}

/** Rename a team (RLS: owner only). */
export async function renameTeamAction(input: {
  teamId: string;
  name: string;
}): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await renameTeam(input.teamId, input.name);
  if (!res.error) revalidatePath("/", "layout");
  return res;
}

/** Change a member's role (RLS: owner only). */
export async function setMemberRoleAction(input: {
  teamId: string;
  userId: string;
  roleId: string | null;
}): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updateMembershipRole(input);
  if (!res.error) revalidatePath("/", "layout");
  return res;
}

/** Leave a team you're a member of. The owner can't leave their own
 *  team (they'd orphan it) — they can only delete it. Clears the
 *  current-team cookie when leaving the team you're scoped to, so the
 *  next request falls back to your personal team. */
export async function leaveTeamAction(teamId: string): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { error: "לא מחובר" };

  const { data: team } = await supabase
    .from("teams")
    .select("owner_user_id")
    .eq("id", teamId)
    .maybeSingle<{ owner_user_id: string }>();
  if (team?.owner_user_id === userId) {
    return { error: "בעל הצוות לא יכול לעזוב את הצוות שלו" };
  }

  const res = await removeMembership({ teamId, userId });
  if (res.error) return res;

  // Client follow-up 2026-10-22 §3: leaving works like the owner removing
  // the member. The roster row is suspended (if they're in none of the
  // owner's other teams) so they stop counting as a billable seat, and the
  // seat count is pushed to the subscription. A decrease is applied from the
  // next renewal, with no refund for the current period (syncStripeSeats).
  // Only an explicit leave or removal does this; inactivity never does.
  const admin = tryCreateAdminClient();
  if (admin) {
    await deactivateRosterRowIfGone(teamId, userId, admin);
    await reconcileTeamSeatsBestEffort(teamId);
  }

  const jar = await cookies();
  if (jar.get(CURRENT_TEAM_COOKIE)?.value === teamId) {
    jar.delete(CURRENT_TEAM_COOKIE);
  }
  revalidatePath("/", "layout");
  return {};
}

/** Roles available in a team (for the manage-members role selector).
 *  Readable by members via the member_select_team_roles policy. */
export async function listTeamRoleOptionsAction(teamId: string): Promise<{
  roles: Array<{ id: string; name: string }>;
}> {
  const supabase = await createClient();
  const { data: team } = await supabase
    .from("teams")
    .select("owner_user_id")
    .eq("id", teamId)
    .maybeSingle<{ owner_user_id: string }>();
  if (!team) return { roles: [] };
  const { data: roles } = await supabase
    .from("team_roles")
    .select("id, name")
    .eq("workspace_user_id", team.owner_user_id)
    .order("is_system", { ascending: false })
    .order("created_at", { ascending: true });
  return { roles: (roles ?? []).map((r) => ({ id: r.id as string, name: r.name as string })) };
}

// Email helpers (`buildInvitationUrl` + `sendInvitationEmail`) moved
// to `src/lib/teams/send-invitation-email.ts` so other server actions
// (specifically `resendVerificationEmailAction` in
// `/app/dashboard/users/actions.ts`) can share them without
// triggering the "use server" export-shape restriction.
