import { cache } from "react";
import { cookies } from "next/headers";
import { randomBytes } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import {
  PERMISSION_MODULES,
  fullPermissions,
  viewOnlyPermissions,
  type TeamPermissions,
} from "@/lib/permissions/types";
import { trackEventFireAndForget } from "@/lib/analytics/events";

/* ===========================================================================
 * Multi-team identity layer (Phase 1).
 *
 * Helpers for:
 *   - reading the currently-selected team from a cookie
 *   - listing every team the signed-in user can switch into
 *   - creating / accepting / revoking invitations
 *
 * Phase 2 (20260710140000) added `team_id` to the business tables with
 * role-aware team RLS. DAL modules scope reads/writes to
 * `getCurrentTeamId()` — the team selected in the switcher cookie.
 * ========================================================================= */

export const CURRENT_TEAM_COOKIE = "lbl_current_team_id";
export const COOKIE_MAX_AGE_DAYS = 365;

export type Team = {
  id: string;
  ownerUserId: string;
  name: string;
  slug: string;
  createdAt: string;
};

export type TeamWithRole = Team & {
  isOwner: boolean;
  roleId: string | null;
  roleName: string;
  /** Company logo from the team's `system_settings` row, "" when unset.
   *  Rendered by the header team switcher. */
  logoUrl: string;
};

export type TeamInvitation = {
  id: string;
  teamId: string;
  email: string;
  roleId: string | null;
  roleName: string;
  invitedBy: string;
  token: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
};

export type TeamMembership = {
  id: string;
  teamId: string;
  userId: string;
  roleId: string | null;
  joinedAt: string;
};

type TeamRow = {
  id: string;
  owner_user_id: string;
  name: string;
  slug: string;
  created_at: string;
};

type MembershipRow = {
  id: string;
  team_id: string;
  user_id: string;
  role_id: string | null;
  joined_at: string;
};

type InvitationRow = {
  id: string;
  team_id: string;
  email: string;
  role_id: string | null;
  invited_by: string;
  token: string;
  expires_at: string;
  accepted_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

function mapTeam(r: TeamRow): Team {
  return {
    id: r.id,
    ownerUserId: r.owner_user_id,
    name: r.name,
    slug: r.slug,
    createdAt: r.created_at,
  };
}

/* ---------------------------------------------------------------------------
 * Current team — cookie helpers
 * ------------------------------------------------------------------------- */

/** Read the currently-selected team id from the cookie. Returns null when
 *  no cookie is set (caller should fall back to the user's owned team). */
export async function getCurrentTeamIdFromCookie(): Promise<string | null> {
  const jar = await cookies();
  const v = jar.get(CURRENT_TEAM_COOKIE)?.value;
  return v && v.length > 0 ? v : null;
}

/** Get the team the signed-in user is currently scoped to. Falls back to
 *  the user's owned team when no cookie is set (or when the cookie points
 *  to a team the user no longer has access to). Memoized per request (Spec 8
 *  §21) — the layout, the permissions resolver and getCurrentTeamId all ask. */
export const getCurrentTeam = cache(async (): Promise<Team | null> => {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return null;

  const cookieTeamId = await getCurrentTeamIdFromCookie();

  // First try the cookie. RLS will silently filter out teams the user
  // can't access, so we don't need to re-check ownership/membership.
  if (cookieTeamId) {
    const { data } = await supabase
      .from("teams")
      .select("id, owner_user_id, name, slug, created_at")
      .eq("id", cookieTeamId)
      .maybeSingle<TeamRow>();
    if (data) return mapTeam(data);
  }

  // Fall back: the user's own team. Every user has exactly one owned
  // team after the Phase 1 backfill. Order by created_at to be stable.
  const { data: owned } = await supabase
    .from("teams")
    .select("id, owner_user_id, name, slug, created_at")
    .eq("owner_user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle<TeamRow>();
  return owned ? mapTeam(owned) : null;
});

/** Phase 2 — the team id every business-data query scopes to. Memoized
 *  per request (React cache) so the DAL modules can call it freely
 *  without re-running the cookie + teams lookup. Null = not signed in. */
export const getCurrentTeamId = cache(async (): Promise<string | null> => {
  const team = await getCurrentTeam();
  return team?.id ?? null;
});

/** The signed-in user's permissions in the CURRENT team, resolved the same
 *  way the RLS helpers do: owner → full access; member → their role's
 *  module_permissions; member without a role → view-only. Memoized per
 *  request. The UI uses this to hide/disable controls — RLS remains the
 *  actual enforcement boundary. */
export const getMyTeamPermissions = cache(
  async (): Promise<TeamPermissions> => {
    const supabase = await createClient();
    const { data: claims } = await supabase.auth.getClaims();
    const userId = claims?.claims?.sub;
    const team = await getCurrentTeam();
    if (!userId || !team) return viewOnlyPermissions(null);
    if (team.ownerUserId === userId) return fullPermissions(team.id);

    const { data: membership } = await supabase
      .from("team_memberships")
      .select("role_id")
      .eq("team_id", team.id)
      .eq("user_id", userId)
      .maybeSingle<{ role_id: string | null }>();
    const base = viewOnlyPermissions(team.id);
    if (!membership?.role_id) return base;

    // Readable by members via the member_select_team_roles policy.
    const { data: role } = await supabase
      .from("team_roles")
      .select("module_permissions, system_permissions")
      .eq("id", membership.role_id)
      .maybeSingle<{
        module_permissions: Record<string, string> | null;
        system_permissions: Record<string, boolean> | null;
      }>();
    if (!role) return base;

    const modules = { ...base.modules };
    for (const mod of PERMISSION_MODULES) {
      const p = role.module_permissions?.[mod];
      if (p === "none" || p === "view" || p === "edit") modules[mod] = p;
    }
    return {
      teamId: team.id,
      isOwner: false,
      modules,
      system: {
        exportImport: !!role.system_permissions?.export_import,
        architectureChanges: !!role.system_permissions?.architecture_changes,
        // Missing key = no access (fail closed), unlike module permissions.
        viewTeamAiInsights:
          role.system_permissions?.view_team_ai_insights === true,
      },
    };
  },
);

/* ---------------------------------------------------------------------------
 * Listing
 * ------------------------------------------------------------------------- */

/** Every team the signed-in user can switch into — their owned team
 *  plus every team they're a member of. */
export async function listMyTeams(): Promise<TeamWithRole[]> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return [];

  // Memberships scoped to me — RLS allows reading my own rows.
  const { data: memberships } = await supabase
    .from("team_memberships")
    .select("team_id, role_id, joined_at")
    .eq("user_id", userId);
  if (!memberships?.length) return [];

  const teamIds = memberships.map((m) => m.team_id);
  const { data: teams } = await supabase
    .from("teams")
    .select("id, owner_user_id, name, slug, created_at")
    .in("id", teamIds);
  if (!teams) return [];

  // Pre-fetch role names for the roles we reference; saves N+1 queries.
  const roleIds = memberships
    .map((m) => m.role_id)
    .filter((v): v is string => !!v);
  let roleNames = new Map<string, string>();
  if (roleIds.length) {
    const { data: roles } = await supabase
      .from("team_roles")
      .select("id, name")
      .in("id", roleIds);
    roleNames = new Map((roles ?? []).map((r) => [r.id, r.name]));
  }

  // Company logos live on each team's system_settings row. One extra query
  // for the whole list; teams whose row is missing or unset render the
  // generic glyph instead.
  const { data: settings } = await supabase
    .from("system_settings")
    .select("team_id, logo_url")
    .in("team_id", teamIds);
  const logoByTeam = new Map(
    (settings ?? []).map((s) => [s.team_id as string, (s.logo_url as string) ?? ""]),
  );

  const membershipByTeam = new Map(memberships.map((m) => [m.team_id, m]));
  return (teams as TeamRow[])
    .map((t) => {
      const m = membershipByTeam.get(t.id);
      return {
        ...mapTeam(t),
        isOwner: t.owner_user_id === userId,
        roleId: m?.role_id ?? null,
        roleName: m?.role_id ? roleNames.get(m.role_id) ?? "" : "",
        logoUrl: logoByTeam.get(t.id) ?? "",
      };
    })
    .sort((a, b) => {
      // Owned team first, then alphabetical.
      if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
      return a.name.localeCompare(b.name, "he");
    });
}

/** Members of a given team (joined with profile data so we can render
 *  full names / avatars without N+1 queries). */
export async function listTeamMembers(teamId: string): Promise<{
  memberships: TeamMembership[];
  users: Map<string, { id: string; email: string | null; fullName: string; avatarUrl: string }>;
}> {
  const supabase = await createClient();
  const { data: memberships } = await supabase
    .from("team_memberships")
    .select("id, team_id, user_id, role_id, joined_at")
    .eq("team_id", teamId)
    .order("joined_at", { ascending: true });
  if (!memberships?.length) return { memberships: [], users: new Map() };

  const userIds = memberships.map((m) => m.user_id);

  // Resolved through `team_member_profiles()`, NOT a direct select on
  // `profiles`. That table's RLS is `auth.uid() = id`, so selecting it here
  // returned only the caller's own row — every teammate came back nameless and
  // the UI rendered them all as "משתמש". The rpc is security-definer and
  // returns identity fields only (see 20260807120000_team_member_profiles.sql).
  const { data: identities } = await supabase.rpc("team_member_profiles", {
    p_team_id: teamId,
  });
  const byId = new Map(
    ((identities ?? []) as {
      user_id: string;
      full_name: string;
      email: string;
      avatar_url: string;
    }[]).map((r) => [r.user_id, r]),
  );

  const users = new Map<
    string,
    { id: string; email: string | null; fullName: string; avatarUrl: string }
  >();
  for (const id of userIds) {
    const p = byId.get(id);
    users.set(id, {
      id,
      email: p?.email?.trim() || null,
      fullName: p?.full_name?.trim() ?? "",
      avatarUrl: p?.avatar_url ?? "",
    });
  }

  return {
    memberships: (memberships as MembershipRow[]).map((m) => ({
      id: m.id,
      teamId: m.team_id,
      userId: m.user_id,
      roleId: m.role_id,
      joinedAt: m.joined_at,
    })),
    users,
  };
}

/**
 * Identity of everyone holding a membership in `teamId`.
 *
 * `team_members` (the roster the users page edits) and `team_memberships`
 * (who actually accepted an invitation and can sign in) are separate tables,
 * and nothing keeps them in step — accepting an invitation creates a
 * membership but no roster row. Callers that need "everyone on this team"
 * have to consult both.
 */
export async function listTeamMemberIdentities(teamId: string): Promise<
  { userId: string; fullName: string; email: string; avatarUrl: string }[]
> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("team_member_profiles", {
    p_team_id: teamId,
  });
  if (error || !data) return [];
  return (
    data as {
      user_id: string;
      full_name: string;
      email: string;
      avatar_url: string;
    }[]
  ).map((r) => ({
    userId: r.user_id,
    fullName: (r.full_name ?? "").trim(),
    email: (r.email ?? "").trim(),
    avatarUrl: r.avatar_url ?? "",
  }));
}

/**
 * Whether `email` already belongs to a member of `teamId`.
 *
 * Resolved through `team_member_profiles()` because `profiles` is readable
 * own-row only — a direct lookup would always say "no" for everyone but the
 * caller, which is how an invitation to an existing member became possible.
 */
export async function isTeamMemberEmail(
  teamId: string,
  email: string,
): Promise<boolean> {
  const needle = email.trim().toLowerCase();
  if (!needle) return false;
  const identities = await listTeamMemberIdentities(teamId);
  return identities.some((i) => i.email.toLowerCase() === needle);
}

/** Pending invitations on a team. */
export async function listTeamInvitations(teamId: string): Promise<TeamInvitation[]> {
  const supabase = await createClient();
  const { data: rows } = await supabase
    .from("team_invitations")
    .select(
      "id, team_id, email, role_id, invited_by, token, expires_at, accepted_at, revoked_at, created_at",
    )
    .eq("team_id", teamId)
    .is("accepted_at", null)
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
  if (!rows?.length) return [];

  const roleIds = rows
    .map((r) => r.role_id)
    .filter((v): v is string => !!v);
  let roleNames = new Map<string, string>();
  if (roleIds.length) {
    const { data: roles } = await supabase
      .from("team_roles")
      .select("id, name")
      .in("id", roleIds);
    roleNames = new Map((roles ?? []).map((r) => [r.id, r.name]));
  }

  return (rows as InvitationRow[]).map((r) => ({
    id: r.id,
    teamId: r.team_id,
    email: r.email,
    roleId: r.role_id,
    roleName: r.role_id ? roleNames.get(r.role_id) ?? "" : "",
    invitedBy: r.invited_by,
    token: r.token,
    expiresAt: r.expires_at,
    acceptedAt: r.accepted_at,
    revokedAt: r.revoked_at,
    createdAt: r.created_at,
  }));
}

/* ---------------------------------------------------------------------------
 * Mutations
 * ------------------------------------------------------------------------- */

/** Generate a URL-safe random token for invitation links. 32 bytes of
 *  randomness → 64 hex chars. Far more entropy than required to be
 *  unguessable for the 14-day window. */
export function generateInvitationToken(): string {
  return randomBytes(32).toString("hex");
}

/** Create an invitation row. Returns the row so the caller can send the
 *  email. RLS enforces that the caller owns the team. */
export async function createInvitation(input: {
  teamId: string;
  email: string;
  roleId: string | null;
}): Promise<{ invitation?: TeamInvitation; error?: string }> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { error: "Not signed in" };

  const token = generateInvitationToken();
  const { data, error } = await supabase
    .from("team_invitations")
    .insert({
      team_id: input.teamId,
      email: input.email.trim().toLowerCase(),
      role_id: input.roleId,
      invited_by: userId,
      token,
    })
    .select(
      "id, team_id, email, role_id, invited_by, token, expires_at, accepted_at, revoked_at, created_at",
    )
    .single<InvitationRow>();
  if (error || !data) {
    // 23505 = unique-violation. Means there's already a pending invite
    // for this (team, email). Surface a friendly message.
    if (error?.code === "23505") {
      return { error: "כבר נשלחה הזמנה לכתובת זו" };
    }
    return { error: error?.message ?? "יצירת ההזמנה נכשלה" };
  }

  trackEventFireAndForget({
    type: "team_member_invited",
    userId,
    teamId: input.teamId,
    objectType: "team_invitation",
    objectId: data.id,
  });

  let roleName = "";
  if (data.role_id) {
    const { data: role } = await supabase
      .from("team_roles")
      .select("name")
      .eq("id", data.role_id)
      .maybeSingle();
    roleName = role?.name ?? "";
  }

  return {
    invitation: {
      id: data.id,
      teamId: data.team_id,
      email: data.email,
      roleId: data.role_id,
      roleName,
      invitedBy: data.invited_by,
      token: data.token,
      expiresAt: data.expires_at,
      acceptedAt: data.accepted_at,
      revokedAt: data.revoked_at,
      createdAt: data.created_at,
    },
  };
}

/** Revoke a pending invitation. The owner can do this. */
export async function revokeInvitation(id: string): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("team_invitations")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id);
  return { error: error?.message };
}

/** Remove a member from a team. Owner can remove anyone (except
 *  themselves); a member can remove themselves (leave). */
export async function removeMembership(input: {
  teamId: string;
  userId: string;
}): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("team_memberships")
    .delete()
    .eq("team_id", input.teamId)
    .eq("user_id", input.userId);
  return { error: error?.message };
}

/** Rename a team. RLS restricts the update to the team owner. */
/**
 * QA 31/08 §9 — the maximum number of companies one person may create.
 *
 * Mirrored from the `enforce_team_creation_limit()` trigger so the UI can say
 * "9 of 10 used" and disable the button BEFORE a round trip. The trigger stays
 * the authority: this constant is a label, not the enforcement.
 */
export const MAX_OWNED_TEAMS = 10;

/** How many teams this user owns, for the §9 cap. Membership in someone
 *  else's team does not count — see the trigger comment for why. */
export async function countOwnedTeams(): Promise<number> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return 0;
  const { count } = await supabase
    .from("teams")
    .select("id", { count: "exact", head: true })
    .eq("owner_user_id", userId);
  return count ?? 0;
}

/**
 * Create a new team / company — QA 31/08 §9.
 *
 * The owner membership, the per-team `system_settings` row and the 10-team cap
 * are all handled by triggers on `teams` (see 20260901120000), so this is a
 * single insert and cannot half-succeed.
 *
 * The new team deliberately starts with NO subscription. §11 is explicit that
 * "if the user creates another team/company, that second team should require
 * its own subscription", and `billing_subscriptions` is keyed by team, so the
 * paywall applies to it the moment the user switches in. Nothing here needs to
 * grant or copy access from the team they created it from.
 */
export async function createTeam(
  name: string,
): Promise<{ team?: Team; error?: string }> {
  const clean = name.trim();
  if (!clean) return { error: "יש להזין שם צוות" };
  if (clean.length > 80) return { error: "שם הצוות ארוך מדי" };

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { error: "לא מחובר" };

  const { data, error } = await supabase
    .from("teams")
    .insert({ owner_user_id: userId, name: clean })
    .select("id, owner_user_id, name, slug, created_at")
    .maybeSingle();

  if (error) {
    // The trigger raises P0001 with a TEAM_LIMIT_REACHED marker. Translate it
    // rather than leaking the raw Postgres text at the user.
    if (error.message.includes("TEAM_LIMIT_REACHED")) {
      return {
        error: `לא ניתן ליצור יותר מ-${MAX_OWNED_TEAMS} צוותים.`,
      };
    }
    return { error: error.message };
  }
  if (!data) return { error: "יצירת הצוות נכשלה" };

  return { team: mapTeam(data as TeamRow) };
}

export async function renameTeam(
  teamId: string,
  name: string,
): Promise<{ error?: string }> {
  const clean = name.trim();
  if (!clean) return { error: "יש להזין שם צוות" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("teams")
    .update({ name: clean })
    .eq("id", teamId)
    .select("id")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "אין הרשאה לשנות את שם הצוות" };
  return {};
}

/** Change a member's role. RLS restricts membership updates to the team
 *  owner (`user_owns_team`). */
export async function updateMembershipRole(input: {
  teamId: string;
  userId: string;
  roleId: string | null;
}): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("team_memberships")
    .update({ role_id: input.roleId })
    .eq("team_id", input.teamId)
    .eq("user_id", input.userId)
    .select("id")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "אין הרשאה לעדכן תפקידים בצוות זה" };
  return {};
}

/* ---------------------------------------------------------------------------
 * Accept invitation — wraps the security-definer RPC defined in the
 * Phase 1 migration. Returns the joined team so the caller can switch
 * into it.
 * ------------------------------------------------------------------------- */
export async function acceptInvitation(token: string): Promise<{
  team?: { id: string; name: string };
  error?: string;
}> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("accept_team_invitation", {
    p_token: token,
  });
  if (error) {
    // Map Postgres errcodes from the rpc to friendly Hebrew.
    if (error.message?.includes("Invitation not found"))
      return { error: "ההזמנה לא נמצאה" };
    if (error.message?.includes("Invitation already accepted"))
      return { error: "ההזמנה כבר נוצלה" };
    if (error.message?.includes("Invitation revoked"))
      return { error: "ההזמנה בוטלה" };
    if (error.message?.includes("Invitation expired"))
      return { error: "תוקף ההזמנה פג" };
    if (error.message?.includes("Email mismatch"))
      return { error: "כתובת המייל בהזמנה אינה תואמת לחשבון שלך" };
    return { error: error.message };
  }
  const row = (data as Array<{ team_id: string; team_name: string }>)?.[0];
  if (!row) return { error: "ההזמנה לא נמצאה" };

  // BUG-005 — accepting is the moment an invitee becomes a billable user
  // (the RPC flips their roster row from 'pending' to 'active'), so the seat
  // count is pushed here rather than when the owner typed the email. Done in
  // the DAL so all three accept paths (invite page, verify flow, dashboard
  // card) reconcile. Imported lazily: it pulls in the Stripe SDK, and the
  // seat module itself imports this file.
  const { reconcileTeamSeatsBestEffort } = await import(
    "@/lib/billing/seat-sync"
  );
  await reconcileTeamSeatsBestEffort(row.team_id);

  return { team: { id: row.team_id, name: row.team_name } };
}

/** Lookup an invitation by token. Wraps the security-definer rpc so the
 *  accept page can show team / role metadata before the user signs in.
 *  Returns null if not found (don't leak existence — the token is the
 *  access credential). */
export async function lookupInvitationByToken(token: string): Promise<{
  invitationId: string;
  teamId: string;
  teamName: string;
  email: string;
  roleId: string | null;
  roleName: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
} | null> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("lookup_invitation_by_token", {
    p_token: token,
  });
  const row = (data as Array<{
    invitation_id: string;
    team_id: string;
    team_name: string;
    email: string;
    role_id: string | null;
    role_name: string;
    expires_at: string;
    accepted_at: string | null;
    revoked_at: string | null;
  }>)?.[0];
  if (!row) return null;
  return {
    invitationId: row.invitation_id,
    teamId: row.team_id,
    teamName: row.team_name,
    email: row.email,
    roleId: row.role_id,
    roleName: row.role_name,
    expiresAt: row.expires_at,
    acceptedAt: row.accepted_at,
    revokedAt: row.revoked_at,
  };
}
