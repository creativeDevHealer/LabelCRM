"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { acceptInvitation, lookupInvitationByToken } from "@/lib/db/teams";
import { enterInvitedTeam } from "@/lib/onboarding/invited";

export type InviteSignupResult = { error: string } | undefined;

/** Public lookup wrapper for the invite landing page. */
export async function lookupInviteAction(token: string) {
  return lookupInvitationByToken(token);
}

/**
 * Sign up with the invitation email, then verify OTP before joining the team.
 *
 * Name and phone are collected here rather than in a later step: someone
 * joining an existing team should answer four questions and be inside, not
 * walk the full onboarding flow (business profile, activity, CRM import,
 * plan). Both are stashed in user_metadata so the verify step can write them
 * to the profile once the account actually exists.
 */
export async function signUpFromInviteAction(
  formData: FormData,
): Promise<InviteSignupResult> {
  const token = String(formData.get("token") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  const fullName = String(formData.get("fullName") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim();

  if (!token) return { error: "קישור ההזמנה אינו תקין" };
  if (!fullName) return { error: "יש להזין שם מלא" };
  if (!phone) return { error: "יש להזין מספר טלפון" };
  const invitation = await lookupInvitationByToken(token);
  if (!invitation) return { error: "ההזמנה לא נמצאה" };
  if (invitation.revokedAt) return { error: "ההזמנה בוטלה" };
  if (invitation.acceptedAt) return { error: "ההזמנה כבר נוצלה" };
  if (new Date(invitation.expiresAt) < new Date()) {
    return { error: "תוקף ההזמנה פג" };
  }

  const email = invitation.email.trim();
  if (!password) return { error: "יש להזין סיסמה" };
  if (password.length < 8) {
    return { error: "הסיסמה חייבת להכיל לפחות 8 תווים" };
  }
  if (password !== confirm) {
    return { error: "נראה שהסיסמה שאימתת שונה והסיסמה שלך" };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: {
        invited_team_token: token,
        full_name: fullName,
        invited_phone: phone,
      },
    },
  });

  if (error) {
    if (error.message.toLowerCase().includes("registered")) {
      return {
        error:
          "כתובת הדוא״ל כבר רשומה. התחבר עם החשבון הקיים ואז קבל את ההזמנה.",
      };
    }
    return { error: error.message };
  }

  redirect(
    `/verify?email=${encodeURIComponent(email)}&invite=${encodeURIComponent(token)}`,
  );
}

/**
 * Accept a pending invitation for an already-authenticated user.
 *
 * An existing account needs no registration and no onboarding — accept, land
 * in the team, done. `enterInvitedTeam` makes that team the active one so the
 * dashboard opens on the team they were invited to rather than their own.
 */
export async function acceptInviteAction(
  token: string,
): Promise<{ ok?: true; error?: string }> {
  const res = await acceptInvitation(token);
  if (res.error || !res.team) return { error: res.error ?? "ההזמנה לא נמצאה" };
  await enterInvitedTeam(res.team.id);
  return { ok: true };
}
