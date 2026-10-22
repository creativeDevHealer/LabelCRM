import { createHash } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { getCurrentTeam } from "@/lib/db/teams";
import { fetchAllRows, type CountedPage } from "@/lib/db/paged-read";
import {
  DEFAULT_SYSTEM_PERMISSIONS,
  emptyModulePermissions,
  normalizeStatus,
  toPersistedStatus,
  type PermissionModuleKey,
  type SystemPermissions,
  type TeamMember,
  type TeamMemberInput,
  type TeamMemberStatus,
  type TeamRole,
  type TeamRoleInput,
} from "@/lib/db/team-types";

export type {
  TeamMember,
  TeamMemberInput,
  TeamMemberStatus,
  TeamRole,
  TeamRoleInput,
} from "@/lib/db/team-types";

/* ===========================================================================
 * Row shapes
 * ========================================================================= */

type RoleRow = {
  id: string;
  name: string;
  is_system: boolean;
  module_permissions: Record<string, string> | null;
  system_permissions: Record<string, boolean> | null;
  created_at: string;
};

type MemberRow = {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  avatar_url: string;
  role_id: string | null;
  role_name: string;
  status: string;
  last_login_at: string | null;
  created_at: string;
  /** Spec 11.4 — soft-delete timestamp. Optional in the row shape
   *  so older DB rows that haven't been migrated still parse. */
  removed_at?: string | null;
  /** Spec 11.3 — email verification flags. */
  email_verified?: boolean | null;
  verification_sent_at?: string | null;
  /** Account the row is linked to — stamped by `accept_team_invitation`.
   *  Null for an invitee who has not joined (and for the owner's seeded row
   *  on older workspaces). */
  user_id?: string | null;
};

const ROLE_SELECT =
  "id, name, is_system, module_permissions, system_permissions, created_at";
/** Pre-spec-11 base columns. Always present on every deploy. */
const MEMBER_SELECT_BASE =
  "id, full_name, email, phone, avatar_url, role_id, role_name, status, last_login_at, created_at";
/** Spec 11 extra columns added by the
 *  `20260610100000_team_members_spec11.sql` migration. Optional at
 *  runtime — if the migration hasn't been applied yet the SELECT
 *  fails with "column does not exist" and we fall back to base. */
const MEMBER_SELECT_FULL =
  `${MEMBER_SELECT_BASE}, removed_at, email_verified, verification_sent_at, user_id`;

/**
 * Module-scoped cache: once we discover the spec-11 columns are
 * missing we stop attempting them until the process restarts. Prevents
 * the "try full → catch → retry base" round-trip from running on
 * every single query in a request burst.
 */
let memberSelectHasSpec11 = true;
const MEMBER_SELECT = () =>
  memberSelectHasSpec11 ? MEMBER_SELECT_FULL : MEMBER_SELECT_BASE;
/**
 * True when a Supabase error is the "column does not exist" variety
 * that signals the migration hasn't been applied. We cache this
 * verdict so the second attempt with the base SELECT just works.
 */
function isMissingSpec11ColumnError(err: { message?: string } | null): boolean {
  if (!err?.message) return false;
  return (
    err.message.includes("email_verified") ||
    err.message.includes("verification_sent_at") ||
    err.message.includes("removed_at") ||
    err.message.includes("user_id")
  );
}

/* ===========================================================================
 * Row coercion
 * ========================================================================= */

function rowToRole(r: RoleRow): TeamRole {
  // Coerce stored maps into the typed shape — defending against rows
  // written by an earlier schema or hand-edited in the SQL editor.
  const modulePermissions = emptyModulePermissions();
  const raw = r.module_permissions ?? {};
  for (const k of Object.keys(modulePermissions) as PermissionModuleKey[]) {
    const v = raw[k];
    if (v === "view" || v === "edit") modulePermissions[k] = v;
    else modulePermissions[k] = "none";
  }

  const sysRaw = r.system_permissions ?? {};
  const systemPermissions: SystemPermissions = {
    export_import: sysRaw.export_import === true,
    architecture_changes: sysRaw.architecture_changes === true,
    view_team_ai_insights: sysRaw.view_team_ai_insights === true,
  };

  return {
    id: r.id,
    name: r.name,
    isSystem: r.is_system,
    modulePermissions,
    systemPermissions,
    createdAt: r.created_at,
  };
}

function rowToMember(r: MemberRow): TeamMember {
  // Spec 11.1 — collapse the legacy 4-status enum onto the new
  // active/inactive binary via `normalizeStatus`. The DB column may
  // still hold `on_hold` / `pending` / `suspended` until the next
  // migration; all three project onto `inactive` for the UI.
  return {
    id: r.id,
    fullName: r.full_name,
    email: r.email,
    phone: r.phone,
    avatarUrl: r.avatar_url,
    roleId: r.role_id,
    roleName: r.role_name,
    status: normalizeStatus(r.status),
    lastLoginAt: r.last_login_at,
    createdAt: r.created_at,
    removedAt: r.removed_at ?? null,
    emailVerified: r.email_verified === true,
    verificationSentAt: r.verification_sent_at ?? null,
    // Default — `listTeamMembers` recomputes this from team_invitations
    // before returning. Other call sites that build a TeamMember
    // standalone (createTeamMember, updateTeamMember) get the default
    // until a refresh fires, which is fine since the field is only
    // displayed in the grid and not used to drive any write logic.
    invitationAccepted: false,
    // BUG-005 — 'pending' is what the invite path writes now. Legacy invitees
    // stored as 'active' are caught by `applyInvitationStatuses`.
    invitationPending: r.status === "pending",
  };
}

/** Raw row behind each projected member, for the overlay below — it needs the
 *  stored status and `user_id`, which the client-facing shape drops. */
const rawRowOf = new WeakMap<TeamMember, MemberRow>();

function toMember(r: MemberRow): TeamMember {
  const m = rowToMember(r);
  rawRowOf.set(m, r);
  return m;
}

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

/* ===========================================================================
 * Roles
 * ========================================================================= */

export async function listTeamRoles(): Promise<TeamRole[]> {
  if (!(await crmReadAllowed())) return [];
  // Phase 2 — roles belong to the CURRENT team's owner workspace, so a
  // member browsing a shared team sees that team's roles, not their own.
  const team = await getCurrentTeam();
  if (!team) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("team_roles")
    .select(ROLE_SELECT)
    .eq("workspace_user_id", team.ownerUserId)
    .order("is_system", { ascending: false })
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return (data as RoleRow[]).map(rowToRole);
}

export async function createTeamRole(
  input: TeamRoleInput,
): Promise<{ data?: TeamRole; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  // Roles belong to the CURRENT team's owner workspace — an admin creating a
  // role creates it there, not under their own account (RLS:
  // can_manage_team_roles).
  const team = await getCurrentTeam();
  if (!team) return { error: "לא נבחר צוות" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("team_roles")
    .insert({
      workspace_user_id: team.ownerUserId,
      name: input.name?.trim() || "תפקיד חדש",
      is_system: false,
      module_permissions: input.modulePermissions ?? emptyModulePermissions(),
      system_permissions:
        input.systemPermissions ?? DEFAULT_SYSTEM_PERMISSIONS,
    })
    .select(ROLE_SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "יצירה נכשלה" };
  return { data: rowToRole(data as RoleRow) };
}

export async function updateTeamRole(
  id: string,
  patch: TeamRoleInput,
): Promise<{ data?: TeamRole; error?: string }> {
  const team = await getCurrentTeam();
  if (!team) return { error: "לא נבחר צוות" };
  const supabase = await createClient();
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name.trim();
  if (patch.modulePermissions !== undefined)
    row.module_permissions = patch.modulePermissions;
  if (patch.systemPermissions !== undefined)
    row.system_permissions = patch.systemPermissions;
  const { data, error } = await supabase
    .from("team_roles")
    .update(row)
    .eq("id", id)
    // Only the current team's roles — an admin of several workspaces must
    // not edit another workspace's role through this one's screen.
    .eq("workspace_user_id", team.ownerUserId)
    .select(ROLE_SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  // If the name changed, refresh the cached `role_name` on every member
  // pointing at this role so the grid stays in sync without a join.
  // (Owner-only under RLS; migration 20261024130000 also does this in a
  // trigger so it holds when an admin renames the role.)
  if (patch.name !== undefined) {
    await supabase
      .from("team_members")
      .update({ role_name: patch.name.trim() })
      .eq("role_id", id);
  }
  return { data: rowToRole(data as RoleRow) };
}

export async function deleteTeamRole(
  id: string,
): Promise<{ error?: string }> {
  const team = await getCurrentTeam();
  if (!team) return { error: "לא נבחר צוות" };
  const supabase = await createClient();
  // RLS forbids deleting system roles via its policy, so a custom role can
  // be removed but the four seeded ones are safe. Ask for the deleted id
  // back: an RLS-filtered delete is a silent no-op, not an error.
  const { data: gone, error } = await supabase
    .from("team_roles")
    .delete()
    .eq("id", id)
    .eq("workspace_user_id", team.ownerUserId)
    .select("id");
  if (error) return { error: error.message };
  if (!gone || gone.length === 0) return { error: "מחיקה נכשלה" };
  // Clear role_id on any orphaned members.
  await supabase
    .from("team_members")
    .update({ role_id: null, role_name: "" })
    .eq("role_id", id);
  return {};
}

/* ===========================================================================
 * Members
 * ========================================================================= */

/** Overlay `invitationAccepted` onto a set of team_members rows by
 *  cross-referencing the new `team_invitations` table. Shared by
 *  `listTeamMembers` (full grid load) and the create/update paths
 *  (so the row UsersView splices into its local state after a save
 *  carries the right status — otherwise the admin row flickers to
 *  ממתינה until the next page revalidation). */
async function applyInvitationStatuses(
  members: TeamMember[],
): Promise<void> {
  if (!members.length) return;
  const supabase = await createClient();
  try {
    const { data: claims } = await supabase.auth.getClaims();
    const userId = claims?.claims?.sub;
    const ownerEmail =
      (claims?.claims?.email as string | undefined)?.trim().toLowerCase() ??
      "";

    const { data: teamRows } = userId
      ? await supabase
          .from("teams")
          .select("id")
          .eq("owner_user_id", userId)
      : { data: null as { id: string }[] | null };
    const teamIds = (teamRows ?? []).map((t) => t.id);

    const statusByEmail = new Map<string, "accepted" | "pending">();
    if (teamIds.length) {
      const { data: invs } = await supabase
        .from("team_invitations")
        .select("email, accepted_at, revoked_at")
        .in("team_id", teamIds);
      for (const i of invs ?? []) {
        const e = (i.email as string).trim().toLowerCase();
        if (!e) continue;
        if (i.accepted_at) {
          statusByEmail.set(e, "accepted");
        } else if (!i.revoked_at && statusByEmail.get(e) !== "accepted") {
          statusByEmail.set(e, "pending");
        }
      }
    }

    for (const m of members) {
      const e = m.email.trim().toLowerCase();
      if (e && e === ownerEmail) {
        // Workspace owner is always "accepted" — they didn't need an
        // invitation to join their own team. This is the case that
        // was flipping to ממתינה in the UI after the admin saved
        // changes to their own row, because create/update returned
        // a member with the default `invitationAccepted: false`.
        m.invitationAccepted = true;
      } else if (e && statusByEmail.get(e) === "accepted") {
        m.invitationAccepted = true;
      } else {
        m.invitationAccepted = false;
      }

      // BUG-005 — a row created before invitees were written as 'pending'
      // is stored 'active' even though nobody has joined. Same test the seat
      // count uses (`countBillableRoster`): unlinked, not the owner, and the
      // email still has an outstanding invitation. Projected as pending so
      // the grid, the assignee picker and the bill all agree.
      const raw = rawRowOf.get(m);
      if (
        raw &&
        raw.status === "active" &&
        !raw.user_id &&
        e &&
        e !== ownerEmail &&
        statusByEmail.get(e) === "pending"
      ) {
        m.invitationPending = true;
        m.status = "inactive";
      }
    }
  } catch {
    // Best-effort overlay — never block writes/reads on this.
  }
}

export async function listTeamMembers(): Promise<TeamMember[]> {
  if (!(await crmReadAllowed())) return [];
  // Phase 2 — the roster is the CURRENT team's owner workspace, so members
  // of a shared team see the same directory the owner does.
  const team = await getCurrentTeam();
  if (!team) return [];
  const supabase = await createClient();
  // Spec 11 migration may not be applied yet — fall back to base
  // columns if the SELECT errors on a spec-11 column. The verdict is
  // cached for the rest of the process lifetime.
  // The `as unknown as` cast widens past Supabase's literal-string
  // SELECT type-checker so the runtime fallback compiles.
  //
  // Spec 8 §21 — range-paged past PostgREST's max_rows (1,000 on hosted
  // Supabase) like every other team-wide list; `id` breaks created_at ties.
  const run = (select: string) =>
    fetchAllRows<MemberRow>(
      (from, to, withCount) =>
        supabase
          .from("team_members")
          .select(select, withCount ? { count: "exact" } : undefined)
          .eq("workspace_user_id", team.ownerUserId)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to) as unknown as PromiseLike<CountedPage<MemberRow>>,
    );
  let res = await run(MEMBER_SELECT());
  if (
    res.error &&
    memberSelectHasSpec11 &&
    isMissingSpec11ColumnError({ message: res.error })
  ) {
    memberSelectHasSpec11 = false;
    res = await run(MEMBER_SELECT_BASE);
  }
  if (res.error) return [];
  const members = res.rows.map(toMember);
  await applyInvitationStatuses(members);

  return members;
}

export async function createTeamMember(
  input: TeamMemberInput,
  opts: {
    /** BUG-005 — 'pending' for someone who is being invited and has not
     *  joined. Overrides `input.status`, which only knows the UI's
     *  active/inactive pair. */
    persistedStatus?: "pending";
  } = {},
): Promise<{ data?: TeamMember; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const insertRow = {
    workspace_user_id: userId,
    full_name: input.fullName?.trim() ?? "",
    email: input.email?.trim() ?? "",
    phone: input.phone?.trim() ?? "",
    avatar_url: input.avatarUrl ?? "",
    role_id: input.roleId ?? null,
    role_name: input.roleName?.trim() ?? "",
    status: opts.persistedStatus ?? toPersistedStatus(input.status ?? "active"),
  };
  let res = await supabase
    .from("team_members")
    .insert(insertRow)
    .select(MEMBER_SELECT())
    .single();
  if (
    res.error &&
    memberSelectHasSpec11 &&
    isMissingSpec11ColumnError(res.error)
  ) {
    memberSelectHasSpec11 = false;
    res = (await supabase
      .from("team_members")
      .insert(insertRow)
      .select(MEMBER_SELECT_BASE)
      .single()) as unknown as typeof res;
  }
  if (res.error || !res.data) {
    return { error: res.error?.message ?? "יצירה נכשלה" };
  }
  const member = toMember(res.data as unknown as MemberRow);
  // Compute invitationAccepted so the row UsersView splices into
  // its local state shows the right pill without waiting for a
  // full grid refetch.
  await applyInvitationStatuses([member]);
  return { data: member };
}

export async function updateTeamMember(
  id: string,
  patch: TeamMemberInput,
): Promise<{ data?: TeamMember; error?: string }> {
  const supabase = await createClient();
  const row: Record<string, unknown> = {};
  if (patch.fullName !== undefined) row.full_name = patch.fullName.trim();
  if (patch.email !== undefined) row.email = patch.email.trim();
  if (patch.phone !== undefined) row.phone = patch.phone.trim();
  if (patch.avatarUrl !== undefined) row.avatar_url = patch.avatarUrl;
  if (patch.roleId !== undefined) row.role_id = patch.roleId;
  if (patch.roleName !== undefined) row.role_name = patch.roleName.trim();
  if (patch.status !== undefined) {
    // BUG-005 — an invitee's status is owned by the invitation, not the
    // menu. Activating them by hand would bill a seat for someone who never
    // joined (acceptance flips the row to active on its own); "deactivating"
    // them is what they already are, so it is simply not written.
    const { data: current } = await supabase
      .from("team_members")
      .select("status")
      .eq("id", id)
      .maybeSingle<{ status: string }>();
    if (current?.status === "pending") {
      if (patch.status === "active") {
        return {
          error:
            "המשתמש טרם אישר את ההזמנה. הוא יופעל אוטומטית כשיצטרף, או שניתן לבטל את ההזמנה.",
        };
      }
      patch = { ...patch, status: undefined, removedAt: undefined };
    }
  }
  if (patch.status !== undefined) {
    row.status = toPersistedStatus(patch.status);
    // Spec 11.4 — auto-stamp `removed_at` when a status transition
    // takes the user to inactive (so we always have a deactivation
    // date) and clear it when reactivating. Callers can still
    // override by passing `removedAt` explicitly in the same patch.
    if (patch.removedAt === undefined) {
      row.removed_at = patch.status === "inactive"
        ? new Date().toISOString()
        : null;
    }
  }
  if (patch.removedAt !== undefined) row.removed_at = patch.removedAt;
  if (patch.emailVerified !== undefined) row.email_verified = patch.emailVerified;
  if (patch.verificationSentAt !== undefined) {
    row.verification_sent_at = patch.verificationSentAt;
  }
  // If the spec-11 migration hasn't been applied yet, strip those
  // columns from the write payload so the UPDATE doesn't fail. The
  // read side already detects + caches the same condition.
  if (!memberSelectHasSpec11) {
    delete row.removed_at;
    delete row.email_verified;
    delete row.verification_sent_at;
  }
  // If, after stripping, there's nothing left to write (e.g. a
  // resend-verification call before the migration has shipped), skip
  // the UPDATE entirely — Supabase's empty-body UPDATE returns 0
  // rows, and `.single()` then throws PGRST116 ("Cannot coerce the
  // result to a single JSON object"). Fetch + return the current row
  // instead so the caller sees a successful "no-op" response.
  if (Object.keys(row).length === 0) {
    const fetchRes = await supabase
      .from("team_members")
      .select(MEMBER_SELECT())
      .eq("id", id)
      .single();
    if (fetchRes.error || !fetchRes.data) {
      return { error: fetchRes.error?.message ?? "המשתמש לא נמצא" };
    }
    const m = toMember(fetchRes.data as unknown as MemberRow);
    await applyInvitationStatuses([m]);
    return { data: m };
  }
  let res = await supabase
    .from("team_members")
    .update(row)
    .eq("id", id)
    .select(MEMBER_SELECT())
    .single();
  if (
    res.error &&
    memberSelectHasSpec11 &&
    isMissingSpec11ColumnError(res.error)
  ) {
    memberSelectHasSpec11 = false;
    delete row.removed_at;
    delete row.email_verified;
    delete row.verification_sent_at;
    // If all writable fields were spec-11-only, do the same
    // fetch-instead-of-update fallback as the upfront empty-row check.
    if (Object.keys(row).length === 0) {
      const fetchRes = await supabase
        .from("team_members")
        .select(MEMBER_SELECT_BASE)
        .eq("id", id)
        .single();
      if (fetchRes.error || !fetchRes.data) {
        return { error: fetchRes.error?.message ?? "המשתמש לא נמצא" };
      }
      const m = toMember(fetchRes.data as unknown as MemberRow);
      await applyInvitationStatuses([m]);
      return { data: m };
    }
    res = (await supabase
      .from("team_members")
      .update(row)
      .eq("id", id)
      .select(MEMBER_SELECT_BASE)
      .single()) as unknown as typeof res;
  }
  if (res.error || !res.data) {
    return { error: res.error?.message ?? "עדכון נכשל" };
  }

  // Spec 13 — if the row we just updated belongs to the CURRENT user
  // (matched by email), mirror the shared fields into the `profiles`
  // table too so the header avatar / account settings / profile page
  // pick up the changes without a separate save.
  await mirrorMemberPatchToCurrentProfile(res.data as unknown as MemberRow, patch);

  const member = toMember(res.data as unknown as MemberRow);
  await applyInvitationStatuses([member]);
  return { data: member };
}

/**
 * Spec 13 — mirror selected fields from a just-updated `team_members`
 * row into the `profiles` row of the current user, when they match.
 * Best-effort: errors are swallowed so the primary update result
 * surfaces unchanged.
 */
async function mirrorMemberPatchToCurrentProfile(
  row: MemberRow,
  patch: TeamMemberInput,
): Promise<void> {
  try {
    const supabase = await createClient();
    const { data: claims } = await supabase.auth.getClaims();
    const currentUserId = claims?.claims?.sub;
    if (!currentUserId) return;
    const { data: profile } = await supabase
      .from("profiles")
      .select("id, email")
      .eq("id", currentUserId)
      .maybeSingle();
    if (!profile) return;
    if (profile.email !== row.email) return; // not the same person
    const mirror: Record<string, unknown> = {};
    if (patch.fullName !== undefined) mirror.full_name = patch.fullName.trim();
    if (patch.phone !== undefined) mirror.phone = patch.phone.trim();
    if (patch.avatarUrl !== undefined) mirror.avatar_url = patch.avatarUrl;
    // Email changes go through Supabase Auth, not a raw column write —
    // avoid drift by skipping email mirroring here.
    if (Object.keys(mirror).length === 0) return;
    await supabase.from("profiles").update(mirror).eq("id", currentUserId);
  } catch {
    /* best-effort — primary update already succeeded */
  }
}

export async function deleteTeamMembers(
  ids: string[],
): Promise<{ error?: string }> {
  if (ids.length === 0) return {};
  const supabase = await createClient();
  const { error } = await supabase
    .from("team_members")
    .delete()
    .in("id", ids);
  if (error) return { error: error.message };
  return {};
}

// `summarizeRoleAccess` lives in `team-types.ts` (client-safe) so the
// user-edit dialog can import it without pulling in supabase server code.

/* ===========================================================================
 * Avatar upload
 * ========================================================================= */

/**
 * Upload an avatar image into the `avatars` bucket and return the
 * persistent public URL. Path is `<workspace_user_id>/<sha-prefix>.<ext>`
 * so the storage RLS policy (defined in 20260607130000_avatars_bucket.sql)
 * can scope writes per-workspace. The file is upserted, so re-uploading
 * the same file is idempotent.
 *
 * Returns a public URL — the bucket is `public: true`, so the URL works
 * directly without signed-URL refresh.
 */
export async function uploadTeamMemberAvatar(
  file: File,
): Promise<{ url?: string; error?: string }> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const workspaceId = claims?.claims?.sub;
  if (!workspaceId) return { error: "לא מחובר" };

  // Sniff the file's extension from its name. We can't trust the MIME
  // type alone (browsers can lie / be missing it for some image types),
  // but if there's no usable name we fall back to `.png` which Supabase
  // serves with the correct content-type from the upload below anyway.
  const dot = file.name.lastIndexOf(".");
  const ext =
    dot > 0
      ? file.name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "")
      : "png";
  const safeExt = ext.length > 0 && ext.length <= 5 ? ext : "png";

  const buffer = Buffer.from(await file.arrayBuffer());
  // Content-hash prefix → idempotent uploads and a path-safe name without
  // leaking the user's original filename. 16 chars is collision-resistant
  // inside a per-workspace folder of avatars.
  const hash = createHash("sha256").update(buffer).digest("hex").slice(0, 16);
  const path = `${workspaceId}/${hash}.${safeExt}`;

  const { error } = await supabase.storage
    .from("avatars")
    .upload(path, buffer, {
      contentType: file.type || `image/${safeExt}`,
      upsert: true,
      cacheControl: "3600",
    });
  if (error) return { error: error.message };

  const { data } = supabase.storage.from("avatars").getPublicUrl(path);
  return { url: data.publicUrl };
}
