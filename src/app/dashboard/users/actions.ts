"use server";

import { revalidatePath } from "next/cache";
import {
  createTeamMember,
  createTeamRole,
  deleteTeamMembers,
  deleteTeamRole,
  updateTeamMember,
  updateTeamRole,
  uploadTeamMemberAvatar,
  type TeamMember,
  type TeamMemberInput,
  type TeamRole,
  type TeamRoleInput,
} from "@/lib/db/team";

const touch = () => revalidatePath("/dashboard/users");

/* ----------------------- Roles ----------------------- */

export async function createRoleAction(
  input: TeamRoleInput,
): Promise<{ data?: TeamRole; error?: string }> {
  const res = await createTeamRole(input);
  if (!res.error) touch();
  return res;
}

export async function updateRoleAction(
  id: string,
  patch: TeamRoleInput,
): Promise<{ data?: TeamRole; error?: string }> {
  const res = await updateTeamRole(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deleteRoleAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await deleteTeamRole(id);
  if (!res.error) touch();
  return res;
}

/* ----------------------- Members --------------------- */

export async function createMemberAction(
  input: TeamMemberInput,
): Promise<{ data?: TeamMember; error?: string }> {
  const res = await createTeamMember(input);
  if (!res.error) touch();
  return res;
}

export async function updateMemberAction(
  id: string,
  patch: TeamMemberInput,
): Promise<{ data?: TeamMember; error?: string }> {
  const res = await updateTeamMember(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deleteMembersAction(
  ids: string[],
): Promise<{ error?: string }> {
  const res = await deleteTeamMembers(ids);
  if (!res.error) touch();
  return res;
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
  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "קובץ חסר" };
  if (file.size === 0) return { error: "קובץ ריק" };
  if (file.size > 4 * 1024 * 1024) return { error: "קובץ גדול מדי (מקס׳ 4MB)" };
  if (!file.type.startsWith("image/")) return { error: "סוג קובץ לא נתמך" };
  return await uploadTeamMemberAvatar(file);
}
