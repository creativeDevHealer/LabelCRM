/**
 * Scheduled reminder delivery endpoint.
 *
 * Triggered by Vercel Cron (see vercel.json). Vercel automatically sends
 * an `Authorization: Bearer <CRON_SECRET>` header when the CRON_SECRET env
 * var is set; we require it so the endpoint can't be triggered by anyone.
 * When CRON_SECRET isn't configured (local dev) the check is skipped.
 *
 * It can also be invoked manually for testing:
 *   curl -H "Authorization: Bearer $CRON_SECRET" <site>/api/cron/reminders
 */

import { NextResponse } from "next/server";
import { runReminders } from "@/lib/reminders/run-reminders";
import { reportError } from "@/lib/observability/report";

// Always run fresh — this is a scheduled side-effecting job.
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
    const result = await runReminders();
    const status = result.ok ? 200 : 500;
    if (!result.ok) {
      await reportError(new Error(result.error ?? "reminders failed"), {
        where: "cron-reminders",
      });
    }
    return NextResponse.json(result, { status });
  } catch (error) {
    await reportError(error, { where: "cron-reminders" });
    return NextResponse.json(
      { ok: false, error: "reminders crashed" },
      { status: 500 },
    );
  }
}

export async function GET(req: Request) {
  return handle(req);
}

// Vercel Cron issues GET, but allow POST for manual/webhook triggers too.
export async function POST(req: Request) {
  return handle(req);
}
