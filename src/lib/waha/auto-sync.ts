/**
 * Automatic WhatsApp history sync — QA 31/08 §13.
 *
 * "Whenever a user opens the WhatsApp section, the system should automatically
 *  synchronize/import the latest conversation history."
 *
 * The feature is one line to ask for and needs care to build, because "whenever
 * the user opens the section" is not an occasional event. People tab away and
 * back, navigate between CRM modules, refresh, and open the inbox in a second
 * window. Each import walks up to 100 conversations and 50 messages each
 * through the WAHA server — a minute of upstream work. Wiring that directly to
 * a mount would turn ordinary navigation into a denial-of-service against our
 * own WhatsApp server, and on a shared workspace every member would do it at
 * once.
 *
 * So the sync is throttled and locked, both in the database rather than in
 * process memory — serverless instances do not share memory, and two lambdas
 * would each think they were the only one running.
 *
 *   THROTTLE  a sync that ran less than MIN_INTERVAL_MS ago is skipped. The
 *             webhook delivers live traffic anyway, so the import only ever
 *             has to catch messages that arrived while the session was down.
 *   LOCK      a sync already in flight is not started again. The lock expires
 *             after LOCK_TTL_MS so a crashed run cannot wedge syncing forever.
 *
 * Server-only.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { importWhatsAppHistory } from "@/lib/waha/history";

/**
 * How stale history must be before opening the screen re-imports.
 *
 * Five minutes is chosen against what the import is FOR. Live messages arrive
 * on the webhook within seconds and do not need it; the import exists to close
 * the gap left when the session was disconnected, the webhook was unreachable,
 * or the phone had not finished syncing at pair time. None of those resolve
 * inside five minutes, so a shorter window would buy nothing and cost a full
 * walk of the phone.
 */
const MIN_INTERVAL_MS = 5 * 60 * 1000;

/** How long a claimed sync is trusted before it is assumed dead. Comfortably
 *  longer than a slow import, short enough that a crash self-heals. */
const LOCK_TTL_MS = 4 * 60 * 1000;

/**
 * Note the throttle is keyed on a RECORDED sync, so a workspace that has never
 * synced always runs — a freshly connected inbox is empty, and making someone
 * wait five minutes to see anything at all would be the wrong trade.
 */
export type AutoSyncResult = {
  /** True when an import actually ran. */
  ran: boolean;
  /** Why it did not, when it did not — for the UI's status line. */
  reason?: "throttled" | "in-progress" | "unavailable";
  chats?: number;
  messages?: number;
  /** The engine has no chats endpoint; retrying will never help. */
  unsupported?: boolean;
  lastSyncedAt?: string | null;
};

export async function autoSyncWhatsAppHistory(opts: {
  session: string;
  workspaceUserId: string;
  teamId: string | null;
  /** Bypass the throttle. The inbox no longer has a manual sync button
   *  (Spec 8 §13.3 — sync stays automatic); this is for server-side callers
   *  that genuinely need a fresh import regardless of the last run. */
  force?: boolean;
}): Promise<AutoSyncResult> {
  const admin = tryCreateAdminClient();
  if (!admin) return { ran: false, reason: "unavailable" };

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const staleAfter = new Date(now - MIN_INTERVAL_MS).toISOString();
  const lockCutoff = new Date(now - LOCK_TTL_MS).toISOString();

  // Make sure a row exists so the claim below is a plain UPDATE. `do nothing`
  // on conflict keeps this safe under concurrency.
  await admin
    .from("whatsapp_sync_state")
    .upsert(
      { workspace_user_id: opts.workspaceUserId, team_id: opts.teamId },
      { onConflict: "workspace_user_id", ignoreDuplicates: true },
    );

  const { data: state } = await admin
    .from("whatsapp_sync_state")
    .select("last_history_sync_at, sync_started_at")
    .eq("workspace_user_id", opts.workspaceUserId)
    .maybeSingle<{
      last_history_sync_at: string | null;
      sync_started_at: string | null;
    }>();

  const lastSyncedAt = state?.last_history_sync_at ?? null;

  if (!opts.force && lastSyncedAt && lastSyncedAt > staleAfter) {
    return { ran: false, reason: "throttled", lastSyncedAt };
  }

  /*
   * Claim the run.
   *
   * Expressed as a single conditional UPDATE rather than read-then-write: two
   * tabs opening the inbox at the same moment both read "no sync running", and
   * a read-then-write would let both proceed. Here Postgres serialises the two
   * updates and only the first matches the predicate, so exactly one caller
   * gets a row back and the other is told a sync is already in progress.
   *
   * The lock is the ONLY predicate, deliberately. Re-checking the throttle here
   * as well would need two AND-ed OR groups, which PostgREST expresses awkwardly
   * — and it would buy nothing: two callers that both pass the throttle check
   * above still both arrive here, and the lock already lets exactly one through.
   * The remaining race (a caller that read a stale timestamp while the previous
   * run was finishing) costs one extra idempotent import, once.
   */
  const { data: claimed } = await admin
    .from("whatsapp_sync_state")
    .update({ sync_started_at: nowIso, updated_at: nowIso })
    .eq("workspace_user_id", opts.workspaceUserId)
    .or(`sync_started_at.is.null,sync_started_at.lt.${lockCutoff}`)
    .select("workspace_user_id");

  if (!claimed?.length) {
    return { ran: false, reason: "in-progress", lastSyncedAt };
  }

  try {
    const res = await importWhatsAppHistory({
      session: opts.session,
      workspaceUserId: opts.workspaceUserId,
      teamId: opts.teamId,
    });

    // `last_history_sync_at` advances even when the import found nothing. The
    // throttle is about how recently we ASKED, not about how much came back —
    // an empty inbox is the common case and must not mean "retry immediately,
    // forever".
    await admin
      .from("whatsapp_sync_state")
      .update({
        last_history_sync_at: new Date().toISOString(),
        sync_started_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq("workspace_user_id", opts.workspaceUserId);

    return {
      ran: true,
      chats: res.chats,
      messages: res.messages,
      unsupported: res.unsupported,
      lastSyncedAt: new Date().toISOString(),
    };
  } catch (err) {
    // Release the lock on failure. Without this the workspace would stop
    // syncing for LOCK_TTL_MS after any transient WAHA error.
    await admin
      .from("whatsapp_sync_state")
      .update({ sync_started_at: null, updated_at: new Date().toISOString() })
      .eq("workspace_user_id", opts.workspaceUserId);
    console.error("[waha-autosync] failed", err);
    return { ran: false, reason: "unavailable", lastSyncedAt };
  }
}
