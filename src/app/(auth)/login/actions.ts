"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { postAuthDestination } from "@/lib/auth/redirects";
import { recordActivity } from "@/lib/activity-log";
import { trackLogin } from "@/lib/analytics/login";

export type AuthActionResult = { error: string } | undefined;

export async function signInWithPassword(
  formData: FormData,
): Promise<AuthActionResult> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const next = String(formData.get("next") ?? "");

  if (!email || !password) {
    return { error: "יש למלא דוא״ל וסיסמה" };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error) {
    if (error.message.toLowerCase().includes("invalid")) {
      return { error: "דוא״ל או סיסמה שגויים" };
    }
    if (error.message.toLowerCase().includes("not confirmed")) {
      return { error: "החשבון לא אומת. בדוק את תיבת הדוא״ל שלך." };
    }
    return { error: error.message };
  }

  // Audit trail — record this signin in the SecurityTab activity log.
  // Best-effort: a logging failure must NOT block the redirect that
  // follows. The helper swallows its own errors.
  await recordActivity({
    status: "success",
    userId: data.user.id,
    actorEmail: data.user.email ?? email,
    actorName:
      (data.user.user_metadata?.full_name as string | undefined) ??
      (data.user.user_metadata?.name as string | undefined) ??
      "",
  });

  // §41 user_logged_in — the Super Admin console's own event stream. Awaited
  // rather than fired-and-forgotten because `redirect()` below throws to
  // unwind the request, which can cut a still-pending write short.
  await trackLogin({ userId: data.user.id, method: "password" });

  // Honor explicit next for invite/sign flows even before onboarding completes.
  const destination =
    next && (next.startsWith("/invite/") || next.startsWith("/sign/"))
      ? next
      : next && data.user.user_metadata?.onboarding_completed === true
        ? next
        : postAuthDestination(data.user);

  redirect(destination);
}
