/* ===========================================================================
 * Activity log writer + request-context helpers.
 *
 * Used by the auth flows (signin / signout) to leave breadcrumbs the
 * SecurityTab grid renders. Single-tenant Phase 1: every row is scoped
 * to its own workspace_user_id (= auth.uid() of the user the activity
 * is about). RLS's `own_insert_activity_log` policy enforces that.
 *
 * Failure-case logging (bad password / locked account / etc.) is out of
 * scope for now — those happen with no auth.uid(), so they need either
 * a service-role helper or a schema change (nullable workspace_user_id
 * + email-based scoping). When we tackle that, this module will get a
 * second helper that takes the email instead of the user id.
 * ========================================================================= */

import { createClient } from "@/lib/supabase/server";

/** Minimal duck-typed shape we need from `headers()`. Keeps us off
 *  the deep-import path that broke type-checking. */
type ReqHeaders = { get: (name: string) => string | null };

export type ActivityStatus = "success" | "failure" | "unknown";

/** Best-effort write — never throws. If the insert fails (RLS,
 *  connection, etc.) we swallow it: the user just signed in or out
 *  and we don't want a logging hiccup to break that flow. */
export async function recordActivity(opts: {
  status: ActivityStatus;
  /** Optional explicit user id. When omitted we fall back to
   *  `auth.getClaims()` — the typical case for "log my own signin". */
  userId?: string;
  /** Optional explicit context override — when omitted we read from
   *  the request headers via `next/headers`. */
  ipAddress?: string;
  device?: string;
  browser?: string;
  actorEmail?: string;
  actorName?: string;
}): Promise<void> {
  try {
    const supabase = await createClient();
    let userId = opts.userId;
    let email = opts.actorEmail;
    let name = opts.actorName;
    if (!userId) {
      const { data: claims } = await supabase.auth.getClaims();
      userId = claims?.claims?.sub;
      if (!email) email = (claims?.claims?.email as string | undefined) ?? "";
      if (!name) {
        const meta = (claims?.claims?.user_metadata as
          | { full_name?: string; name?: string }
          | undefined) ?? {};
        name = meta.full_name ?? meta.name ?? "";
      }
    }
    if (!userId) return; // Nothing to log against — skip silently.

    // Pull request context from headers when the caller didn't pass
    // explicit values. The `next/headers` import is dynamic so the
    // module can also be imported from non-request contexts (where it
    // would throw) — those callers should pass the fields explicitly.
    let ipAddress = opts.ipAddress;
    let device = opts.device;
    let browser = opts.browser;
    if (ipAddress === undefined || device === undefined || browser === undefined) {
      try {
        const { headers } = await import("next/headers");
        const h = (await headers()) as ReqHeaders;
        if (ipAddress === undefined) ipAddress = extractIp(h);
        const ua = h.get("user-agent") ?? "";
        if (device === undefined) device = parseDevice(ua);
        if (browser === undefined) browser = parseBrowser(ua);
      } catch {
        // Not in a request context — skip the header lookup.
      }
    }

    await supabase.from("activity_log").insert({
      workspace_user_id: userId,
      actor_email: email ?? "",
      actor_name: name ?? "",
      ip_address: ipAddress ?? "",
      device: device ?? "",
      browser: browser ?? "",
      status: opts.status,
    });
  } catch {
    // Best-effort.
  }
}

/** Pull the client IP from standard proxy headers. Order matters —
 *  `x-forwarded-for` is the canonical one (Vercel, Cloudflare, most
 *  proxies use it); `x-real-ip` is a fallback for nginx-style setups. */
export function extractIp(h: ReqHeaders): string {
  const fwd = h.get("x-forwarded-for");
  if (fwd) {
    // The header is a comma-separated list — leftmost is the
    // original client, anything after is the chain of proxies.
    return fwd.split(",")[0]?.trim() ?? "";
  }
  return h.get("x-real-ip") ?? h.get("cf-connecting-ip") ?? "";
}

/** Hand-rolled user-agent classifier. We don't pull `ua-parser-js`
 *  because the project keeps a deliberately small dep footprint and
 *  the activity-log grid only needs a coarse "Chrome on Windows" /
 *  "Safari on iPhone" label, not pixel-perfect device fingerprinting.
 *
 *  Returns one of: "Chrome" / "Safari" / "Firefox" / "Edge" / "Opera"
 *  / "Other". Edge is checked BEFORE Chrome because Edge's UA contains
 *  "Chrome" too. Same with Opera. */
export function parseBrowser(ua: string): string {
  if (!ua) return "";
  const s = ua;
  if (/Edg\//.test(s)) return "Edge";
  if (/OPR\/|Opera\//.test(s)) return "Opera";
  if (/Firefox\//.test(s)) return "Firefox";
  if (/Chrome\//.test(s)) return "Chrome";
  if (/Safari\//.test(s) && /Version\//.test(s)) return "Safari";
  return "Other";
}

/** Same minimal classifier for the device/OS column. Returns one of:
 *  "Windows" / "macOS" / "iOS" / "Android" / "Linux" / "Other". */
export function parseDevice(ua: string): string {
  if (!ua) return "";
  const s = ua;
  if (/iPhone|iPad|iPod/.test(s)) return "iOS";
  if (/Android/.test(s)) return "Android";
  if (/Windows NT/.test(s)) return "Windows";
  if (/Macintosh|Mac OS X/.test(s)) return "macOS";
  if (/Linux/.test(s)) return "Linux";
  return "Other";
}
