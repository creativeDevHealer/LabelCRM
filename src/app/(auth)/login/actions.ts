"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { postAuthDestination } from "@/lib/auth/redirects";

export type AuthActionResult = { error: string } | undefined;

export async function signInWithPassword(
  formData: FormData,
): Promise<AuthActionResult> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const next = String(formData.get("next") ?? "");

  if (!email || !password) {
    return { error: "יש למלא דוא׳ל וסיסמא" };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error) {
    if (error.message.toLowerCase().includes("invalid")) {
      return { error: "דוא׳ל או סיסמא שגויים" };
    }
    if (error.message.toLowerCase().includes("not confirmed")) {
      return { error: "החשבון לא אומת. בדוק את תיבת הדוא׳ל שלך." };
    }
    return { error: error.message };
  }

  // Honor an explicit `next` only when the user has finished onboarding.
  const destination =
    next && data.user.user_metadata?.onboarding_completed === true
      ? next
      : postAuthDestination(data.user);

  redirect(destination);
}
