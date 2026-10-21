"use server";

import { revalidatePath } from "next/cache";
import {
  changeCurrentPassword,
  updateCurrentProfile,
  uploadProfilePhoto,
  type ProfileUpdate,
} from "@/lib/db/profile";
import { createClient } from "@/lib/supabase/server";

/**
 * Profile changes affect more than just /dashboard/profile — the Header
 * (rendered by /dashboard/layout) reads `full_name`, `role`, and
 * `avatar_url` straight off the same profile row. Revalidating with the
 * `"layout"` scope invalidates the entire dashboard subtree so the
 * Sidebar/Header re-render with the fresh profile values after every
 * save, not just the profile page body.
 */
const touch = () => revalidatePath("/dashboard", "layout");

/* --------------- Profile fields --------------- */

export async function updateProfileAction(
  patch: ProfileUpdate,
): Promise<{ error?: string }> {
  const res = await updateCurrentProfile(patch, { failIfNoRow: true });
  if (!res.error) touch();
  return res;
}

/**
 * Upload a profile photo AND persist its URL on the user's profile row
 * in a single round-trip. Doing the persist server-side (instead of
 * letting the client follow up with an `updateProfileAction`) means the
 * avatar survives a refresh as soon as the upload returns — there's no
 * intermediate "uploaded but not saved" state where a reload would
 * lose the new image.
 */
export async function uploadProfilePhotoAction(
  formData: FormData,
): Promise<{ url?: string; error?: string }> {
  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "קובץ חסר" };
  if (file.size === 0) return { error: "קובץ ריק" };
  if (file.size > 4 * 1024 * 1024) return { error: "קובץ גדול מדי (מקס׳ 4MB)" };
  if (!file.type.startsWith("image/")) return { error: "סוג קובץ לא נתמך" };

  const res = await uploadProfilePhoto(file);
  if (res.error || !res.url) return { error: res.error ?? "העלאה נכשלה" };

  // Persist the URL on the profile row so it's there after a refresh.
  // If this update fails the file is already in the bucket, but the
  // profile won't point at it — surface that as an error so the caller
  // can decide whether to retry.
  const persist = await updateCurrentProfile(
    { avatar_url: res.url },
    { failIfNoRow: true },
  );
  if (persist.error) return { error: persist.error };

  touch();
  return { url: res.url };
}

/* --------------- Password --------------- */

/**
 * Set / change the signed-in user's password.
 *
 *   - Users who signed up via email+password MUST verify the current
 *     one. Supabase has no "verify current password" call, so we
 *     re-`signInWithPassword` and let it fail if it's wrong.
 *   - OAuth-only users (Google, etc.) have no current password to
 *     verify — we just set the new one. Detected server-side via the
 *     auth identities list so the client can't lie about being OAuth.
 *
 * `currentPassword` is therefore optional; the action decides whether
 * to require it based on the user's identities, not on the client's
 * claim.
 */
export async function changePasswordAction(
  currentPassword: string,
  newPassword: string,
): Promise<{ error?: string }> {
  if (newPassword.length < 8)
    return { error: "סיסמה חדשה חייבת להיות באורך 8 תווים לפחות" };

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  const identities = userData.user?.identities ?? [];
  // The "email" identity is the one that owns a password. If it's
  // present the user is a password-based account and we MUST verify.
  // Otherwise they signed up via OAuth only and the call sets a
  // password for the first time.
  const hasPasswordIdentity = identities.some((i) => i.provider === "email");

  if (hasPasswordIdentity) {
    if (!currentPassword) return { error: "יש להזין סיסמה נוכחית" };
    if (currentPassword === newPassword)
      return { error: "הסיסמה החדשה חייבת להיות שונה מהנוכחית" };

    const { data: claims } = await supabase.auth.getClaims();
    const email = claims?.claims?.email as string | undefined;
    if (!email) return { error: "לא ניתן לאמת את הסיסמה הנוכחית" };

    const { error: signInErr } = await supabase.auth.signInWithPassword({
      email,
      password: currentPassword,
    });
    if (signInErr) return { error: "הסיסמה הנוכחית שגויה" };
  }

  const res = await changeCurrentPassword(newPassword);
  if (!res.error) touch();
  return res;
}
