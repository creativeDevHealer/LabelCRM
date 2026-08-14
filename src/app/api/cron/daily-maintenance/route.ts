import { NextResponse } from "next/server";
import { runFacebookLeadBackfill } from "@/lib/facebook/lead-backfill";
import { runFacebookTokenRefresh } from "@/lib/facebook/refresh-tokens";
import { runTrialEndedSweep } from "@/lib/billing/trial-ended-sweep";
import { reportError } from "@/lib/observability/report";

export const dynamic = "force-dynamic";
// The lead backfill walks every subscribed page's forms over the Graph API,
// so this job needs more than the default duration budget. Billing runs
// before it and is a single fetch, so it completes well inside this even
// if the Facebook work later runs long or is cut short.
export const maxDuration = 300;

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

/**
 * Single daily cron for Vercel Hobby (max 2 jobs). Triggers the billing
 * charge route (renewals + trial conversion), then runs Facebook token
 * refresh and the Facebook lead backfill.
 *
 * ORDER MATTERS — billing goes first, and every step is individually
 * guarded. Under the 30-day-trial model this cron is the ONLY thing that
 * ever collects money: the checkout takes a ₪1 verify hold, and the real
 * charge happens here at trial end. So a step that throws, or one slow
 * enough to burn the function's duration budget, silently costs a day of
 * revenue. The Facebook work is best-effort maintenance and must never be
 * able to starve or abort the charge run — hence it comes after, and its
 * failures are captured into the response rather than thrown.
 */
async function handle(req: Request) {
  if (!authorized(req)) {
    return new Response("unauthorized", { status: 401 });
  }

  const site =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ??
    "http://localhost:3000";
  const secret = process.env.CRON_SECRET ?? "";

  let billing: Record<string, unknown> = { skipped: true };
  try {
    const chargeRes = await fetch(`${site}/api/cron/charge-tranzila`, {
      headers: { authorization: `Bearer ${secret}` },
      cache: "no-store",
    });
    billing = (await chargeRes.json()) as Record<string, unknown>;
  } catch (err) {
    billing = { ok: false, error: String(err) };
    await reportError(err, { where: "cron-daily-maintenance-billing" });
  }

  let facebook: Record<string, unknown>;
  try {
    facebook = await runFacebookTokenRefresh();
  } catch (err) {
    facebook = { ok: false, error: String(err) };
    await reportError(err, { where: "cron-facebook-token-refresh" });
  }

  // Safety net for leads the webhook never delivered (receiver outage, Meta
  // delivery failure). Idempotent, so a lead already imported by the webhook
  // is skipped. Runs after the token refresh so it uses fresh page tokens.
  let facebookBackfill: Record<string, unknown>;
  try {
    facebookBackfill = await runFacebookLeadBackfill();
  } catch (err) {
    facebookBackfill = { ok: false, error: String(err) };
    await reportError(err, { where: "cron-facebook-lead-backfill" });
  }

  // §41 trial_ended. Deliberately last: it must run AFTER the charge above,
  // which clears `trial_active` on the trials it converts, so what this sees
  // is only the trials that ended without paying. Two indexed reads plus one
  // insert per newly-lapsed trial — it cannot meaningfully eat the budget the
  // charge run depends on.
  let trials: Record<string, unknown>;
  try {
    trials = await runTrialEndedSweep();
  } catch (err) {
    trials = { ok: false, error: String(err) };
    await reportError(err, { where: "cron-trial-ended-sweep" });
  }

  return NextResponse.json({
    ok: true,
    billing,
    facebook,
    facebookBackfill,
    trials,
  });
}

export async function GET(req: Request) {
  return handle(req);
}
export async function POST(req: Request) {
  return handle(req);
}
