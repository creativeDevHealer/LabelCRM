import { NextResponse } from "next/server";
import { runFacebookTokenRefresh } from "@/lib/facebook/refresh-tokens";
import { reportError } from "@/lib/observability/report";

export const dynamic = "force-dynamic";

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

/**
 * Single daily cron for Vercel Hobby (max 2 jobs). Runs Facebook token
 * refresh, then triggers the billing charge route (renewals + trial conversion).
 */
async function handle(req: Request) {
  if (!authorized(req)) {
    return new Response("unauthorized", { status: 401 });
  }
  try {
    const facebook = await runFacebookTokenRefresh();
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
    return NextResponse.json({ ok: true, facebook, billing });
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
