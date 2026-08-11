/**
 * Dev Corrections §8.6 — broadcast batch worker.
 *
 * Runs from the cron route with the service-role client. Each tick:
 *   1. Load every `running` broadcast whose `next_batch_at` is due.
 *   2. Send exactly ONE batch per broadcast (batch_size recipients,
 *      starting at sent_count + failed_count into the recipients snapshot).
 *   3. Advance counters; mark `completed` when the snapshot is exhausted,
 *      otherwise schedule `next_batch_at = now + batch_delay_seconds`.
 *
 * A broadcast whose channel credentials are missing/broken is marked
 * `failed` with the reason — it never spins forever. Stop (§8.10) works by
 * the UI flipping status to 'stopped'; the worker only touches 'running'
 * rows, so already-sent messages stay sent and future batches never fire.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { resolveWhatsAppSender } from "@/lib/whatsapp/provider";
import {
  ensureGmailAccessToken,
  sendGmailMessage,
  type GmailConfig,
} from "@/lib/gmail/client";
import type { BroadcastRecipient } from "@/lib/db/broadcasts";
import { trackEvent } from "@/lib/analytics/events";

type Admin = NonNullable<ReturnType<typeof tryCreateAdminClient>>;

type WorkRow = {
  id: string;
  user_id: string;
  team_id: string | null;
  channel: "whatsapp" | "email";
  subject: string;
  message: string;
  is_html: boolean;
  recipients: BroadcastRecipient[] | null;
  batch_size: number;
  batch_delay_seconds: number;
  total_count: number;
  sent_count: number;
  failed_count: number;
};

export type BroadcastRunResult = {
  ok: boolean;
  processed: number;
  sent: number;
  failed: number;
  error?: string;
};

export async function runBroadcastBatches(): Promise<BroadcastRunResult> {
  const admin = tryCreateAdminClient();
  if (!admin) {
    return { ok: false, processed: 0, sent: 0, failed: 0, error: "admin client unavailable" };
  }

  const { data: due, error } = await admin
    .from("broadcasts")
    .select(
      "id, user_id, team_id, channel, subject, message, is_html, recipients, batch_size, batch_delay_seconds, total_count, sent_count, failed_count",
    )
    .eq("status", "running")
    .lte("next_batch_at", new Date().toISOString())
    .order("next_batch_at", { ascending: true })
    .limit(10);
  if (error) {
    return { ok: false, processed: 0, sent: 0, failed: 0, error: error.message };
  }

  let sent = 0;
  let failed = 0;
  for (const row of (due ?? []) as WorkRow[]) {
    const res = await processBatch(admin, row);
    sent += res.sent;
    failed += res.failed;
  }
  return { ok: true, processed: due?.length ?? 0, sent, failed };
}

async function loadIntegrationConfig<T>(
  admin: Admin,
  userId: string,
  integrationId: string,
): Promise<T | null> {
  const { data } = await admin
    .from("user_integrations")
    .select("config, state")
    .eq("workspace_user_id", userId)
    .eq("integration_id", integrationId)
    .maybeSingle<{ config: T | null; state: string }>();
  return data?.config ?? null;
}

async function markFailed(admin: Admin, id: string, reason: string) {
  await admin
    .from("broadcasts")
    .update({ status: "failed", last_error: reason })
    .eq("id", id)
    .eq("status", "running");
}

async function processBatch(
  admin: Admin,
  row: WorkRow,
): Promise<{ sent: number; failed: number }> {
  const recipients = row.recipients ?? [];
  const cursor = row.sent_count + row.failed_count;
  const batch = recipients.slice(cursor, cursor + Math.max(1, row.batch_size));
  if (batch.length === 0) {
    await admin
      .from("broadcasts")
      .update({ status: "completed", completed_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("status", "running");
    return { sent: 0, failed: 0 };
  }

  let sendOne: (r: BroadcastRecipient) => Promise<{ ok: boolean; error?: string }>;

  if (row.channel === "whatsapp") {
    // Routed through lib/whatsapp/provider so the backend stays swappable and
    // an unreachable WhatsApp server fails this broadcast only, not the run.
    const sender = await resolveWhatsAppSender((integrationId) =>
      loadIntegrationConfig(admin, row.user_id, integrationId),
    );
    if (!sender.ok) {
      await markFailed(admin, row.id, sender.error);
      return { sent: 0, failed: 0 };
    }
    sendOne = (r) =>
      r.phone
        ? sender.send(r.phone, row.message)
        : Promise.resolve({ ok: false, error: "no phone" });
  } else {
    const cfg = await loadIntegrationConfig<GmailConfig>(
      admin,
      row.user_id,
      "gmail",
    );
    if (!cfg?.refresh_token) {
      await markFailed(admin, row.id, "חיבור Gmail אינו מוגדר");
      return { sent: 0, failed: 0 };
    }
    let accessToken: string;
    try {
      const ensured = await ensureGmailAccessToken(cfg);
      accessToken = ensured.accessToken;
      if (ensured.refreshed) {
        await admin
          .from("user_integrations")
          .update({
            config: {
              ...cfg,
              access_token: ensured.refreshed.access_token,
              expiry: ensured.refreshed.expiry,
            },
          })
          .eq("workspace_user_id", row.user_id)
          .eq("integration_id", "gmail");
      }
    } catch (err) {
      await markFailed(
        admin,
        row.id,
        `רענון הרשאת Gmail נכשל: ${err instanceof Error ? err.message : String(err)}`,
      );
      return { sent: 0, failed: 0 };
    }
    const fromEmail = cfg.email ?? "me";
    sendOne = (r) =>
      r.email
        ? sendGmailMessage(accessToken, {
            fromEmail,
            to: r.email,
            subject: row.subject,
            body: row.message,
            isHtml: row.is_html,
          })
        : Promise.resolve({ ok: false, error: "no email" });
  }

  let batchSent = 0;
  let batchFailed = 0;
  let lastError: string | null = null;
  for (const recipient of batch) {
    const res = await sendOne(recipient);
    if (res.ok) batchSent++;
    else {
      batchFailed++;
      lastError = res.error ?? null;
    }
  }

  const newSent = row.sent_count + batchSent;
  const newFailed = row.failed_count + batchFailed;
  const done = newSent + newFailed >= recipients.length;

  await admin
    .from("broadcasts")
    .update({
      sent_count: newSent,
      failed_count: newFailed,
      last_error: lastError,
      ...(done
        ? { status: "completed", completed_at: new Date().toISOString() }
        : {
            next_batch_at: new Date(
              Date.now() + row.batch_delay_seconds * 1000,
            ).toISOString(),
          }),
    })
    .eq("id", row.id)
    .eq("status", "running");

  // §41 campaign_sent — raised once when the whole broadcast finishes, not per
  // batch, so §18's "usage count" counts campaigns rather than cron ticks.
  if (done) {
    void trackEvent({
      type: "campaign_sent",
      userId: row.user_id,
      teamId: row.team_id,
      objectType: "broadcast",
      objectId: row.id,
      metadata: { channel: row.channel, sent: newSent, failed: newFailed },
    });
  }

  return { sent: batchSent, failed: batchFailed };
}
