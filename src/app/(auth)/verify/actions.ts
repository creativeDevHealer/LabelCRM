"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { postAuthDestination } from "@/lib/auth/redirects";
import { recordActivity } from "@/lib/activity-log";
import { acceptInvitation } from "@/lib/db/teams";

export type VerifyResult = { error: string } | undefined;

export async function verifySignupOtp(
  formData: FormData,
): Promise<VerifyResult> {
  const email = String(formData.get("email") ?? "").trim();
  const token = String(formData.get("token") ?? "").trim();
  const inviteToken = String(formData.get("invite") ?? "").trim();

  if (!email) return { error: "כתובת דוא׳ל חסרה" };
  if (token.length === 0) return { error: "יש להזין את הקוד שקיבלת בדוא׳ל" };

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
      return { error: "קוד שגוי. בדוק את הקוד שקיבלת בדוא׳ל." };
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
  if (pendingInvite) {
    const accepted = await acceptInvitation(pendingInvite);
    if (!accepted.error) {
      redirect("/dashboard");
    }
  }

  redirect(postAuthDestination(data.user));
}

export async function resendSignupOtp(email: string): Promise<VerifyResult> {
  if (!email) return { error: "כתובת דוא׳ל חסרה" };

  const supabase = await createClient();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email,
  });

  if (error) return { error: error.message };
  return undefined;
}
