/**
 * Scheduled Facebook token refresh endpoint.
 *
 * Triggered by Vercel Cron (see vercel.json). Renews long-lived FB user
 * tokens across all connected accounts before they lapse, so the lead
 * integration doesn't silently stop after ~60 days for users who don't
 * open the integrations page.
 *
 * Auth: same `Authorization: Bearer <CRON_SECRET>` scheme as the other
 * crons; skipped when CRON_SECRET is unset (local dev). Manual trigger:
 *   curl -H "Authorization: Bearer $CRON_SECRET" <site>/api/cron/refresh-facebook-tokens
 */

import { NextResponse } from "next/server";
import { runFacebookTokenRefresh } from "@/lib/facebook/refresh-tokens";
import { reportError } from "@/lib/observability/report";

export const dynamic = "force-dynamic";

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true; // dev / unset — allow.
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

async function handle(req: Request) {
  if (!authorized(req)) {
    return new Response("unauthorized", { status: 401 });
  }
  try {
    const result = await runFacebookTokenRefresh();
    if (!result.ok) {
      await reportError(new Error(result.error ?? "fb token refresh failed"), {
        where: "cron-refresh-facebook-tokens",
      });
    }
    return NextResponse.json(result, { status: result.ok ? 200 : 500 });
  } catch (error) {
    await reportError(error, { where: "cron-refresh-facebook-tokens" });
    return NextResponse.json(
      { ok: false, error: "fb token refresh crashed" },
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
