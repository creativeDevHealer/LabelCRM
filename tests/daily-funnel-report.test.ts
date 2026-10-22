import { afterEach, describe, expect, it, vi } from "vitest";
import { israelDate, israelDayBounds, previousDate } from "@/lib/dates/israel-day";

afterEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.doUnmock("@/lib/superadmin/queries");
});

describe("Israel calendar days", () => {
  it("a winter day runs from 22:00 UTC the evening before (UTC+2)", () => {
    expect(israelDayBounds("2026-12-15")).toEqual({
      fromIso: "2026-12-14T22:00:00.000Z",
      toIso: "2026-12-15T21:59:59.999Z",
    });
  });

  it("a summer day runs from 21:00 UTC the evening before (UTC+3)", () => {
    expect(israelDayBounds("2026-07-15")).toEqual({
      fromIso: "2026-07-14T21:00:00.000Z",
      toIso: "2026-07-15T20:59:59.999Z",
    });
  });

  it("DST-change days are 23 and 25 hours long", () => {
    const hours = (d: string) => {
      const b = israelDayBounds(d);
      return (Date.parse(b.toIso) + 1 - Date.parse(b.fromIso)) / 3_600_000;
    };
    // 2026: summer time starts Fri 27 March, ends Sun 25 October.
    expect(hours("2026-03-27")).toBe(23);
    expect(hours("2026-10-25")).toBe(25);
  });

  it("a run just after midnight Israel time reports the day that just ended", async () => {
    const { previousIsraelDay } = await import("@/lib/reports/daily-funnel");
    // The cron fires at 22:10 UTC: 01:10 Israel in summer, 00:10 in winter.
    expect(previousIsraelDay(new Date("2026-07-15T22:10:00Z"))).toBe("2026-07-15");
    expect(previousIsraelDay(new Date("2026-12-15T22:10:00Z"))).toBe("2026-12-15");
    expect(israelDate(new Date("2026-12-15T22:10:00Z"))).toBe("2026-12-16");
    expect(previousDate("2026-03-01")).toBe("2026-02-28");
  });
});

describe("daily funnel report payload", () => {
  it("is raw data: every stage with reached / continued, the date and window", async () => {
    let window: string[] = [];
    vi.doMock("@/lib/superadmin/queries", () => ({
      loadJourneyBetween: async (from: string, to: string) => {
        window = [from, to];
        return [
          { key: "landing", event: "landing_page_viewed", step: null, label: "דף הנחיתה", page: "uselabel.io", reached: 120, continued: 30 },
          { key: "profile", event: "onboarding_step_viewed", step: "profile", label: "שלב Onboarding 1", page: "צור את הפרופיל שלך", reached: 30, continued: 22 },
          { key: "paid", event: "subscription_started", step: null, label: "משלמים", page: "חויבו לראשונה", reached: 1, continued: null },
        ];
      },
    }));
    const { buildDailyFunnelReport } = await import("@/lib/reports/daily-funnel");
    const r = await buildDailyFunnelReport("2026-10-22", new Date("2026-10-22T22:10:00Z"));

    expect(window).toEqual(["2026-10-21T21:00:00.000Z", "2026-10-22T20:59:59.999Z"]);
    expect(r).toMatchObject({
      report: "daily_funnel",
      report_date: "2026-10-22",
      timezone: "Asia/Jerusalem",
      period_start: "2026-10-21T21:00:00.000Z",
      period_end: "2026-10-22T20:59:59.999Z",
    });
    expect(r.stages[1]).toEqual({
      order: 2,
      key: "profile",
      event: "onboarding_step_viewed",
      step: "profile",
      stage: "שלב Onboarding 1",
      page: "צור את הפרופיל שלך",
      users_reached: 30,
      users_continued: 22,
    });
    expect(r.stages.at(-1)?.users_continued).toBeNull();
    // No calculations: no percentages anywhere in the payload.
    expect(Object.keys(r.stages[0]).join(",")).not.toMatch(/pct|percent|drop/i);
  });
});

describe("cron route", () => {
  it("fails closed when CRON_SECRET is not configured", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const { GET } = await import("@/app/api/cron/daily-funnel-report/route");
    const res = await GET(new Request("https://www.uselabel.io/api/cron/daily-funnel-report"));
    expect(res.status).toBe(401);
  });

  it("rejects a malformed date", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    const { GET } = await import("@/app/api/cron/daily-funnel-report/route");
    const res = await GET(
      new Request("https://www.uselabel.io/api/cron/daily-funnel-report?date=yesterday", {
        headers: { authorization: "Bearer s3cret" },
      }),
    );
    expect(res.status).toBe(400);
  });
});
