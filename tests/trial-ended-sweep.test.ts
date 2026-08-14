import { describe, expect, it, vi, beforeEach } from "vitest";

/**
 * §41 `trial_ended` — the one event in the spec's list that no user action can
 * produce, since a trial ending is the absence of one.
 *
 * The rules worth pinning are the ones that make a daily job safe to re-run
 * against live billing data: it must not re-fire for a trial it already
 * reported, it must not suppress a workspace's *second* trial, and it must
 * never touch billing state — the daily cron that calls this is the only thing
 * that collects money.
 */

const events: Record<string, unknown>[] = [];
vi.mock("@/lib/analytics/events", () => ({
  trackEvent: async (e: Record<string, unknown>) => {
    events.push(e);
  },
}));

/** Rows the fake database returns, per table. */
let subscriptions: Record<string, unknown>[] = [];
let priorEvents: Record<string, unknown>[] = [];
/** Every filter applied to `billing_subscriptions`, for assertions. */
let subFilters: string[] = [];
let updated = false;

vi.mock("@/lib/supabase/admin", () => ({
  tryCreateAdminClient: () => ({
    from(table: string) {
      const rows = table === "billing_subscriptions" ? subscriptions : priorEvents;
      const builder: Record<string, unknown> = {};
      const track = (name: string) => (...args: unknown[]) => {
        if (table === "billing_subscriptions") subFilters.push(`${name}:${args[0]}`);
        return builder;
      };
      for (const m of ["select", "eq", "in", "not", "lt", "order", "limit"]) {
        builder[m] = track(m);
      }
      builder.update = () => {
        updated = true;
        return builder;
      };
      builder.then = (r: (v: unknown) => void) => r({ data: rows, error: null });
      return builder;
    },
  }),
}));

const { runTrialEndedSweep } = await import("@/lib/billing/trial-ended-sweep");

const lapsed = (over: Record<string, unknown> = {}) => ({
  team_id: "team-1",
  plan_id: "pro",
  trial_ends_at: "2026-08-01T00:00:00.000Z",
  purchased_by_user_id: "user-1",
  ...over,
});

beforeEach(() => {
  events.length = 0;
  subscriptions = [];
  priorEvents = [];
  subFilters = [];
  updated = false;
});

describe("runTrialEndedSweep", () => {
  it("records a trial that ended without converting", async () => {
    subscriptions = [lapsed()];

    const res = await runTrialEndedSweep();

    expect(res).toMatchObject({ ok: true, found: 1, recorded: 1 });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "trial_ended",
      teamId: "team-1",
      userId: "user-1",
      plan: "pro",
    });
  });

  it("only looks at trials whose end date has passed", async () => {
    // A live trial must not be reported as ended — the filters are the whole
    // correctness story here, since the fake DB returns whatever it is given.
    await runTrialEndedSweep();
    expect(subFilters).toContain("eq:trial_active");
    expect(subFilters).toContain("lt:trial_ends_at");
  });

  it("does not re-fire for a trial it already reported", async () => {
    subscriptions = [lapsed()];
    priorEvents = [
      { team_id: "team-1", object_id: "2026-08-01T00:00:00.000Z" },
    ];

    const res = await runTrialEndedSweep();

    expect(res).toMatchObject({ found: 1, recorded: 0 });
    expect(events).toHaveLength(0);
  });

  it("still reports a workspace's SECOND trial", async () => {
    // Keying on team alone would suppress this forever. A workspace that
    // trials, lapses, and later trials again has genuinely ended two trials.
    subscriptions = [lapsed({ trial_ends_at: "2026-12-01T00:00:00.000Z" })];
    priorEvents = [
      { team_id: "team-1", object_id: "2026-08-01T00:00:00.000Z" },
    ];

    const res = await runTrialEndedSweep();

    expect(res.recorded).toBe(1);
    expect(events[0]).toMatchObject({ objectId: "2026-12-01T00:00:00.000Z" });
  });

  it("never writes to billing state", async () => {
    // This runs inside the cron that collects every shekel Label earns.
    subscriptions = [lapsed()];
    await runTrialEndedSweep();
    expect(updated).toBe(false);
  });

  it("skips rows with no workspace rather than emitting a teamless event", async () => {
    subscriptions = [lapsed({ team_id: null })];

    const res = await runTrialEndedSweep();

    expect(res).toMatchObject({ found: 0, recorded: 0 });
    expect(events).toHaveLength(0);
  });

  it("reports nothing to do when no trial has lapsed", async () => {
    const res = await runTrialEndedSweep();
    expect(res).toMatchObject({ ok: true, found: 0, recorded: 0 });
  });
});
