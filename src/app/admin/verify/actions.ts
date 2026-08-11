"use server";

/**
 * §4 — server actions behind the two-factor page.
 *
 * Both actions re-derive the caller from the session cookie rather than trusting
 * anything the form submits: a client-supplied email would let anyone request a
 * code for a whitelisted address, and a client-supplied user id would let them
 * open a session as someone else.
 */

import { createClient } from "@/lib/supabase/server";
import { sendOtpCode, verifyOtpCode } from "@/lib/superadmin/two-factor";
import { logAdminAction } from "@/lib/superadmin/audit";
import { isWhitelistedEmail } from "@/lib/superadmin/access";

type Caller = { userId: string; email: string } | null;

async function currentCaller(): Promise<Caller> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  const email = (data?.claims?.email as string | undefined) ?? "";
  return userId ? { userId, email } : null;
}

export async function sendAdminCodeAction(): Promise<{
  ok: boolean;
  target?: string;
  error?: string;
}> {
  const caller = await currentCaller();
  if (!caller) return { ok: false, error: "יש להתחבר מחדש." };

  const res = await sendOtpCode(caller);
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, target: res.maskedTarget };
}

export async function verifyAdminCodeAction(
  code: string,
): Promise<{ ok: boolean; error?: string }> {
  const caller = await currentCaller();
  if (!caller) return { ok: false, error: "יש להתחבר מחדש." };

  const res = await verifyOtpCode({ ...caller, code });
  if (!res.ok) return { ok: false, error: res.error };

  // §34 — "Super Admin login" is the first entry the audit log must carry.
  await logAdminAction({
    adminUserId: caller.userId,
    adminEmail: caller.email,
    action: "super_admin_login",
    objectType: "super_admin_session",
    objectId: res.sessionId,
    metadata: { method: "email_otp" },
  });

  return { ok: true };
}

/** Whether the signed-in user is even allowed to attempt verification —
 *  lets the page show "you don't have access" instead of a code box that can
 *  never succeed. */
export async function callerIsWhitelistedAction(): Promise<boolean> {
  const caller = await currentCaller();
  if (!caller) return false;
  return isWhitelistedEmail(caller.email);
}
