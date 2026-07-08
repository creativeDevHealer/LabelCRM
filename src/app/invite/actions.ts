"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { acceptInvitation, lookupInvitationByToken } from "@/lib/db/teams";

export type InviteSignupResult = { error: string } | undefined;

/** Public lookup wrapper for the invite landing page. */
export async function lookupInviteAction(token: string) {
  return lookupInvitationByToken(token);
}

/** Sign up with the invitation email, then verify OTP before joining the team. */
export async function signUpFromInviteAction(
  formData: FormData,
): Promise<InviteSignupResult> {
  const token = String(formData.get("token") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  if (!token) return { error: "קישור ההזמנה אינו תקין" };
  const invitation = await lookupInvitationByToken(token);
  if (!invitation) return { error: "ההזמנה לא נמצאה" };
  if (invitation.revokedAt) return { error: "ההזמנה בוטלה" };
  if (invitation.acceptedAt) return { error: "ההזמנה כבר נוצלה" };
  if (new Date(invitation.expiresAt) < new Date()) {
    return { error: "תוקף ההזמנה פג" };
  }

  const email = invitation.email.trim();
  if (!password) return { error: "יש להזין סיסמא" };
  if (password.length < 8) {
    return { error: "הסיסמא חייבת להכיל לפחות 8 תווים" };
  }
  if (password !== confirm) {
    return { error: "נראה שהסיסמא שאימתת שונה והסיסמא שלך" };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { invited_team_token: token },
    },
  });

  if (error) {
    if (error.message.toLowerCase().includes("registered")) {
      return {
        error:
          "כתובת הדוא׳ל כבר רשומה. התחבר עם החשבון הקיים ואז קבל את ההזמנה.",
      };
    }
    return { error: error.message };
  }

  redirect(
    `/verify?email=${encodeURIComponent(email)}&invite=${encodeURIComponent(token)}`,
  );
}

/** Accept a pending invitation after the user is authenticated. */
export async function acceptInviteAction(
  token: string,
): Promise<{ ok?: true; error?: string }> {
  const res = await acceptInvitation(token);
  if (res.error) return { error: res.error };
  return { ok: true };
}
