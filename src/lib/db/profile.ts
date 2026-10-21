import { createHash } from "node:crypto";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export type Profile = {
  id: string;
  full_name: string | null;
  company_name: string | null;
  occupation: string | null;
  occupation_other: string | null;
  client_volume: string | null;
  main_goal: string | null;
  lead_sources: string[] | null;
  onboarding_completed: boolean;
  /* Personal-profile page columns (migration 20260608130000). */
  phone: string;
  email: string;
  role: string;
  avatar_url: string;
  signature_name: string;
  signature_role: string;
  signature_phone: string;
  created_at: string;
  updated_at: string;
};

/** Subset of Profile that the client may update directly. */
export type ProfileUpdate = Partial<
  Omit<Profile, "id" | "created_at" | "updated_at">
>;

/**
 * Fetch the current user's profile row. Returns null if no user is signed in
 * or the row doesn't exist yet (e.g. the post-signup trigger hasn't fired).
 *
 * Spec 8 §21 — memoized per request (React cache): the dashboard layout and
 * the page both read it on every load. A server action runs outside the
 * render's cache scope, so an update followed by a re-read is never stale.
 */
export const getCurrentProfile = cache(async (): Promise<Profile | null> => {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (!userId) return null;

  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();

  if (error || !data) return null;
  return data as Profile;
});

/**
 * Update fields on the current user's profile. RLS allows users to update
 * their own row only. Returns the Supabase error message if anything failed.
 *
 * Spec 13 — profile data must stay synchronized across User Profile,
 * User Management, Header, and Account Settings. The Header + Account
 * Settings + User Profile all read from `profiles`, so updating that
 * one row covers three of the four surfaces. The User Management grid
 * reads from `team_members`, which is a separate table — so when the
 * current user has a matching `team_members` row (looked up by email),
 * we mirror the shared fields there too in the same call.
 */
export async function updateCurrentProfile(
  patch: ProfileUpdate,
  /** Report an UPDATE that matched no row as a failure. The profile page
   *  sets this; other callers keep their previous behaviour. */
  opts: { failIfNoRow?: boolean } = {},
): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (!userId) return { error: "לא מחובר" };

  const { data: updated, error } = await supabase
    .from("profiles")
    .update(patch)
    .eq("id", userId)
    .select("id");

  if (error) {
    console.error("[profile] update failed", error.message);
    return { error: "שמירת השינויים נכשלה. נסו שוב." };
  }
  // An UPDATE that matches no row (missing profile row, RLS filtering it
  // out) is not an error to PostgREST — it would report success while
  // storing nothing, i.e. a silent discard. Treat it as the failure it is.
  if (opts.failIfNoRow && (!updated || updated.length === 0)) {
    console.error("[profile] update matched no row", userId);
    return { error: "שמירת השינויים נכשלה. נסו שוב." };
  }

  // Spec 13 — fan the user-visible fields out to the matching
  // team_members row so the User Management grid reflects edits made
  // on the profile page. Best-effort: an error here doesn't roll
  // back the primary profile update.
  const mirrorPatch: Record<string, unknown> = {};
  if (patch.full_name !== undefined) mirrorPatch.full_name = patch.full_name;
  if (patch.phone !== undefined) mirrorPatch.phone = patch.phone;
  if (patch.email !== undefined) mirrorPatch.email = patch.email;
  if (patch.avatar_url !== undefined) mirrorPatch.avatar_url = patch.avatar_url;
  if (Object.keys(mirrorPatch).length > 0) {
    // Look up the current user's `team_members` row by their email
    // (the canonical join key — no FK exists). When none matches
    // (e.g. owner-only workspace), the no-op update is harmless.
    const { data: profileRow } = await supabase
      .from("profiles")
      .select("email")
      .eq("id", userId)
      .maybeSingle();
    const lookupEmail = (patch.email as string | undefined) ?? profileRow?.email;
    if (lookupEmail) {
      await supabase
        .from("team_members")
        .update(mirrorPatch)
        .eq("email", lookupEmail);
    }
  }

  return {};
}

/**
 * Upload a profile photo into the existing `avatars` bucket and return
 * the persistent public URL. Path: `<userId>/profile-<sha-prefix>.<ext>`.
 * Re-uses the same RLS policies the team-member avatar pipeline relies
 * on so a separate bucket migration isn't necessary.
 */
export async function uploadProfilePhoto(
  file: File,
): Promise<{ url?: string; error?: string }> {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (!userId) return { error: "לא מחובר" };

  const dot = file.name.lastIndexOf(".");
  const ext =
    dot > 0
      ? file.name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "")
      : "png";
  const safeExt = ext.length > 0 && ext.length <= 5 ? ext : "png";

  const buffer = Buffer.from(await file.arrayBuffer());
  const hash = createHash("sha256").update(buffer).digest("hex").slice(0, 16);
  const path = `${userId}/profile-${hash}.${safeExt}`;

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

/**
 * Change the current user's password via Supabase Auth. The DAL
 * deliberately doesn't accept the "current password" — Supabase doesn't
 * need it (the session is already authenticated) — but the server
 * action validates it client-side first by re-signing-in with the
 * stated current password before applying the new one.
 */
export async function changeCurrentPassword(
  newPassword: string,
): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) return { error: error.message };
  return {};
}
