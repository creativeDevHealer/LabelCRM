"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import {
  createTeamMember,
  createTeamRole,
  deleteTeamMembers,
  deleteTeamRole,
  listTeamMembers,
  updateTeamMember,
  updateTeamRole,
  uploadTeamMemberAvatar,
  type TeamMember,
  type TeamMemberInput,
  type TeamRole,
  type TeamRoleInput,
} from "@/lib/db/team";
import { createInvitationAction } from "@/app/dashboard/teams/actions";
import {
  createInvitation,
  getCurrentTeam,
  isTeamMemberEmail,
  listTeamMemberIdentities,
} from "@/lib/db/teams";
import {
  buildInvitationUrl,
  sendInvitationEmail,
} from "@/lib/teams/send-invitation-email";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";
import { syncSeatsAction } from "@/app/dashboard/settings/stripe-billing-actions";
import {
  ROLE_MANAGEMENT_FORBIDDEN,
  roleManagementContext,
} from "@/lib/db/role-management";
import { checkRoleChange, type RoleChange } from "@/lib/permissions/role-guards";

const touch = () => revalidatePath("/dashboard/users");

/**
 * Dev Corrections §12 — keep the billed seat count in step with the roster.
 *
 * Fired after every roster mutation rather than only the obviously
 * seat-affecting ones: `syncSeatsAction` re-reads the roster and returns early
 * when nothing moved, so the callers do not have to reason about which edits
 * change the active-user count (activating, suspending, deleting and accepting
 * an invitation all can).
 *
 * Deliberately not awaited for its result and never surfaced as an error. A
 * Stripe hiccup must not make "rename a team member" fail; the count is
 * reconciled again on the next roster edit, and the renewal charge reads the
 * stored value either way.
 */
async function reconcileSeats(): Promise<void> {
  try {
    await syncSeatsAction();
  } catch {
    // Best-effort.
  }
}

/**
 * Returns only ACTIVE team members (spec 4.4 — "Must be selected from
 * active system users"). Suspended / pending / on-hold rows are
 * filtered out so the assignee picker never offers someone who can't
 * actually be assigned work.
 */
export async function listActiveTeamMembersAction(): Promise<TeamMember[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  try {
    const roster = (await listTeamMembers()).filter(
      (m) => m.status === "active",
    );

    // Someone who accepted an invitation gets a `team_memberships` row but no
    // `team_members` roster row — the two tables are independent and nothing
    // syncs them. They could sign in and work in the team, yet never appear in
    // the assignee picker, which is exactly the "I attached a member but can't
    // give them a task" case. Merge them in, deduped by email.
    const team = await getCurrentTeam();
    if (!team) return roster;
    const seen = new Set(
      roster.map((m) => m.email.trim().toLowerCase()).filter(Boolean),
    );
    const identities = await listTeamMemberIdentities(team.id);
    const extra: TeamMember[] = [];
    for (const id of identities) {
      const key = id.email.toLowerCase();
      // No name and no email means nothing to label or store — skip rather
      // than render an unusable blank row.
      if (!id.fullName && !id.email) continue;
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      extra.push({
        id: id.userId,
        fullName: id.fullName,
        email: id.email,
        phone: "",
        avatarUrl: id.avatarUrl,
        roleId: null,
        roleName: "",
        status: "active",
        lastLoginAt: null,
        createdAt: "",
        removedAt: null,
        emailVerified: true,
        verificationSentAt: null,
        // They are in the team by definition — they accepted to get here.
        invitationAccepted: true,
        invitationPending: false,
      });
    }
    return [...roster, ...extra];
  } catch {
    return [];
  }
}

/* ----------------------- Roles ----------------------- */

/**
 * Admins manage roles (Ron, 2026-10-23): the owner OR an admin (a role with
 * the `architecture_changes` capability) may create / edit / delete roles.
 * Checked here for a clear message, then enforced again by the team_roles
 * RLS + guard trigger (migration 20261024130000). Null = allowed.
 */
async function authorizeRoleChange(change: RoleChange): Promise<string | null> {
  const ctx = await roleManagementContext();
  if (!ctx) return "לא מחובר";
  if (!ctx.allowed) return ROLE_MANAGEMENT_FORBIDDEN;
  return checkRoleChange(change, ctx.guard);
}

export async function createRoleAction(
  input: TeamRoleInput,
): Promise<{ data?: TeamRole; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const denied = await authorizeRoleChange({ op: "create" });
  if (denied) return { error: denied };
  const res = await createTeamRole(input);
  if (!res.error) touch();
  return res;
}

export async function updateRoleAction(
  id: string,
  patch: TeamRoleInput,
): Promise<{ data?: TeamRole; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const denied = await authorizeRoleChange({
    op: "update",
    roleId: id,
    nextAdmin: patch.systemPermissions?.architecture_changes,
  });
  if (denied) return { error: denied };
  const res = await updateTeamRole(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deleteRoleAction(
  id: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const denied = await authorizeRoleChange({ op: "delete", roleId: id });
  if (denied) return { error: denied };
  const res = await deleteTeamRole(id);
  if (!res.error) touch();
  return res;
}

/* ----------------------- Members --------------------- */

/**
 * Add a new row to the legacy team_members directory AND fire a real
 * invitation email through the Phase 1 invitation pipeline
 * (`team_invitations` + Resend). The two writes are intentionally
 * independent:
 *
 *   - The team_members insert is the source of truth for the
 *     directory view rendered by UsersView (full_name, phone,
 *     avatar, role) — that's the table the admin sees on
 *     /dashboard/users.
 *   - The team_invitations insert + email send is the actual
 *     "you've been invited" flow the recipient interacts with.
 *     Accepting joins them to the current team via team_memberships.
 *
 * Failure of the invitation send does NOT roll back the directory
 * insert — the admin still has a valid team_members row they can
 * manage, and we surface the email error in the action result so the
 * UI can show "added, but email failed: <reason>".
 */
export async function createMemberAction(
  input: TeamMemberInput,
): Promise<{ data?: TeamMember; error?: string; inviteError?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };

  // BUG-005 — somebody being invited is NOT an active user until they
  // accept. This row used to be inserted as 'active', which billed a seat the
  // moment the owner typed an email (and the invite path's attempt to
  // downgrade it to 'pending' never matched the table's unique index, so it
  // failed silently). Write 'pending'; `accept_team_invitation` promotes it.
  //
  // Exception: an email that already belongs to a team member (the owner
  // adding their own row, or re-adding someone who is already in) — no
  // invitation will be sent, so there is nothing to wait for.
  const email = input.email?.trim() ?? "";
  const currentTeam = await getCurrentTeam();
  const alreadyIn =
    !!email && !!currentTeam && (await isTeamMemberEmail(currentTeam.id, email));
  const res = await createTeamMember(
    input,
    email && !alreadyIn ? { persistedStatus: "pending" } : {},
  );
  if (res.error || !res.data) {
    return res;
  }
  touch();
  // A pending row does not move the count; an email-less directory row does.
  await reconcileSeats();

  // Fire the invitation only when we have an email — directory rows
  // without an email are a legitimate use case (reference contacts
  // that don't need login access).
  if (!email || alreadyIn) return res;

  if (!currentTeam) {
    // Shouldn't happen — every user has at least one team after the
    // Phase 1 backfill — but degrade gracefully if it does.
    return { ...res, inviteError: "לא נמצא צוות פעיל לשליחת ההזמנה" };
  }

  const inv = await createInvitationAction({
    teamId: currentTeam.id,
    email,
    roleId: input.roleId ?? null,
  });
  if (inv.error && !inv.invitation) {
    // Invitation row didn't get created (validation / duplicate / etc.).
    return { ...res, inviteError: inv.error };
  }
  if (inv.error && inv.invitation) {
    // Row created but email send failed — surface the send error so
    // the UI can show it next to the freshly-added member.
    return { ...res, inviteError: inv.error };
  }
  return res;
}

/**
 * Update a team_members row.
 *
 * If the row being edited belongs to the workspace owner themselves
 * (its email matches `auth.email`), we ALSO mirror the changed
 * `full_name` and `avatar_url` to `public.profiles`. That keeps the
 * dashboard header avatar / profile-settings page consistent — the
 * admin shouldn't have to edit themselves in two separate surfaces.
 *
 * Phone is intentionally NOT mirrored: it's a separate field on
 * `profiles` already (signature phone, etc.) and the admin may want a
 * different "team contact phone" vs their personal one.
 */
export async function updateMemberAction(
  id: string,
  patch: TeamMemberInput,
): Promise<{ data?: TeamMember; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updateTeamMember(id, patch);
  if (res.error) return res;
  touch();
  // A status change (active <-> suspended/on_hold) is the common seat mover.
  await reconcileSeats();

  // Mirror to profile only when (a) the updated row belongs to the
  // signed-in user and (b) at least one mirror-eligible field
  // changed.
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  const userEmail =
    (claims?.claims?.email as string | undefined)?.trim().toLowerCase() ?? "";
  if (!userId || !userEmail) return res;

  // Re-read the row to know its email — patch.email might not be
  // present, and we want the authoritative current value.
  const { data: row } = await supabase
    .from("team_members")
    .select("email")
    .eq("id", id)
    .maybeSingle<{ email: string }>();
  const rowEmail = (row?.email ?? "").trim().toLowerCase();
  if (!rowEmail || rowEmail !== userEmail) return res;

  // Owner editing their own row — sync mirror-eligible fields.
  const profileUpdate: Record<string, string> = {};
  if (patch.fullName !== undefined) profileUpdate.full_name = patch.fullName;
  if (patch.avatarUrl !== undefined) profileUpdate.avatar_url = patch.avatarUrl;
  if (Object.keys(profileUpdate).length === 0) return res;

  await supabase
    .from("profiles")
    .update(profileUpdate)
    .eq("id", userId);

  // Header + profile pages read from the profile row; invalidate so
  // the avatar / name show the latest value on next nav.
  revalidatePath("/dashboard", "layout");
  revalidatePath("/dashboard/profile");

  return res;
}

export async function deleteMembersAction(
  ids: string[],
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  if (ids.length === 0) return {};

  // BUG-005 — same guards as the single-row remove: owner only, and never
  // the owner's own row (it is the seat every plan includes; deleting it
  // would not evict them — a trigger protects their membership — but would
  // leave a workspace with no admin on its roster).
  const ctx = await ownerContext();
  if ("error" in ctx) return { error: ctx.error };
  const { data: rows, error: readErr } = await ctx.supabase
    .from("team_members")
    .select("id, email, status, user_id")
    .eq("workspace_user_id", ctx.team.ownerUserId)
    .in("id", ids);
  if (readErr) return { error: readErr.message };
  const found = (rows ?? []) as RosterRow[];
  if (found.some((r) => isOwnerRow(r, ctx))) {
    return { error: OWNER_REMOVAL_ERROR };
  }
  if (found.length === 0) return {};

  const res = await deleteTeamMembers(found.map((r) => r.id));
  if (!res.error) {
    // A deleted invitee must not be able to join through the link they
    // already have in their inbox.
    await revokeOutstandingInvitations(
      ctx,
      found.map((r) => r.email),
    );
    touch();
    await reconcileSeats();
  }
  return res;
}

/* ----------------- Cancel invitation / remove user (BUG-005) ----------- */

type RosterRow = {
  id: string;
  email: string | null;
  status: string | null;
  user_id: string | null;
};

type OwnerContext = {
  supabase: Awaited<ReturnType<typeof createClient>>;
  team: { id: string; ownerUserId: string };
  ownerEmail: string;
};

const OWNER_REMOVAL_ERROR = "לא ניתן להסיר את בעל הצוות";

/**
 * The caller, provided they own the current team. Managing the roster is
 * owner-only — the UI hides these controls from everyone else and the
 * `team_members` write policies (`workspace_user_id = auth.uid()`) enforce
 * it — but a clean Hebrew refusal beats a silent zero-row delete.
 */
async function ownerContext(): Promise<OwnerContext | { error: string }> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { error: "לא מחובר" };
  const team = await getCurrentTeam();
  if (!team) return { error: "לא נמצא צוות פעיל" };
  if (team.ownerUserId !== userId) {
    return { error: "רק בעל הצוות יכול לנהל משתמשים" };
  }
  const ownerEmail =
    (claims?.claims?.email as string | undefined)?.trim().toLowerCase() ?? "";
  return { supabase, team, ownerEmail };
}

function isOwnerRow(row: RosterRow, ctx: OwnerContext): boolean {
  if (row.user_id && row.user_id === ctx.team.ownerUserId) return true;
  const email = (row.email ?? "").trim().toLowerCase();
  return !!email && email === ctx.ownerEmail;
}

async function readRosterRow(
  ctx: OwnerContext,
  memberId: string,
): Promise<RosterRow | null> {
  const { data } = await ctx.supabase
    .from("team_members")
    .select("id, email, status, user_id")
    .eq("id", memberId)
    .eq("workspace_user_id", ctx.team.ownerUserId)
    .maybeSingle<RosterRow>();
  return data ?? null;
}

/** The owner's team ids — the roster is per owner, so an invitation to any of
 *  their teams is an invitation onto this roster. */
async function ownedTeamIds(ctx: OwnerContext): Promise<string[]> {
  const { data } = await ctx.supabase
    .from("teams")
    .select("id")
    .eq("owner_user_id", ctx.team.ownerUserId);
  const ids = ((data ?? []) as { id: string }[]).map((t) => t.id);
  return ids.length ? ids : [ctx.team.id];
}

/** Revoke (not delete — it is a record of what was sent) every outstanding
 *  invitation for these emails, so the links already in their inboxes stop
 *  working. */
async function revokeOutstandingInvitations(
  ctx: OwnerContext,
  emails: Array<string | null>,
): Promise<{ error?: string }> {
  const lowered = Array.from(
    new Set(
      emails.map((e) => (e ?? "").trim().toLowerCase()).filter(Boolean),
    ),
  );
  if (lowered.length === 0) return {};
  const teamIds = await ownedTeamIds(ctx);
  const { error } = await ctx.supabase
    .from("team_invitations")
    .update({ revoked_at: new Date().toISOString() })
    .in("team_id", teamIds)
    .in("email_lower", lowered)
    .is("accepted_at", null)
    .is("revoked_at", null);
  return error ? { error: error.message } : {};
}

/** Whether the email still has an invitation nobody has acted on. */
async function hasOutstandingInvitation(
  ctx: OwnerContext,
  email: string,
): Promise<boolean> {
  const e = email.trim().toLowerCase();
  if (!e) return false;
  const teamIds = await ownedTeamIds(ctx);
  const { data } = await ctx.supabase
    .from("team_invitations")
    .select("id")
    .in("team_id", teamIds)
    .eq("email_lower", e)
    .is("accepted_at", null)
    .is("revoked_at", null)
    .limit(1);
  return (data ?? []).length > 0;
}

/**
 * "בטל הזמנה" — withdraw an invitation that has not been accepted.
 *
 * Revokes the invitation (the emailed link stops working) and takes the
 * invitee off the roster. They are not billed, so the seat count normally
 * does not move — it is still reconciled, which also heals a subscription
 * that was charged for them under the old behaviour.
 *
 * Only for someone who has not joined: once the row is linked to an account
 * they are a member, and the right action is "הסר משתמש".
 *
 * Not billing-gated on purpose: withdrawing an invitation only ever reduces
 * what a workspace pays, and a lapsed workspace must be able to do that
 * before it resubscribes.
 */
export async function cancelInvitationAction(
  memberId: string,
): Promise<{ error?: string }> {
  const ctx = await ownerContext();
  if ("error" in ctx) return { error: ctx.error };

  const row = await readRosterRow(ctx, memberId);
  if (!row) return { error: "המשתמש לא נמצא" };
  if (isOwnerRow(row, ctx)) return { error: OWNER_REMOVAL_ERROR };

  const pending =
    !row.user_id &&
    (row.status === "pending" ||
      (await hasOutstandingInvitation(ctx, row.email ?? "")));
  if (!pending) {
    return {
      error: "המשתמש כבר הצטרף לצוות — ניתן להסיר אותו במקום לבטל את ההזמנה",
    };
  }

  const revoked = await revokeOutstandingInvitations(ctx, [row.email]);
  if (revoked.error) return { error: revoked.error };

  const res = await deleteTeamMembers([row.id]);
  if (res.error) return res;

  touch();
  await reconcileSeats();
  return {};
}

/**
 * "הסר משתמש" — take someone off the team.
 *
 * Deleting the roster row ends their access: the
 * `on_roster_delete_revoke_membership` trigger drops the membership RLS reads.
 * Any outstanding invitation is revoked as well, so they cannot rejoin through
 * an old link. The owner's own row is refused — it is the seat every plan
 * includes, and the owner cannot be removed from their own workspace.
 *
 * Not billing-gated, for the same reason as `cancelInvitationAction`.
 */
export async function removeMemberAction(
  memberId: string,
): Promise<{ error?: string }> {
  const ctx = await ownerContext();
  if ("error" in ctx) return { error: ctx.error };

  const row = await readRosterRow(ctx, memberId);
  if (!row) return { error: "המשתמש לא נמצא" };
  if (isOwnerRow(row, ctx)) return { error: OWNER_REMOVAL_ERROR };

  const res = await deleteTeamMembers([row.id]);
  if (res.error) return res;

  await revokeOutstandingInvitations(ctx, [row.email]);
  touch();
  await reconcileSeats();
  return {};
}

/**
 * Resend the invitation for a team_members row. Phase 1 rewire — was
 * the legacy Supabase OTP / signup-confirmation flow; now it routes
 * exclusively through the new `team_invitations` + Resend pipeline so
 * the "סטטוס הזמנה" pill becomes 🟢 התקבלה when the recipient clicks
 * the link.
 *
 * Behavior:
 *   1. Look up the member's email + role_id.
 *   2. Find any existing pending invitation for that email in the
 *      caller's current team.
 *   3. If one exists → re-send the email using the SAME token (so
 *      the link the recipient already has in their inbox still works).
 *   4. If none exists → create a new `team_invitations` row and send
 *      the email.
 *   5. Stamp `verification_sent_at` on the legacy team_members row so
 *      the NewUserDialog 60-second cooldown still works.
 *
 * Removed: the old `auth.resend` + `signInWithOtp` paths. Those went
 * through Supabase's default SMTP and never created a
 * `team_invitations` row, so they couldn't drive the new "invitation
 * accepted" status. The new flow uses Resend for delivery and the
 * accept-invitation page for the click → join handshake.
 */
export async function resendVerificationEmailAction(
  id: string,
): Promise<{ sentAt?: string; mode?: "resend" | "invite"; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const supabase = await createClient();

  // 1. Look up the member's email + role — never trust client-supplied
  //    values (a malicious client could spoof an id to spam a third
  //    party).
  const { data: row, error: rowErr } = await supabase
    .from("team_members")
    .select("email, role_id")
    .eq("id", id)
    .maybeSingle<{ email: string; role_id: string | null }>();
  if (rowErr) return { error: rowErr.message };
  if (!row?.email) return { error: "המשתמש לא נמצא" };
  const email = row.email.trim();
  if (!email) return { error: "אין כתובת אימייל למשתמש זה" };

  const currentTeam = await getCurrentTeam();
  if (!currentTeam) {
    return { error: "לא נמצא צוות פעיל לשליחת ההזמנה" };
  }

  // Fetch inviter's display name once — used in the email greeting.
  const { data: claims } = await supabase.auth.getClaims();
  const inviterUserId = claims?.claims?.sub;
  if (!inviterUserId) return { error: "Not signed in" };
  const { data: inviterProfile } = await supabase
    .from("profiles")
    .select("full_name")
    .eq("id", inviterUserId)
    .maybeSingle();
  const inviterName = inviterProfile?.full_name?.trim() || "";

  // 2. Look up any pending invitation for this email in the current
  //    team. We use the lowercased generated column on the table
  //    (`email_lower`) for case-insensitive match.
  const { data: pending } = await supabase
    .from("team_invitations")
    .select("id, token, role_id")
    .eq("team_id", currentTeam.id)
    .eq("email_lower", email.toLowerCase())
    .is("accepted_at", null)
    .is("revoked_at", null)
    .maybeSingle<{ id: string; token: string; role_id: string | null }>();

  let token: string;
  let roleName = "";

  if (pending) {
    // 3. Reuse the existing token + role so the link in the
    //    recipient's inbox keeps working (and we don't fragment the
    //    invitation history per email).
    token = pending.token;
    if (pending.role_id) {
      const { data: role } = await supabase
        .from("team_roles")
        .select("name")
        .eq("id", pending.role_id)
        .maybeSingle();
      roleName = role?.name ?? "";
    }
  } else {
    // 4. No pending invite yet (legacy team_members row from before
    //    the invitation system shipped, or one that was revoked /
    //    accepted then re-added). Create a fresh invitation row.
    const inv = await createInvitation({
      teamId: currentTeam.id,
      email,
      roleId: row.role_id,
    });
    if (inv.error || !inv.invitation) {
      return { error: inv.error ?? "יצירת ההזמנה נכשלה" };
    }
    token = inv.invitation.token;
    roleName = inv.invitation.roleName;
  }

  // 5. Fire the email. Same template the new-invite path uses so
  //    legacy rows get a properly branded Hebrew invitation.
  const sendResult = await sendInvitationEmail({
    toEmail: email,
    teamName: currentTeam.name,
    inviterName,
    inviteUrl: buildInvitationUrl(token),
    roleName,
  });
  if (!sendResult.sent) {
    return { error: `שליחת ההזמנה נכשלה: ${sendResult.reason}` };
  }

  // 6. Stamp the audit timestamp for the resend cooldown UI.
  const sentAt = new Date().toISOString();
  const updateRes = await updateTeamMember(id, {
    verificationSentAt: sentAt,
  });
  if (updateRes.error) {
    console.warn(
      "[resendVerificationEmailAction] could not persist sent-at:",
      updateRes.error,
    );
  }

  touch();
  // `mode: "invite"` whenever we created a brand-new invitation row;
  // `mode: "resend"` when we re-sent an existing one. The NewUserDialog
  // toast uses this to phrase its confirmation flash.
  return { sentAt, mode: pending ? "resend" : "invite" };
}

/* ----------------------- Avatar upload --------------- */

/**
 * Server action accepting a FormData payload (`file`) and returning the
 * public URL after uploading to the `avatars` storage bucket. Keeping
 * this as an action (not a plain client-side `supabase.storage.upload`)
 * means file IO travels server-side, where the workspace user id is
 * trusted and the path is enforced — clients can't write into another
 * workspace's folder regardless of what they send.
 */
export async function uploadAvatarAction(
  formData: FormData,
): Promise<{ url?: string; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "קובץ חסר" };
  if (file.size === 0) return { error: "קובץ ריק" };
  if (file.size > 4 * 1024 * 1024) return { error: "קובץ גדול מדי (מקס׳ 4MB)" };
  if (!file.type.startsWith("image/")) return { error: "סוג קובץ לא נתמך" };
  return await uploadTeamMemberAvatar(file);
}
