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

const touch = () => revalidatePath("/dashboard/users");

/**
 * Returns only ACTIVE team members (spec 4.4 — "Must be selected from
 * active system users"). Suspended / pending / on-hold rows are
 * filtered out so the assignee picker never offers someone who can't
 * actually be assigned work.
 */
export async function listActiveTeamMembersAction(): Promise<TeamMember[]> {
  try {
    const all = await listTeamMembers();
    return all.filter((m) => m.status === "active");
  } catch {
    return [];
  }
}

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

/**
 * Spec 11.3 — Resend the email-verification link for a user. The
 * actual SMTP / Supabase auth call is stubbed for now (verification
 * email infrastructure will land later); the action still:
 *   - stamps `verification_sent_at` with `now()` so the UI can
 *     rate-limit the resend button (e.g. disable for 60s)
 *   - leaves `email_verified` alone — the user clicks the link to
 *     flip that flag in a separate webhook
 *
 * Returns `{ ok: true, sentAt }` on success so the caller can update
 * the in-memory user row without a refetch.
 */
/**
 * ⚠️ TODO(client-confirmation) — Spec 11.3 semantics need product sign-off
 * ─────────────────────────────────────────────────────────────────────────
 * Open question: what does "email verified" actually MEAN for a team
 * member in LabelCRM's model? The admin who clicks "Send verification"
 * never sees the team member's inbox, so the meaning of the chip
 * depends on whether team members are expected to log in themselves.
 *
 * Three candidate interpretations — confirm with client before
 * iterating further:
 *
 *   A) Team members ARE LabelCRM users who log in.
 *      → Current implementation. Verified = "they clicked the link in
 *        their own inbox and now have an active auth account".
 *      → This action sends a real email via Supabase; the chip flips
 *        once Supabase's `auth.users.email_confirmed_at` is non-null
 *        (today we still need a webhook / trigger to propagate that
 *        flip back to `team_members.email_verified` — also pending).
 *
 *   B) Team members are reference records only (assignees, owners).
 *      → Verified = admin manually confirmed the address out-of-band
 *        (phone, Slack, etc.) and toggled the chip themselves.
 *      → Remove this action, replace the chip with a click-to-toggle
 *        pill that calls `updateMemberAction({ emailVerified: !x })`.
 *      → `verification_sent_at` becomes "last admin-toggle audit",
 *        not "last email sent".
 *
 *   C) Hybrid — auto-verify if the member also has an `auth.users`
 *      row that's confirmed; otherwise hide the resend button and
 *      show "לא מאומת" as a pure indicator.
 *      → Needs a join check at row load time.
 *
 * Until product clarifies, I'm shipping Option A (the literal spec
 * reading) because it's the only one that actually wires
 * `auth.resend` + `signInWithOtp` to a real send. If we switch to B
 * or C, this entire action can be removed/replaced.
 * ─────────────────────────────────────────────────────────────────────────
 *
 * Spec 11.3 — actually deliver a verification email. Uses ONLY the
 * anon key — same auth surface the public `/signup` page uses, so no
 * service-role key required.
 *
 * Strategy:
 *
 *   1. Try `auth.resend({ type: "signup", email })`. Works for users
 *      who already exist in `auth.users` but never confirmed (signed
 *      up via /signup and didn't click the link).
 *
 *   2. If Supabase says "user not found" (typical for members added
 *      via the admin grid — they don't have an `auth.users` row yet),
 *      fall back to `auth.signInWithOtp({ email, options: {
 *      shouldCreateUser: true } })`. This CREATES the auth user AND
 *      emails a magic link in one call — both with the anon key.
 *      The recipient clicks the link → they're verified AND signed
 *      in to the dashboard.
 *
 * Both paths use the project's configured SMTP (Project Settings →
 * Auth → SMTP). Supabase's default mailer is rate-limited to 2
 * emails/hour for bootstrap; production needs Resend / SendGrid /
 * Postmark / etc.
 *
 * The `verification_sent_at` column is stamped best-effort (needs
 * the spec-11 migration) so the grid can show "last sent".
 */
export async function resendVerificationEmailAction(
  id: string,
): Promise<{ sentAt?: string; mode?: "resend" | "invite"; error?: string }> {
  const supabase = await createClient();

  // 1. Look up the member's email — never trust the client-supplied
  //    value (a malicious client could spoof an id to spam a third
  //    party).
  const { data: row, error: rowErr } = await supabase
    .from("team_members")
    .select("email")
    .eq("id", id)
    .maybeSingle();
  if (rowErr) return { error: rowErr.message };
  if (!row?.email) return { error: "המשתמש לא נמצא" };
  const email = row.email;

  const origin = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  const emailRedirectTo = origin ? `${origin}/dashboard` : undefined;

  // 2. Try the resend path first. If the user already exists in
  //    auth.users and is unconfirmed, this re-issues the signup
  //    confirmation email.
  let mode: "resend" | "invite" = "resend";
  const resendRes = await supabase.auth.resend({
    type: "signup",
    email,
    options: emailRedirectTo ? { emailRedirectTo } : undefined,
  });

  if (resendRes.error) {
    const msg = resendRes.error.message.toLowerCase();
    const isUserNotFound =
      msg.includes("not found") ||
      msg.includes("does not exist") ||
      msg.includes("user_not_found");
    const isAlreadyConfirmed =
      msg.includes("already confirmed") || msg.includes("already verified");

    if (isAlreadyConfirmed) {
      return { error: "המשתמש כבר מאומת" };
    }

    if (isUserNotFound) {
      // 3. Fall back to OTP magic link. This creates the auth.users
      //    row AND sends the email — same anon-key surface the
      //    /signup page uses, no service role required.
      mode = "invite";
      const otpRes = await supabase.auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: true,
          emailRedirectTo,
        },
      });
      if (otpRes.error) {
        // Common SMTP misconfiguration / rate-limit surfaces here.
        return { error: `שליחת ההזמנה נכשלה: ${otpRes.error.message}` };
      }
    } else {
      // Some other auth error — surface verbatim.
      return { error: resendRes.error.message };
    }
  }

  // 4. Stamp the audit timestamp (best-effort, needs the spec-11
  //    migration). Failure here doesn't block the email send.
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
  return { sentAt, mode };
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
