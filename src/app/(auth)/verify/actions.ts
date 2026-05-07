"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type VerifyResult = { error: string } | undefined;

export async function verifySignupOtp(
  formData: FormData,
): Promise<VerifyResult> {
  const email = String(formData.get("email") ?? "").trim();
  const token = String(formData.get("token") ?? "").trim();

  if (!email) return { error: "כתובת דוא׳ל חסרה" };
  if (token.length !== 6) return { error: "יש להזין קוד בן 6 ספרות" };

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({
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

  redirect("/dashboard");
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
