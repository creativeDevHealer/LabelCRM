import { NextResponse } from "next/server";
import { runFacebookLeadBackfill } from "@/lib/facebook/lead-backfill";
import { runFacebookTokenRefresh } from "@/lib/facebook/refresh-tokens";
import { reportError } from "@/lib/observability/report";

export const dynamic = "force-dynamic";
// The lead backfill walks every subscribed page's forms over the Graph API,
// so this job needs more than the default duration budget.
export const maxDuration = 300;

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

/**
 * Single daily cron for Vercel Hobby (max 2 jobs). Runs Facebook token
 * refresh and the Facebook lead backfill, then triggers the billing charge
 * route (renewals + trial conversion).
 */
async function handle(req: Request) {
  if (!authorized(req)) {
    return new Response("unauthorized", { status: 401 });
  }
  try {
    const facebook = await runFacebookTokenRefresh();
    // Safety net for leads the webhook never delivered (receiver outage,
    // Meta delivery failure). Idempotent, so a lead already imported by the
    // webhook is skipped. Runs after the token refresh so it uses fresh
    // page tokens. Non-fatal: billing must still run if this fails.
    let facebookBackfill: Record<string, unknown>;
    try {
      facebookBackfill = await runFacebookLeadBackfill();
    } catch (err) {
      facebookBackfill = { ok: false, error: String(err) };
      await reportError(err, { where: "cron-facebook-lead-backfill" });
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
    }
    return NextResponse.json({ ok: true, facebook, facebookBackfill, billing });
  } catch (error) {
    await reportError(error, { where: "cron-daily-maintenance" });
    return NextResponse.json(
      { ok: false, error: "daily maintenance failed" },
      { status: 500 },
    );
  }
}

export async function GET(req: Request) {
  return handle(req);
}
export async function POST(req: Request) {
  return handle(req);
}
