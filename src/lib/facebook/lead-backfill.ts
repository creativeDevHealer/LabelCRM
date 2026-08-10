/**
 * Facebook Lead Forms — backfill / recovery import.
 *
 * The webhook is the live path, but it can only ever deliver leads that
 * were submitted while everything downstream was healthy AND the page was
 * already subscribed. Anything submitted before a user flips a page on —
 * or during an outage in the receiver — is gone, because Meta does not
 * replay leadgen notifications on demand.
 *
 * This module closes that hole by pulling leads back out of the Graph API:
 *   1. Resolve the page row (page token, team, form selection).
 *   2. List the page's lead forms, honouring `selected_form_ids`.
 *   3. List each form's leads newer than the cutoff.
 *   4. Hand every id to `processLeadgenChange` — the SAME code path the
 *      webhook uses, so mapping, dedupe, pipeline placement and the
 *      `facebook_leads` idempotency key all behave identically.
 *
 * Step 4 is what makes this safe to re-run: the unique
 * (workspace_user_id, leadgen_id) row means an already-imported lead is
 * skipped rather than duplicated.
 *
 * Server-only. Uses the service-role client because it is also invoked
 * from the leadgen recovery cron, which has no user session.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { listFormLeads, listPageLeadForms } from "@/lib/facebook/client";
import { processLeadgenChange } from "@/lib/facebook/lead-processor";

/** How far back a backfill reaches when the caller doesn't say. Meta only
 *  retains lead data for 90 days, so anything beyond that is unfetchable. */
export const DEFAULT_BACKFILL_DAYS = 30;
export const MAX_BACKFILL_DAYS = 90;

export type BackfillResult = {
  /** Leads seen on the Graph API within the window. */
  scanned: number;
  /** Leads that were already in `facebook_leads` as processed before this
   *  run — the webhook had already delivered them. Not re-fetched. */
  alreadyImported: number;
  /** Leads this run newly turned into contacts. Counted from the database
   *  afterwards, not from the number of attempts, so a lead the processor
   *  rejected is never reported as imported. */
  imported: number;
  /** Attempted but still not processed — see `facebook_leads.error`. */
  failed: number;
  /** Forms walked. */
  forms: number;
  errors: string[];
};

/**
 * Backfill one page. `sinceDays` is clamped to Meta's 90-day retention.
 */
export async function importLeadsForPage(opts: {
  workspaceUserId: string;
  pageId: string;
  sinceDays?: number;
}): Promise<BackfillResult> {
  const result: BackfillResult = {
    scanned: 0,
    alreadyImported: 0,
    imported: 0,
    failed: 0,
    forms: 0,
    errors: [],
  };

  const admin = tryCreateAdminClient();
  if (!admin) {
    result.errors.push("SUPABASE_SERVICE_ROLE_KEY not configured");
    return result;
  }

  const { data: page, error: pageErr } = await admin
    .from("facebook_pages")
    .select("page_access_token, selected_form_ids, is_subscribed")
    .eq("workspace_user_id", opts.workspaceUserId)
    .eq("page_id", opts.pageId)
    .maybeSingle();
  if (pageErr || !page?.page_access_token) {
    result.errors.push(pageErr?.message ?? "page not found");
    return result;
  }
  // processLeadgenChange only acts on subscribed pages. Without this guard a
  // backfill against an unsubscribed page would walk the whole Graph history
  // and then silently discard every lead.
  if (page.is_subscribed !== true) {
    result.errors.push(
      "page is not subscribed — enable lead sync for it before importing",
    );
    return result;
  }

  const pageAccessToken = page.page_access_token as string;
  const selectedFormIds = Array.isArray(page.selected_form_ids)
    ? (page.selected_form_ids as unknown[]).map((v) => String(v))
    : null;

  const days = Math.min(
    Math.max(opts.sinceDays ?? DEFAULT_BACKFILL_DAYS, 1),
    MAX_BACKFILL_DAYS,
  );
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  let forms: { id: string }[];
  try {
    forms = await listPageLeadForms({ pageId: opts.pageId, pageAccessToken });
  } catch (err) {
    result.errors.push(
      `listing forms: ${err instanceof Error ? err.message : String(err)}`,
    );
    return result;
  }

  // `selected_form_ids === null` means "all forms" (the legacy default),
  // matching the webhook processor's filter.
  const targetForms = selectedFormIds
    ? forms.filter((f) => selectedFormIds.includes(f.id))
    : forms;
  result.forms = targetForms.length;

  // Pass 1 — enumerate candidates across every target form.
  const candidates: { id: string; created_time: string; formId: string }[] = [];
  for (const form of targetForms) {
    try {
      const leads = await listFormLeads({
        formId: form.id,
        pageAccessToken,
        since,
      });
      candidates.push(...leads.map((l) => ({ ...l, formId: form.id })));
    } catch (err) {
      result.errors.push(
        `form ${form.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  result.scanned = candidates.length;
  if (candidates.length === 0) return result;

  // Pass 2 — drop anything the webhook already imported. Saves a Graph
  // round-trip per lead, and lets the caller see how much was genuinely
  // recovered versus already present.
  const known = await fetchProcessedLeadIds(
    admin,
    opts.workspaceUserId,
    candidates.map((c) => c.id),
  );
  result.alreadyImported = candidates.filter((c) => known.has(c.id)).length;
  const pending = candidates.filter((c) => !known.has(c.id));

  // Pass 3 — import. Sequential on purpose: a backfill is a bulk operation
  // with no latency budget to defend, whereas Meta rate-limits per app.
  for (const lead of pending) {
    try {
      await processLeadgenChange({
        leadgenId: lead.id,
        pageId: opts.pageId,
        formId: lead.formId,
        createdTime: lead.created_time,
      });
    } catch (err) {
      result.errors.push(
        `lead ${lead.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Pass 4 — count what actually landed. The processor swallows per-lead
  // failures (recording them on facebook_leads) and skips leads filtered out
  // by the form selection, so the number of attempts is not the number of
  // contacts created. Ask the database instead.
  const nowProcessed = await fetchProcessedLeadIds(
    admin,
    opts.workspaceUserId,
    pending.map((c) => c.id),
  );
  result.imported = nowProcessed.size;
  result.failed = pending.length - nowProcessed.size;

  return result;
}

/** Which of `leadgenIds` already have a `processed` facebook_leads row.
 *  Chunked because the ids go into an `in.(...)` filter on the URL. */
async function fetchProcessedLeadIds(
  admin: NonNullable<ReturnType<typeof tryCreateAdminClient>>,
  workspaceUserId: string,
  leadgenIds: string[],
): Promise<Set<string>> {
  const found = new Set<string>();
  const CHUNK = 100;
  for (let i = 0; i < leadgenIds.length; i += CHUNK) {
    const chunk = leadgenIds.slice(i, i + CHUNK);
    if (chunk.length === 0) continue;
    const { data, error } = await admin
      .from("facebook_leads")
      .select("leadgen_id")
      .eq("workspace_user_id", workspaceUserId)
      .eq("status", "processed")
      .in("leadgen_id", chunk);
    if (error) continue;
    for (const row of data ?? []) found.add(row.leadgen_id as string);
  }
  return found;
}

/**
 * Backfill every subscribed page across every workspace. Invoked from the
 * daily maintenance cron as a safety net: any lead the webhook missed —
 * receiver outage, a page subscribed after the fact, a Meta delivery
 * failure — is picked up within a day instead of being lost for good.
 *
 * The window is deliberately short. The cron is a net for recent misses,
 * not a re-scan of history; a deep recovery is the per-page action's job.
 */
export async function runFacebookLeadBackfill(sinceDays = 2): Promise<{
  ok: boolean;
  pages: number;
  imported: number;
  failed: number;
  error?: string;
}> {
  const base = { pages: 0, imported: 0, failed: 0 };
  const admin = tryCreateAdminClient();
  if (!admin) return { ok: false, ...base, error: "no admin client" };

  const { data, error } = await admin
    .from("facebook_pages")
    .select("workspace_user_id, page_id")
    .eq("is_subscribed", true);
  if (error) return { ok: false, ...base, error: error.message };

  let imported = 0;
  let failed = 0;
  for (const row of data ?? []) {
    try {
      const res = await importLeadsForPage({
        workspaceUserId: row.workspace_user_id as string,
        pageId: row.page_id as string,
        sinceDays,
      });
      imported += res.imported;
      failed += res.failed;
      if (res.imported > 0) {
        // A non-zero count here means the webhook missed a lead — worth
        // surfacing, since the live path is supposed to catch everything.
        console.warn(
          `[fb-backfill] recovered ${res.imported} lead(s) the webhook missed on page ${row.page_id}`,
        );
      }
      if (res.errors.length > 0) {
        console.warn(
          `[fb-backfill] page ${row.page_id}: ${res.errors.join("; ")}`,
        );
      }
    } catch (err) {
      console.error(`[fb-backfill] page ${row.page_id} failed:`, err);
    }
  }

  return { ok: true, pages: (data ?? []).length, imported, failed };
}
