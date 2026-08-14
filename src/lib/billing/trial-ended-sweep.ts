/**
 * §41 `trial_ended`.
 *
 * The other event the spec asks for that nothing was raising. Unlike every
 * other event in §41, no user action produces it: a trial ending is the
 * *absence* of one, so there is no request to hang it off. It needs a job.
 *
 * WHAT IT COVERS
 * A trial that reached its end date without converting. The converting case is
 * already visible — `subscription_started` fires on the charge, and §10's
 * trial-to-paid KPI is computed from `billing_subscriptions` directly — so this
 * deliberately does not touch the billing provision path. The money path stays
 * untouched by an analytics change.
 *
 * WHY IT RUNS LAST IN THE DAILY CRON
 * `charge-tranzila` runs first and flips `trial_active` to false on the trials
 * it converts, so by the time this runs those rows are already excluded. What
 * remains is exactly the set worth a churn signal: trials that ended and paid
 * nothing.
 *
 * IDEMPOTENCE
 * Nothing here mutates billing state, so the same lapsed trial is visible to
 * every subsequent run. Re-firing is prevented by reading back the events
 * already recorded and keying on (team, trial end date) rather than team alone
 * — a workspace that trials, lapses, and later starts a second trial must
 * produce a second event, not be silently suppressed forever.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { trackEvent } from "@/lib/analytics/events";

type LapsedRow = {
  team_id: string | null;
  plan_id: string | null;
  trial_ends_at: string | null;
  purchased_by_user_id: string | null;
};

export type TrialSweepResult = {
  ok: boolean;
  /** Lapsed trials found, including ones already recorded. */
  found: number;
  /** Events written by this run. */
  recorded: number;
  reason?: string;
};

/** The dedupe key: one `trial_ended` per workspace per trial end date. */
const eventKey = (teamId: string, endsAt: string) => `${teamId}|${endsAt}`;

export async function runTrialEndedSweep(): Promise<TrialSweepResult> {
  const db = tryCreateAdminClient();
  if (!db) return { ok: false, found: 0, recorded: 0, reason: "no-service-role" };

  const nowIso = new Date().toISOString();

  const { data, error } = await db
    .from("billing_subscriptions")
    .select("team_id, plan_id, trial_ends_at, purchased_by_user_id")
    .eq("trial_active", true)
    .not("trial_ends_at", "is", null)
    .lt("trial_ends_at", nowIso);

  if (error) return { ok: false, found: 0, recorded: 0, reason: error.message };

  const lapsed = ((data ?? []) as LapsedRow[]).filter(
    (r): r is LapsedRow & { team_id: string; trial_ends_at: string } =>
      Boolean(r.team_id && r.trial_ends_at),
  );
  if (lapsed.length === 0) return { ok: true, found: 0, recorded: 0 };

  // One read for the whole batch rather than a check per row.
  const { data: seen } = await db
    .from("analytics_events")
    .select("team_id, object_id")
    .eq("event_type", "trial_ended")
    .in(
      "team_id",
      lapsed.map((r) => r.team_id),
    );

  const already = new Set(
    ((seen ?? []) as { team_id: string | null; object_id: string | null }[]).map(
      (r) => eventKey(r.team_id ?? "", r.object_id ?? ""),
    ),
  );

  let recorded = 0;
  for (const row of lapsed) {
    if (already.has(eventKey(row.team_id, row.trial_ends_at))) continue;
    await trackEvent({
      type: "trial_ended",
      teamId: row.team_id,
      userId: row.purchased_by_user_id,
      objectType: "subscription",
      // Carries the dedupe key. Storing it here rather than only in metadata
      // keeps the read-back above a plain indexed column comparison.
      objectId: row.trial_ends_at,
      plan: row.plan_id ?? "",
      source: "cron",
      metadata: { trialEndsAt: row.trial_ends_at, converted: false },
    });
    recorded++;
  }

  return { ok: true, found: lapsed.length, recorded };
}
