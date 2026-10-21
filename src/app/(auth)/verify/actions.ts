"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { postAuthDestination } from "@/lib/auth/redirects";
import { recordActivity } from "@/lib/activity-log";
import { trackEvent } from "@/lib/analytics/events";
import { acceptInvitation } from "@/lib/db/teams";
import {
  completeInvitedOnboarding,
  enterInvitedTeam,
} from "@/lib/onboarding/invited";

export type VerifyResult = { error: string } | undefined;

export async function verifySignupOtp(
  formData: FormData,
): Promise<VerifyResult> {
  const email = String(formData.get("email") ?? "").trim();
  const token = String(formData.get("token") ?? "").trim();
  const inviteToken = String(formData.get("invite") ?? "").trim();

  if (!email) return { error: "כתובת דוא״ל חסרה" };
  if (token.length === 0) return { error: "יש להזין את הקוד שקיבלת בדוא״ל" };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({
    email,
    token,
    type: "signup",
  });

  if (error) {
    if (error.message.toLowerCase().includes("expired")) {
      return { error: "תוקף הקוד פג. אנא בקש קוד חדש." };
    }
    if (error.message.toLowerCase().includes("invalid")) {
      return { error: "קוד שגוי. בדוק את הקוד שקיבלת בדוא״ל." };
    }
    return { error: error.message };
  }

  if (data.user) {
    await recordActivity({
      status: "success",
      userId: data.user.id,
      actorEmail: data.user.email ?? email,
      actorName:
        (data.user.user_metadata?.full_name as string | undefined) ??
        (data.user.user_metadata?.name as string | undefined) ??
        "",
    });

    // Meta CompleteRegistration (SDK-only, brief guideline #1) fires only after
    // the backend confirms the user. The pixel can't run here (server action +
    // redirect), so hand off to the browser via a short-lived, readable cookie
    // that MetaFunnelFlags consumes on the next page. Value = user id → the
    // event id is stable, so a refresh can't double-count.
    const cookieStore = await cookies();
    cookieStore.set("meta_cr", data.user.id, {
      path: "/",
      maxAge: 300,
      httpOnly: false,
      sameSite: "lax",
    });
  }

  const pendingInvite =
    inviteToken ||
    (data.user?.user_metadata?.invited_team_token as string | undefined)?.trim() ||
    "";
  // Funnel: the code was accepted. Invited team members are left out: they
  // join an existing workspace and skip onboarding, so counting them would
  // make every onboarding page look like a drop-off.
  if (data.user && !pendingInvite) {
    await trackEvent({
      type: "email_verified",
      userId: data.user.id,
      source: "password",
    });
  }

  if (pendingInvite) {
    const accepted = await acceptInvitation(pendingInvite);
    if (!accepted.error && accepted.team && data.user) {
      // Invited users skip the standard onboarding entirely — they are
      // joining a workspace that already exists, so the business-profile,
      // import and plan steps have nothing to ask them, and the paywall at
      // the end would lock them out of a team whose owner already pays.
      // Marking them onboarded here is what stops middleware bouncing
      // /dashboard → /onboarding.
      const meta = data.user.user_metadata ?? {};
      const failure = await completeInvitedOnboarding({
        userId: data.user.id,
        fullName: ((meta.full_name as string | undefined) ?? "").trim(),
        phone: ((meta.invited_phone as string | undefined) ?? "").trim(),
      });
      if (failure) return { error: failure };
      await enterInvitedTeam(accepted.team.id);
      redirect("/dashboard");
    }
  }

  redirect(postAuthDestination(data.user));
}

/**
 * Re-send the signup OTP.
 *
 * Failures used to surface Supabase's raw English message, which on the most
 * common one ("For security purposes, you can only request this after N
 * seconds") reads as a system fault rather than "wait a moment" — so users
 * pressed the button repeatedly, dug themselves further into the rate limit,
 * and concluded resend was broken.
 */
export async function resendSignupOtp(email: string): Promise<VerifyResult> {
  if (!email) return { error: "כתובת דוא״ל חסרה" };

  const supabase = await createClient();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email,
  });

  if (error) {
    // Logged server-side: delivery problems live in the email hook / provider,
    // and without this there is no trace of what actually failed.
    console.error("[auth] resend signup otp failed", {
      code: error.code,
      status: error.status,
      message: error.message,
    });

    const raw = error.message.toLowerCase();
    if (
      error.code === "over_email_send_rate_limit" ||
      raw.includes("rate limit") ||
      raw.includes("security purposes")
    ) {
      // Supabase puts the remaining seconds in the message; surface it when
      // present so the wait is a known quantity rather than a guess.
      const seconds = /(\d+)\s*seconds?/.exec(error.message)?.[1];
      return {
        error: seconds
          ? `נשלחו יותר מדי בקשות. נסו שוב בעוד ${seconds} שניות.`
          : "נשלחו יותר מדי בקשות. המתינו כדקה ונסו שוב.",
      };
    }
    if (raw.includes("already confirmed") || raw.includes("already registered")) {
      return { error: "החשבון כבר אומת. אפשר להתחבר עם הסיסמה שלך." };
    }
    return { error: "שליחת הקוד נכשלה. נסו שוב בעוד רגע." };
  }
  return undefined;
}
