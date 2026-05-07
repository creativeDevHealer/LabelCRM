"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type SignupResult = { error: string } | undefined;

export async function signUpWithPassword(
  formData: FormData,
): Promise<SignupResult> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  if (!email || !password) {
    return { error: "יש למלא דוא׳ל וסיסמא" };
  }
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
      // Token-based confirmation; user enters the 6-digit code on /verify.
      emailRedirectTo: undefined,
    },
  });

  if (error) {
    if (error.message.toLowerCase().includes("registered")) {
      return { error: "כתובת הדוא׳ל כבר רשומה" };
    }
    return { error: error.message };
  }

  redirect(`/verify?email=${encodeURIComponent(email)}`);
}
