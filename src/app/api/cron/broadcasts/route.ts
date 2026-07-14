/**
 * Broadcast batch worker endpoint (Dev Corrections §8.6).
 *
 * Triggered by Vercel Cron every minute (see vercel.json) — the finest
 * cadence Vercel offers, which bounds the real delay between batches to
 * `batch_delay_seconds` rounded up to the next tick.
 *
 * Manual invocation for testing:
 *   curl -H "Authorization: Bearer $CRON_SECRET" <site>/api/cron/broadcasts
 */

import { NextResponse } from "next/server";
import { runBroadcastBatches } from "@/lib/broadcast/worker";
import { reportError } from "@/lib/observability/report";

export const dynamic = "force-dynamic";

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true; // dev / unset — allow.
  const header = req.headers.get("authorization");
  return header === `Bearer ${secret}`;
}

async function handle(req: Request) {
  if (!authorized(req)) {
    return new Response("unauthorized", { status: 401 });
  }
  try {
    const result = await runBroadcastBatches();
    if (!result.ok) {
      await reportError(new Error(result.error ?? "broadcast worker failed"), {
        where: "cron-broadcasts",
      });
    }
    return NextResponse.json(result, { status: result.ok ? 200 : 500 });
  } catch (error) {
    await reportError(error, { where: "cron-broadcasts" });
    return NextResponse.json(
      { ok: false, error: "broadcast worker crashed" },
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
