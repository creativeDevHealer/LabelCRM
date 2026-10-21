"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { trackEvent } from "@/lib/analytics/events";

export type SignupResult = { error: string } | undefined;

export async function signUpWithPassword(
  formData: FormData,
): Promise<SignupResult> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  if (!email || !password) {
    return { error: "יש למלא דוא״ל וסיסמה" };
  }
  if (password.length < 8) {
    return { error: "הסיסמה חייבת להכיל לפחות 8 תווים" };
  }
  if (password !== confirm) {
    return { error: "נראה שהסיסמה שאימתת שונה והסיסמה שלך" };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      // Token-based confirmation; user enters the 6-digit code on /verify.
      emailRedirectTo: undefined,
    },
  });

  if (error) {
    if (error.message.toLowerCase().includes("registered")) {
      return { error: "כתובת הדוא״ל כבר רשומה" };
    }
    return { error: error.message };
  }

  // With email confirmation enabled, Supabase does NOT error on an
  // already-registered address (anti-enumeration) — it returns a fake
  // user whose `identities` array is empty. Without this check the
  // existing user lands on /verify waiting for a code that never comes.
  if (data.user && (data.user.identities?.length ?? 0) === 0) {
    return { error: "כתובת הדוא״ל כבר רשומה. נסה להתחבר או לשחזר סיסמה." };
  }

  // §41 user_signed_up — the funnel's "נרשמו" stage (§13). No team_id yet: the
  // personal team is created by the auth trigger, so the acquisition queries
  // resolve it through the user instead.
  await trackEvent({
    type: "user_signed_up",
    userId: data.user?.id ?? null,
    source: "password",
  });

  redirect(`/verify?email=${encodeURIComponent(email)}`);
}
