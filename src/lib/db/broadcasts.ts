import { createClient } from "@/lib/supabase/server";
import {
  BROADCAST_TITLE_MAX,
  type Broadcast,
  type BroadcastChannel,
  type BroadcastRecipient,
  type BroadcastStatus,
} from "@/lib/db/broadcast-types";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { getCurrentTeamId } from "@/lib/db/teams";
import {
  consumeMonthlyQuota,
  refundMonthlyQuota,
  requireFeature,
} from "@/lib/entitlements/server";

/**
 * Dev Corrections §8/§9 — WhatsApp / Email broadcast state machine.
 *
 * A broadcast row IS the job: recipients snapshot, batch config, progress
 * counters, and `next_batch_at` as the worker wake-up. The cron worker
 * (src/lib/broadcast/worker.ts) sends one due batch per tick with the
 * service-role client; this module is the user-facing DAL.
 */

// Re-exported so existing server-side importers keep working unchanged; the
// definitions live in the client-safe module next door.
export type {
  Broadcast,
  BroadcastChannel,
  BroadcastRecipient,
  BroadcastStatus,
} from "@/lib/db/broadcast-types";
export { BROADCAST_TITLE_MAX } from "@/lib/db/broadcast-types";

type Row = {
  id: string;
  channel: BroadcastChannel;
  subject: string;
  message: string;
  is_html: boolean;
  recipients: BroadcastRecipient[] | null;
  batch_size: number;
  batch_delay_seconds: number;
  status: BroadcastStatus;
  total_count: number;
  sent_count: number;
  failed_count: number;
  next_batch_at: string;
  last_error: string | null;
  created_at: string;
  completed_at: string | null;
};

const SELECT =
  "id, channel, subject, message, is_html, recipients, batch_size, batch_delay_seconds, status, total_count, sent_count, failed_count, next_batch_at, last_error, created_at, completed_at";

function rowTo(r: Row): Broadcast {
  return {
    id: r.id,
    channel: r.channel,
    subject: r.subject,
    message: r.message,
    isHtml: r.is_html,
    recipients: r.recipients ?? [],
    batchSize: r.batch_size,
    batchDelaySeconds: r.batch_delay_seconds,
    status: r.status,
    totalCount: r.total_count,
    sentCount: r.sent_count,
    failedCount: r.failed_count,
    nextBatchAt: r.next_batch_at,
    lastError: r.last_error,
    createdAt: r.created_at,
    completedAt: r.completed_at,
  };
}

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

/** Recent broadcasts for the current team, newest first. */
export async function listBroadcasts(limit = 20): Promise<Broadcast[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("broadcasts")
    .select(SELECT)
    .eq("team_id", teamId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error || !data) return [];
  return (data as Row[]).map(rowTo);
}

/** The currently-running broadcast for a channel, if any (§8.11). */
export async function getRunningBroadcast(
  channel: BroadcastChannel,
): Promise<Broadcast | null> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("broadcasts")
    .select(SELECT)
    .eq("team_id", teamId)
    .eq("channel", channel)
    .eq("status", "running")
    .maybeSingle<Row>();
  return data ? rowTo(data) : null;
}

export async function getBroadcast(id: string): Promise<Broadcast | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("broadcasts")
    .select(SELECT)
    .eq("id", id)
    .maybeSingle<Row>();
  return data ? rowTo(data) : null;
}

/** Start a broadcast. The first batch becomes due immediately; the cron
 *  worker picks it up on its next tick (§8.6, §8.12 — no scheduling). */
export async function createBroadcast(input: {
  channel: BroadcastChannel;
  subject?: string;
  message: string;
  isHtml?: boolean;
  recipients: BroadcastRecipient[];
  batchSize: number;
  batchDelaySeconds: number;
}): Promise<{ data?: Broadcast; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  // §8.5 — תפוצות are not included in בסיסי at all.
  const locked = await requireFeature("broadcasts");
  if (locked) return { error: locked.message };

  const teamId = await getCurrentTeamId();
  // Spec 8 §18 — same wording as the recipient step's inline message.
  if (!input.recipients.length) return { error: "יש לבחור לפחות איש קשר אחד" };
  if (!input.message.trim() && !input.isHtml)
    return { error: "יש להזין תוכן הודעה" };

  // §8.5 — the monthly quota is counted in RECIPIENTS, not in sends: one
  // button press can be five thousand messages, and both the cost to us and
  // the abuse surface scale with the list, not with the click.
  //
  // Spent up-front so a list that would overrun the allowance is refused
  // before any message goes out. A partially-sent broadcast cannot be
  // un-sent, so refusing the whole thing is the only honest option.
  const denied = await consumeMonthlyQuota(
    "broadcasts_monthly",
    input.recipients.length,
  );
  if (denied) return { error: denied.message };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("broadcasts")
    .insert({
      user_id: userId,
      team_id: teamId,
      channel: input.channel,
      subject: input.subject ?? "",
      message: input.message,
      is_html: input.isHtml ?? false,
      recipients: input.recipients,
      batch_size: Math.max(1, Math.floor(input.batchSize)),
      batch_delay_seconds: Math.max(0, Math.floor(input.batchDelaySeconds)),
      status: "running",
      total_count: input.recipients.length,
      next_batch_at: new Date().toISOString(),
    })
    .select(SELECT)
    .single();
  if (error || !data) {
    // Nothing was sent, so nothing should have been charged.
    await refundMonthlyQuota("broadcasts_monthly", input.recipients.length);
    const msg = error?.message ?? "יצירת התפוצה נכשלה";
    return {
      // The partial unique index enforces one running broadcast per channel.
      error: msg.includes("broadcasts_one_running_per_channel")
        ? "תפוצה אחרת כבר רצה בערוץ הזה. עצור אותה או המתן לסיומה."
        : msg,
    };
  }
  return { data: rowTo(data as Row) };
}

/** §8.10 — stop: already-sent messages stay sent, future batches cancel. */
/**
 * Client request (2026-08-17) — name a broadcast so the history is readable.
 *
 * The title is stored in `subject`, which already exists: email broadcasts have
 * always used it, and WhatsApp ones left it empty because WhatsApp has no
 * subject line. Reusing it means no migration and no second field that means
 * almost-but-not-quite the same thing.
 *
 * Renaming is metadata only — it never touches the message that was sent, the
 * recipients, or the counts, so it is safe on a broadcast that is still running.
 */
export async function renameBroadcast(
  id: string,
  title: string,
): Promise<{ error?: string }> {
  const subject = title.trim().slice(0, BROADCAST_TITLE_MAX);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("broadcasts")
    .update({ subject })
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error) return { error: error.message };
  // RLS filters rather than rejects, so "no row came back" is how a write the
  // caller was not entitled to make presents itself.
  if (!data) return { error: "התפוצה לא נמצאה" };
  return {};
}

export async function stopBroadcast(id: string): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("broadcasts")
    .update({ status: "stopped", stopped_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "running")
    .select("id")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "התפוצה כבר הסתיימה" };
  return {};
}
