import { randomBytes } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { getCurrentTeamId } from "@/lib/db/teams";

/**
 * Lee brief §8 — landing-page lead webhooks (AI-mapped).
 * User-facing DAL; the public ingestion endpoint uses the admin client
 * (src/app/api/webhooks/lead/[token]/route.ts).
 */

export type LeadWebhookStatus =
  | "awaiting_sample"
  | "awaiting_mapping"
  | "active"
  | "paused";

/** target: fullName | firstName | lastName | phone | email | company |
 *  custom:<fieldId> | ignore.
 *  `customLabel` is carried only on a stored AI *proposal* (status
 *  awaiting_mapping) so the review dialog can show a suggested Hebrew name;
 *  it's dropped once the mapping is approved. The ingestion endpoint reads
 *  only source/target. */
export type WebhookFieldMapping = {
  fields: Array<{ source: string; target: string; customLabel?: string }>;
};

export type LeadWebhook = {
  id: string;
  name: string;
  token: string;
  status: LeadWebhookStatus;
  fieldMapping: WebhookFieldMapping | null;
  samplePayload: Record<string, unknown> | null;
  sourceUrl: string;
  leadsCount: number;
  lastActivityAt: string | null;
  createdAt: string;
};

type Row = {
  id: string;
  name: string;
  token: string;
  status: LeadWebhookStatus;
  field_mapping: WebhookFieldMapping | null;
  sample_payload: Record<string, unknown> | null;
  source_url: string;
  leads_count: number;
  last_activity_at: string | null;
  created_at: string;
};

const SELECT =
  "id, name, token, status, field_mapping, sample_payload, source_url, leads_count, last_activity_at, created_at";

function rowTo(r: Row): LeadWebhook {
  return {
    id: r.id,
    name: r.name,
    token: r.token,
    status: r.status,
    fieldMapping: r.field_mapping,
    samplePayload: r.sample_payload,
    sourceUrl: r.source_url,
    leadsCount: r.leads_count,
    lastActivityAt: r.last_activity_at,
    createdAt: r.created_at,
  };
}

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

export async function listLeadWebhooks(): Promise<LeadWebhook[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("lead_webhooks")
    .select(SELECT)
    .eq("team_id", teamId)
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return (data as Row[]).map(rowTo);
}

export async function createLeadWebhook(
  name: string,
): Promise<{ data?: LeadWebhook; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const teamId = await getCurrentTeamId();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("lead_webhooks")
    .insert({
      user_id: userId,
      team_id: teamId,
      name: name.trim() || "Webhook חדש",
      // 24 url-safe bytes — unguessable path segment; this IS the auth.
      token: randomBytes(24).toString("base64url"),
    })
    .select(SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "יצירה נכשלה" };
  return { data: rowTo(data as Row) };
}

export async function updateLeadWebhook(
  id: string,
  patch: {
    name?: string;
    status?: LeadWebhookStatus;
    fieldMapping?: WebhookFieldMapping | null;
    samplePayload?: Record<string, unknown> | null;
    sourceUrl?: string;
  },
): Promise<{ data?: LeadWebhook; error?: string }> {
  const supabase = await createClient();
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name.trim();
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.fieldMapping !== undefined) row.field_mapping = patch.fieldMapping;
  if (patch.samplePayload !== undefined) row.sample_payload = patch.samplePayload;
  if (patch.sourceUrl !== undefined) row.source_url = patch.sourceUrl;
  const { data, error } = await supabase
    .from("lead_webhooks")
    .update(row)
    .eq("id", id)
    .select(SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  return { data: rowTo(data as Row) };
}

export async function deleteLeadWebhook(
  id: string,
): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { error } = await supabase.from("lead_webhooks").delete().eq("id", id);
  if (error) return { error: error.message };
  return {};
}
