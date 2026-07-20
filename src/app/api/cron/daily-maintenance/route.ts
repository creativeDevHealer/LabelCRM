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

    // Both providers are charged every run: PayPlus takes all new signups,
    // while Tranzila subscribers keep renewing on their existing saved tokens
    // until they lapse or re-enter a card. Each is isolated so a failure in
    // one never stops the other from billing.
    const runCharge = async (route: string): Promise<Record<string, unknown>> => {
      try {
        const res = await fetch(`${site}/api/cron/${route}`, {
          headers: { authorization: `Bearer ${secret}` },
          cache: "no-store",
        });
        return (await res.json()) as Record<string, unknown>;
      } catch (err) {
        return { ok: false, error: String(err) };
      }
    };

    const [payplus, tranzila] = await Promise.all([
      runCharge("charge-payplus"),
      runCharge("charge-tranzila"),
    ]);

    return NextResponse.json({ ok: true, facebook, billing: { payplus, tranzila } });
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
