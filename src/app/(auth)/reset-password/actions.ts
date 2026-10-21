"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type ResetPasswordResult = { error: string } | undefined;

export async function updatePassword(
  formData: FormData,
): Promise<ResetPasswordResult> {
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  if (password.length < 8) {
    return { error: "הסיסמה חייבת להכיל לפחות 8 תווים" };
  }
  if (password !== confirm) {
    return { error: "נראה שהסיסמה שאימתת שונה והסיסמה שלך" };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "הקישור לא בתוקף. אנא בקש קישור חדש." };
  }

  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: error.message };

  // Sign out the recovery session so the user has to log in with the new
  // password instead of being silently dropped onto the dashboard.
  await supabase.auth.signOut();

  redirect("/login?reset=success");
}
