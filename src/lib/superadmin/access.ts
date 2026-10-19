/**
 * §3 — Super Admin access control.
 *
 * "Access must be controlled server-side and not only through frontend
 * visibility. A regular Label user must never be able to access the Super
 * Admin routes."
 *
 * Two independent gates, both enforced here:
 *
 *   1. WHITELIST — the signed-in email must be in `public.super_admins`
 *      (seeded from §3) or in the `SUPER_ADMIN_EMAILS` env escape hatch.
 *   2. 2FA SESSION — §4 requires a verified one-time code before access is
 *      granted. Passing the whitelist alone gets you to /admin/verify and
 *      nowhere else.
 *
 * Server-only. Every /admin page and server action starts by calling
 * `requireSuperAdmin()`.
 */

import { cache } from "react";
import { cookies, headers } from "next/headers";
import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { tryCreateAdminClient } from "@/lib/supabase/admin";

/** Cookie holding the opaque 2FA session token (§4). */
export const ADMIN_SESSION_COOKIE = "lbl_admin_session";

/**
 * How long a verified admin session lasts before the code is required again.
 * §4 asks for "every new authenticated admin session, or according to a
 * reasonable secure session policy" — 12 hours covers one working day without
 * leaving a console open across nights and weekends.
 */
export const ADMIN_SESSION_HOURS = 12;

export type SuperAdminContext = {
  userId: string;
  email: string;
  /** The verified session row id, for stamping onto login history (§5). */
  sessionId: string;
  ipAddress: string;
  userAgent: string;
};

export type AccessCheck =
  | { ok: true; ctx: SuperAdminContext }
  /** Signed in, whitelisted, but no verified 2FA session yet. */
  | { ok: false; reason: "needs_verification"; userId: string; email: string }
  /** Not signed in at all. */
  | { ok: false; reason: "unauthenticated" }
  /** Signed in but not an approved admin. */
  | { ok: false; reason: "forbidden"; userId: string; email: string };

/** SHA-256 hex. Used for both OTP codes and session tokens. */
export function hashToken(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * The env escape hatch. Lets ops grant access without a database write —
 * useful when onboarding a new team member or recovering from a bad seed.
 * Comma-separated, compared case-insensitively.
 */
function envWhitelist(): string[] {
  return (process.env.SUPER_ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Gate 1 — is this email approved? Checks the database first so the list is
 * manageable without a redeploy, then falls back to the env var.
 *
 * Returns false (rather than throwing) when the service-role key is missing:
 * a misconfigured deploy must fail CLOSED on an admin console.
 */
export async function isWhitelistedEmail(email: string): Promise<boolean> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  if (envWhitelist().includes(normalized)) return true;

  const admin = tryCreateAdminClient();
  if (!admin) return false;

  // Compared lowercased on both sides: rows are entered by hand, and one was
  // stored as "Yuvlev1996@…", which an exact match on the lowercased login
  // email could never find. The table is a handful of rows.
  const { data } = await admin
    .from("super_admins")
    .select("email")
    .is("revoked_at", null)
    .returns<{ email: string }[]>();
  return (data ?? []).some((r) => r.email.trim().toLowerCase() === normalized);
}

/** Request context for login history (§5) and the audit log (§6). */
export async function requestContext(): Promise<{
  ipAddress: string;
  userAgent: string;
}> {
  try {
    const h = await headers();
    const fwd = h.get("x-forwarded-for");
    const ip = fwd
      ? (fwd.split(",")[0]?.trim() ?? "")
      : (h.get("x-real-ip") ?? h.get("cf-connecting-ip") ?? "");
    return { ipAddress: ip, userAgent: h.get("user-agent") ?? "" };
  } catch {
    return { ipAddress: "", userAgent: "" };
  }
}

/**
 * Run both gates and report exactly where the caller stands.
 *
 * Cached per request: the admin layout, the page, and any server action in the
 * same render all ask the same question, and each answer costs a JWT read plus
 * two round trips.
 */
export const checkSuperAdminAccess = cache(async (): Promise<AccessCheck> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  const email = (data?.claims?.email as string | undefined) ?? "";
  if (!userId) return { ok: false, reason: "unauthenticated" };

  if (!(await isWhitelistedEmail(email))) {
    return { ok: false, reason: "forbidden", userId, email };
  }

  const admin = tryCreateAdminClient();
  if (!admin) return { ok: false, reason: "forbidden", userId, email };

  const jar = await cookies();
  const token = jar.get(ADMIN_SESSION_COOKIE)?.value ?? "";
  if (!token) return { ok: false, reason: "needs_verification", userId, email };

  const { data: session } = await admin
    .from("super_admin_sessions")
    .select("id, user_id, expires_at, revoked_at")
    .eq("token_hash", hashToken(token))
    .maybeSingle<{
      id: string;
      user_id: string;
      expires_at: string;
      revoked_at: string | null;
    }>();

  // The session must belong to the CURRENT user — otherwise a leaked cookie
  // would authenticate whoever pasted it, regardless of who is signed in.
  const valid =
    session &&
    session.user_id === userId &&
    !session.revoked_at &&
    Date.parse(session.expires_at) > Date.now();
  if (!valid) return { ok: false, reason: "needs_verification", userId, email };

  const { ipAddress, userAgent } = await requestContext();
  return {
    ok: true,
    ctx: { userId, email, sessionId: session.id, ipAddress, userAgent },
  };
});

/**
 * May this user SEE the console's entry point (the sidebar link)?
 *
 * Gate 1 only — being whitelisted is what makes the console *yours*; the 2FA
 * code in gate 2 is what makes the current *session* trusted. Hiding the link
 * until a code has been entered would mean an admin could never find the page
 * that asks for the code.
 *
 * Not a security boundary: every /admin page and action still calls
 * `requireSuperAdmin()`. Forging this only reveals a link that redirects.
 *
 * Rides `checkSuperAdminAccess`'s per-request cache, and for the overwhelming
 * majority of users — everyone not on the whitelist — it costs exactly one
 * indexed lookup, because that check short-circuits before the session read.
 */
export async function canSeeSuperAdminLink(): Promise<boolean> {
  const check = await checkSuperAdminAccess();
  return check.ok || check.reason === "needs_verification";
}

/**
 * Page/action entry point: return the admin context or redirect.
 *
 * A non-whitelisted user is sent to /dashboard rather than shown a 403 — the
 * console shouldn't confirm its own existence to someone poking at URLs.
 */
export async function requireSuperAdmin(): Promise<SuperAdminContext> {
  const check = await checkSuperAdminAccess();
  if (check.ok) return check.ctx;
  if (check.reason === "unauthenticated") redirect("/login?next=/admin");
  if (check.reason === "needs_verification") redirect("/admin/verify");
  redirect("/dashboard");
}

/** Service-role client for the console's queries. Throws when unconfigured —
 *  every caller here has already passed `requireSuperAdmin`, so a silent null
 *  would render an empty console rather than an actionable error. */
export function adminDb() {
  const admin = tryCreateAdminClient();
  if (!admin) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY is not configured — the Super Admin console cannot query.",
    );
  }
  return admin;
}

export type AdminDb = ReturnType<typeof adminDb>;
