import { NextResponse } from "next/server";
import { reportError } from "@/lib/observability/report";
import { isIsoDate } from "@/lib/dates/israel-day";
import {
  buildDailyFunnelReport,
  previousIsraelDay,
  sendDailyFunnelReport,
} from "@/lib/reports/daily-funnel";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Fails CLOSED: unlike the older cron routes, a missing CRON_SECRET does not
 *  open this one — it sends the client's funnel to a third party. */
function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  return !!secret && req.headers.get("authorization") === `Bearer ${secret}`;
}

/**
 * Daily funnel report → Make (scheduled in vercel.json at 22:10 UTC, i.e.
 * 00:10 Israel in winter / 01:10 in summer — always just after the Israel day
 * ends). Reports the previous Israel calendar day.
 *
 *   curl -H "Authorization: Bearer $CRON_SECRET" <site>/api/cron/daily-funnel-report
 *   …?date=2026-10-22   re-send a specific Israel day
 *   …?dry=1             return the JSON without sending (for mapping in Make)
 *
 * Webhook URL: MAKE_FUNNEL_REPORT_WEBHOOK_URL.
 */
async function handle(req: Request) {
  if (!authorized(req)) {
    return new Response("unauthorized", { status: 401 });
  }
  const params = new URL(req.url).searchParams;
  const requested = params.get("date");
  if (requested && !isIsoDate(requested)) {
    return NextResponse.json({ ok: false, error: "date must be YYYY-MM-DD" }, { status: 400 });
  }
  const date = requested ?? previousIsraelDay();

  try {
    const report = await buildDailyFunnelReport(date);
    if (params.get("dry") === "1") {
      return NextResponse.json({ ok: true, sent: false, report });
    }

    const url = process.env.MAKE_FUNNEL_REPORT_WEBHOOK_URL?.trim();
    if (!url) {
      return NextResponse.json(
        { ok: false, error: "MAKE_FUNNEL_REPORT_WEBHOOK_URL not configured", report_date: date },
        { status: 500 },
      );
    }
    const error = await sendDailyFunnelReport(url, report);
    if (error) {
      await reportError(new Error(error), { where: "cron-daily-funnel-report", tags: { date } });
      return NextResponse.json({ ok: false, error, report_date: date }, { status: 502 });
    }
    return NextResponse.json({ ok: true, sent: true, report_date: date, stages: report.stages.length });
  } catch (err) {
    await reportError(err, { where: "cron-daily-funnel-report", tags: { date } });
    return NextResponse.json({ ok: false, error: String(err), report_date: date }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return handle(req);
}
export async function POST(req: Request) {
  return handle(req);
}
