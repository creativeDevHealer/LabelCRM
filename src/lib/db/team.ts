import { createHash } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import {
  DEFAULT_SYSTEM_PERMISSIONS,
  emptyModulePermissions,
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
};

const ROLE_SELECT =
  "id, name, is_system, module_permissions, system_permissions, created_at";
const MEMBER_SELECT =
  "id, full_name, email, phone, avatar_url, role_id, role_name, status, last_login_at, created_at";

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
  // Coerce against the canonical four-status union — defaults to "active"
  // for unknown / legacy values so existing rows keep rendering.
  const status: TeamMemberStatus = (
    ["active", "on_hold", "pending", "suspended"] as const
  ).includes(r.status as never)
    ? (r.status as TeamMemberStatus)
    : "active";
  return {
    id: r.id,
    fullName: r.full_name,
    email: r.email,
    phone: r.phone,
    avatarUrl: r.avatar_url,
    roleId: r.role_id,
    roleName: r.role_name,
    status,
    lastLoginAt: r.last_login_at,
    createdAt: r.created_at,
  };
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
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("team_roles")
    .select(ROLE_SELECT)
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
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("team_roles")
    .insert({
      workspace_user_id: userId,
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
    .select(ROLE_SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  // If the name changed, refresh the cached `role_name` on every member
  // pointing at this role so the grid stays in sync without a join.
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
  const supabase = await createClient();
  // RLS forbids deleting system roles via its policy, so a custom role can
  // be removed but the four seeded ones are safe.
  const { error } = await supabase.from("team_roles").delete().eq("id", id);
  if (error) return { error: error.message };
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

export async function listTeamMembers(): Promise<TeamMember[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("team_members")
    .select(MEMBER_SELECT)
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return (data as MemberRow[]).map(rowToMember);
}

export async function createTeamMember(
  input: TeamMemberInput,
): Promise<{ data?: TeamMember; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("team_members")
    .insert({
      workspace_user_id: userId,
      full_name: input.fullName?.trim() ?? "",
      email: input.email?.trim() ?? "",
      phone: input.phone?.trim() ?? "",
      avatar_url: input.avatarUrl ?? "",
      role_id: input.roleId ?? null,
      role_name: input.roleName?.trim() ?? "",
      status: input.status ?? "active",
    })
    .select(MEMBER_SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "יצירה נכשלה" };
  return { data: rowToMember(data as MemberRow) };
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
  if (patch.status !== undefined) row.status = patch.status;
  const { data, error } = await supabase
    .from("team_members")
    .update(row)
    .eq("id", id)
    .select(MEMBER_SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  return { data: rowToMember(data as MemberRow) };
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
