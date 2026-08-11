/**
 * §4 — Two-factor authentication for the Super Admin console.
 * §5 — Admin login history.
 *
 * Flow (spec §4):
 *   1. Admin logs in (normal Label auth).
 *   2. System verifies the email is on the §3 whitelist.
 *   3. A verification code is sent.
 *   4. Admin enters the code.
 *   5. Access is granted.
 *
 * Delivery: the spec prefers SMS OTP to the listed phone numbers, "if there is
 * currently no connected SMS / phone verification infrastructure, use email OTP
 * instead". This codebase has no SMS provider (Resend is the only messaging
 * integration), so email OTP ships and `sendOtpCode` is structured so adding an
 * SMS branch later is a single `if` — the `method` column already carries the
 * distinction into the login history.
 *
 * Server-only.
 */

import { cookies } from "next/headers";
import { randomInt, randomBytes, timingSafeEqual } from "node:crypto";
import { sendSystemEmail } from "@/lib/email/send";
import { parseBrowser, parseDevice } from "@/lib/activity-log";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_HOURS,
  adminDb,
  hashToken,
  isWhitelistedEmail,
  requestContext,
  type AdminDb,
} from "@/lib/superadmin/access";
import type { LoginAttempt } from "@/lib/superadmin/types";

/** Codes live long enough to survive a slow mail hop, not long enough to sit
 *  in an inbox as a standing key. */
const CODE_TTL_MINUTES = 10;

/** Wrong guesses allowed per code before it is burned. A 6-digit code has a
 *  1-in-200,000 chance of being guessed within five tries. */
const MAX_CODE_ATTEMPTS = 5;

/** Throttle: at most one code per this many seconds per email. Prevents the
 *  "send code" button from being used to mailbomb an admin. */
const RESEND_COOLDOWN_SECONDS = 45;

export type SendCodeResult =
  | { ok: true; method: "email"; maskedTarget: string }
  | { ok: false; error: string };

export type VerifyResult =
  | { ok: true; sessionId: string }
  | { ok: false; error: string };

/** `a****@example.com` — enough to confirm the right inbox, not enough to
 *  disclose the address to someone who guessed their way to the page. */
function maskEmail(email: string): string {
  const [user = "", domain = ""] = email.split("@");
  const head = user.slice(0, 1);
  return `${head}${"*".repeat(Math.max(3, user.length - 1))}@${domain}`;
}

function sixDigitCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/**
 * §5 — record every attempt, successful or not. Best-effort: a logging failure
 * must never block or leak into the login flow.
 */
export async function recordLoginAttempt(
  db: AdminDb,
  entry: {
    userId?: string | null;
    email: string;
    success: boolean;
    stage: "whitelist" | "code_sent" | "verify" | "signout";
    reason?: string;
    method?: string;
    sessionId?: string | null;
  },
): Promise<void> {
  try {
    const { ipAddress, userAgent } = await requestContext();
    await db.from("super_admin_login_attempts").insert({
      user_id: entry.userId ?? null,
      email: entry.email.toLowerCase(),
      success: entry.success,
      stage: entry.stage,
      reason: entry.reason ?? "",
      method: entry.method ?? "email",
      ip_address: ipAddress,
      user_agent: userAgent,
      device: parseDevice(userAgent),
      browser: parseBrowser(userAgent),
      session_id: entry.sessionId ?? null,
    });
  } catch {
    // Best-effort.
  }
}

/**
 * Step 3 — issue and deliver a code.
 *
 * Rejects non-whitelisted emails, but does so AFTER writing a failed attempt so
 * §5's history captures probes against the console.
 */
export async function sendOtpCode(opts: {
  userId: string;
  email: string;
}): Promise<SendCodeResult> {
  const email = opts.email.trim().toLowerCase();
  const db = adminDb();

  if (!(await isWhitelistedEmail(email))) {
    await recordLoginAttempt(db, {
      userId: opts.userId,
      email,
      success: false,
      stage: "whitelist",
      reason: "email not on the super admin whitelist",
    });
    return { ok: false, error: "החשבון אינו מורשה לגשת לאזור הניהול." };
  }

  // Cooldown — look at the most recent code for this email.
  const { data: last } = await db
    .from("super_admin_otp_codes")
    .select("created_at")
    .eq("email", email)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ created_at: string }>();
  if (last) {
    const elapsed = (Date.now() - Date.parse(last.created_at)) / 1000;
    if (elapsed < RESEND_COOLDOWN_SECONDS) {
      const wait = Math.ceil(RESEND_COOLDOWN_SECONDS - elapsed);
      return {
        ok: false,
        error: `נשלח קוד לאחרונה. אפשר לבקש קוד חדש בעוד ${wait} שניות.`,
      };
    }
  }

  const code = sixDigitCode();
  const { ipAddress } = await requestContext();

  // Invalidate any outstanding codes — only the newest one should work, so an
  // admin who requests a second code can't be tricked into entering the first.
  await db
    .from("super_admin_otp_codes")
    .update({ consumed_at: new Date().toISOString() })
    .eq("email", email)
    .is("consumed_at", null);

  const { error: insertError } = await db.from("super_admin_otp_codes").insert({
    email,
    code_hash: hashToken(code),
    method: "email",
    expires_at: new Date(Date.now() + CODE_TTL_MINUTES * 60_000).toISOString(),
    ip_address: ipAddress,
  });
  if (insertError) {
    return { ok: false, error: "לא הצלחנו ליצור קוד אימות. נסו שוב." };
  }

  const send = await sendSystemEmail({
    to: email,
    subject: `קוד אימות לאזור הניהול של Label: ${code}`,
    text: `קוד האימות שלך לכניסה לאזור הניהול של Label הוא ${code}. הקוד תקף ל-${CODE_TTL_MINUTES} דקות.`,
    html: otpEmailHtml(code),
  });
  if (!send.sent) {
    return {
      ok: false,
      error:
        "שירות הדוא\"ל אינו מוגדר, ולכן לא ניתן לשלוח קוד אימות. יש להגדיר RESEND_API_KEY.",
    };
  }

  await recordLoginAttempt(db, {
    userId: opts.userId,
    email,
    success: true,
    stage: "code_sent",
  });

  return { ok: true, method: "email", maskedTarget: maskEmail(email) };
}

/**
 * Steps 4–5 — verify the code and open a session.
 *
 * On success writes a `super_admin_sessions` row and sets the httpOnly cookie
 * `checkSuperAdminAccess()` reads. The raw token never touches the database.
 */
export async function verifyOtpCode(opts: {
  userId: string;
  email: string;
  code: string;
}): Promise<VerifyResult> {
  const email = opts.email.trim().toLowerCase();
  const code = opts.code.replace(/\D/g, "");
  const db = adminDb();

  if (!(await isWhitelistedEmail(email))) {
    await recordLoginAttempt(db, {
      userId: opts.userId,
      email,
      success: false,
      stage: "whitelist",
      reason: "email not on the super admin whitelist",
    });
    return { ok: false, error: "החשבון אינו מורשה לגשת לאזור הניהול." };
  }

  const { data: row } = await db
    .from("super_admin_otp_codes")
    .select("id, code_hash, attempts, expires_at, consumed_at, method")
    .eq("email", email)
    .is("consumed_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{
      id: string;
      code_hash: string;
      attempts: number;
      expires_at: string;
      consumed_at: string | null;
      method: string;
    }>();

  const fail = async (reason: string, message: string): Promise<VerifyResult> => {
    await recordLoginAttempt(db, {
      userId: opts.userId,
      email,
      success: false,
      stage: "verify",
      reason,
    });
    return { ok: false, error: message };
  };

  if (!row) return fail("no active code", "לא נמצא קוד פעיל. בקשו קוד חדש.");
  if (Date.parse(row.expires_at) < Date.now()) {
    return fail("code expired", "פג תוקף הקוד. בקשו קוד חדש.");
  }
  if (row.attempts >= MAX_CODE_ATTEMPTS) {
    await db
      .from("super_admin_otp_codes")
      .update({ consumed_at: new Date().toISOString() })
      .eq("id", row.id);
    return fail("too many attempts", "יותר מדי ניסיונות. בקשו קוד חדש.");
  }

  // Constant-time compare of the hashes. Both sides are fixed-length hex, so
  // the buffers always match in length and `timingSafeEqual` can't throw.
  const provided = Buffer.from(hashToken(code), "utf8");
  const expected = Buffer.from(row.code_hash, "utf8");
  const matches =
    provided.length === expected.length && timingSafeEqual(provided, expected);

  if (!matches) {
    await db
      .from("super_admin_otp_codes")
      .update({ attempts: row.attempts + 1 })
      .eq("id", row.id);
    return fail("wrong code", "הקוד שגוי. נסו שוב.");
  }

  await db
    .from("super_admin_otp_codes")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", row.id);

  const token = randomBytes(32).toString("hex");
  const { ipAddress, userAgent } = await requestContext();
  const { data: session, error } = await db
    .from("super_admin_sessions")
    .insert({
      user_id: opts.userId,
      email,
      token_hash: hashToken(token),
      method: row.method,
      ip_address: ipAddress,
      user_agent: userAgent,
      expires_at: new Date(
        Date.now() + ADMIN_SESSION_HOURS * 3_600_000,
      ).toISOString(),
    })
    .select("id")
    .single<{ id: string }>();

  if (error || !session) {
    return fail("session insert failed", "לא הצלחנו לפתוח סשן ניהול. נסו שוב.");
  }

  const jar = await cookies();
  jar.set(ADMIN_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ADMIN_SESSION_HOURS * 3600,
  });

  await recordLoginAttempt(db, {
    userId: opts.userId,
    email,
    success: true,
    stage: "verify",
    method: row.method,
    sessionId: session.id,
  });

  return { ok: true, sessionId: session.id };
}

/** Close the admin session — revokes the row so the cookie is inert even if
 *  it was copied elsewhere before being cleared. */
export async function endAdminSession(opts: {
  userId: string;
  email: string;
}): Promise<void> {
  const jar = await cookies();
  const token = jar.get(ADMIN_SESSION_COOKIE)?.value;
  const db = adminDb();
  if (token) {
    await db
      .from("super_admin_sessions")
      .update({ revoked_at: new Date().toISOString() })
      .eq("token_hash", hashToken(token));
  }
  jar.delete(ADMIN_SESSION_COOKIE);
  await recordLoginAttempt(db, {
    userId: opts.userId,
    email: opts.email,
    success: true,
    stage: "signout",
  });
}

/** §5 — the login history table. */
export async function listLoginAttempts(limit = 200): Promise<LoginAttempt[]> {
  const db = adminDb();
  const { data } = await db
    .from("super_admin_login_attempts")
    .select(
      "id, created_at, email, success, stage, reason, method, ip_address, device, browser, session_id",
    )
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []).map((r) => ({
    id: r.id as string,
    createdAt: r.created_at as string,
    email: r.email as string,
    success: r.success as boolean,
    stage: r.stage as string,
    reason: r.reason as string,
    method: r.method as string,
    ipAddress: r.ip_address as string,
    device: r.device as string,
    browser: r.browser as string,
    sessionId: (r.session_id as string | null) ?? null,
  }));
}

function otpEmailHtml(code: string): string {
  return `<!doctype html>
<html dir="rtl" lang="he">
<head><meta charset="utf-8" /></head>
<body style="margin:0;background:#F4F5F8;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#0F1115;">
  <div style="max-width:560px;margin:32px auto;background:#fff;border-radius:16px;padding:32px;text-align:right;">
    <p style="margin:0 0 20px;font-size:13px;font-weight:700;color:#7C5CFF;">Label — אזור ניהול</p>
    <h1 style="margin:0 0 12px;font-size:20px;">קוד אימות לכניסה</h1>
    <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#4B5563;">
      הזינו את הקוד הבא כדי להשלים את הכניסה לאזור הניהול. הקוד תקף ל-${CODE_TTL_MINUTES} דקות.
    </p>
    <p style="margin:0;font-size:34px;font-weight:700;letter-spacing:10px;direction:ltr;text-align:center;">${code}</p>
    <p style="margin:28px 0 0;font-size:12px;color:#9CA3AF;line-height:1.5;">
      אם לא ניסית להיכנס לאזור הניהול, יש ליידע את צוות Label מיד.
    </p>
  </div>
</body>
</html>`;
}
