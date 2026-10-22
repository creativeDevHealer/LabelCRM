/**
 * Daily funnel report → the client's Make webhook (client request,
 * 2026-10-23).
 *
 * Once a day, after midnight Israel time, the previous Israel calendar day's
 * funnel is posted as raw JSON: every stage from the homepage through
 * onboarding, Sign Up, the paywall, trial and first payment, with how many
 * people reached it and how many of them reached the next stage. No
 * percentages, no formatting — the client builds the WhatsApp report in Make.
 *
 * The numbers are the Admin Panel's journey table (loadJourneyBetween /
 * super_admin_journey_counts): distinct people per stage, test workspaces
 * excluded, anonymous visitors tied to their account after Sign Up.
 *
 * Server-only.
 */

import { loadJourneyBetween } from "@/lib/superadmin/queries";
import {
  ISRAEL_TIME_ZONE,
  israelDate,
  israelDayBounds,
  previousDate,
} from "@/lib/dates/israel-day";

export type DailyFunnelStage = {
  /** 1-based position in the funnel. */
  order: number;
  /** Stable id of the stage (e.g. "landing", "profile", "trial"). */
  key: string;
  /** The analytics event counted. */
  event: string;
  /** For onboarding pages, which page ("profile", "activity"…); else null. */
  step: string | null;
  /** The Admin Panel's stage name, e.g. "שלב Onboarding 1", "Sign Up". */
  stage: string;
  /** The page or action, e.g. "צור את הפרופיל שלך". */
  page: string;
  users_reached: number;
  /** Of those, how many reached the next stage. Null on the last stage. */
  users_continued: number | null;
};

export type DailyFunnelReport = {
  report: "daily_funnel";
  /** The Israel calendar day reported (YYYY-MM-DD). */
  report_date: string;
  timezone: typeof ISRAEL_TIME_ZONE;
  /** Exact window counted, as UTC instants (inclusive). */
  period_start: string;
  period_end: string;
  generated_at: string;
  source: "labelcrm";
  stages: DailyFunnelStage[];
};

/** The Israel day before `now` — what a run just after midnight reports. */
export function previousIsraelDay(now: Date = new Date()): string {
  return previousDate(israelDate(now));
}

export async function buildDailyFunnelReport(
  date: string,
  now: Date = new Date(),
): Promise<DailyFunnelReport> {
  const { fromIso, toIso } = israelDayBounds(date);
  const steps = await loadJourneyBetween(fromIso, toIso);
  return {
    report: "daily_funnel",
    report_date: date,
    timezone: ISRAEL_TIME_ZONE,
    period_start: fromIso,
    period_end: toIso,
    generated_at: now.toISOString(),
    source: "labelcrm",
    stages: steps.map((s, i) => ({
      order: i + 1,
      key: s.key,
      event: s.event,
      step: s.step,
      stage: s.label,
      page: s.page,
      users_reached: s.reached,
      users_continued: s.continued,
    })),
  };
}

/** POST the report. Returns an error string on failure, null on success. */
export async function sendDailyFunnelReport(
  url: string,
  report: DailyFunnelReport,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(report),
      signal: controller.signal,
    });
    if (!res.ok) {
      return `webhook responded ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`;
    }
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  } finally {
    clearTimeout(timer);
  }
}
