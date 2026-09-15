/**
 * Lee brief §8 — public landing-page lead ingestion.
 *
 * POST /api/webhooks/lead/<token>
 *
 * UNAUTHENTICATED by design — the unguessable token is the auth (same
 * model as document sign links). Accepts JSON or form-encoded bodies so
 * WordPress/Elementor/Wix/Zapier all work out of the box.
 *
 * Lifecycle (see lead_webhooks migration):
 *   awaiting_sample / awaiting_mapping → store the payload as the sample
 *     and return { received: true, awaiting_mapping: true }. The user then
 *     reviews the AI mapping in the CRM.
 *   active → apply the approved mapping and create a contact.
 *   paused → acknowledge, create nothing.
 */

import { NextResponse } from "next/server";
import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { proposeMappingFromSample } from "@/lib/leads/analyze-mapping";
import { resolveContactUtm } from "@/lib/db/contact-types";
import { newLeadStatusOrFallback } from "@/lib/contact-status-resolve";

export const dynamic = "force-dynamic";

type Mapping = { fields: Array<{ source: string; target: string }> };

/** Best-effort detection of the landing-page URL a lead came from: prefer a
 *  URL-looking value in the payload, else the request's Referer/Origin. */
function detectSourceUrl(
  flat: Record<string, string>,
  req: Request,
): string {
  const keyRe = /(page_?url|source_?url|landing_?url|referr?er|^url$)/i;
  for (const [k, v] of Object.entries(flat)) {
    if (keyRe.test(k) && /^https?:\/\//i.test(v)) return v.slice(0, 500);
  }
  const header = req.headers.get("referer") || req.headers.get("origin") || "";
  return /^https?:\/\//i.test(header) ? header.slice(0, 500) : "";
}

/** Existing custom-field definitions for the webhook owner, so the AI can
 *  map into fields the user already created (read from profiles prefs). */
async function loadOwnerCustomFields(
  admin: ReturnType<typeof tryCreateAdminClient>,
  userId: string | null,
): Promise<Array<{ id: string; label: string }>> {
  if (!admin || !userId) return [];
  const { data } = await admin
    .from("profiles")
    .select("contacts_view_prefs")
    .eq("id", userId)
    .maybeSingle();
  const prefs = data?.contacts_view_prefs as
    | { customFields?: Array<{ id?: string; label?: string }> }
    | null;
  return (prefs?.customFields ?? [])
    .filter((f) => typeof f?.id === "string" && typeof f?.label === "string")
    .map((f) => ({ id: f.id as string, label: f.label as string }));
}

async function parseBody(req: Request): Promise<Record<string, unknown> | null> {
  const ctype = req.headers.get("content-type") ?? "";
  try {
    if (ctype.includes("application/json")) {
      const json = (await req.json()) as unknown;
      return json && typeof json === "object"
        ? (json as Record<string, unknown>)
        : null;
    }
    if (
      ctype.includes("application/x-www-form-urlencoded") ||
      ctype.includes("multipart/form-data")
    ) {
      const fd = await req.formData();
      const out: Record<string, unknown> = {};
      fd.forEach((v, k) => {
        out[k] = typeof v === "string" ? v : v.name;
      });
      return out;
    }
    // Last resort — try JSON regardless of the header.
    const json = (await req.json()) as unknown;
    return json && typeof json === "object"
      ? (json as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Flatten one level of nesting ("fields": {...} etc.) so simple wrapped
 *  payloads still expose their keys to the mapper. */
function flatten(payload: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (v == null) continue;
    if (typeof v === "object" && !Array.isArray(v)) {
      for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) {
        if (v2 == null || typeof v2 === "object") continue;
        out[`${k}.${k2}`] = String(v2);
      }
    } else if (!Array.isArray(v)) {
      out[k] = String(v);
    }
  }
  return out;
}

export async function POST(
  req: Request,
  ctx: { params: Promise<{ token: string }> },
) {
  const { token } = await ctx.params;
  if (!token || token.length < 16) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const admin = tryCreateAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "service unavailable" }, { status: 503 });
  }

  const { data: hook } = await admin
    .from("lead_webhooks")
    // `name` is the label the user gave this webhook ("טופס דף נחיתה ראשי").
    // It makes a far better UTM source than a generic constant, and lets a
    // workspace with several landing pages tell them apart on the contact.
    .select("id, name, team_id, user_id, status, field_mapping, source_url")
    .eq("token", token)
    .maybeSingle();
  if (!hook) return NextResponse.json({ error: "not found" }, { status: 404 });

  const payload = await parseBody(req);
  if (!payload) {
    return NextResponse.json({ error: "empty or unparsable body" }, { status: 400 });
  }

  const now = new Date().toISOString();
  const flatIncoming = flatten(payload);
  // Landing-page URL (item 7) — capture once, keep the first non-empty value.
  const sourceUrl =
    (hook.source_url as string | null)?.trim() ||
    detectSourceUrl(flatIncoming, req);

  if (hook.status === "paused") {
    return NextResponse.json({ received: true, paused: true });
  }

  if (hook.status === "awaiting_sample" || hook.status === "awaiting_mapping") {
    // Analyze on arrival (item 10) — pre-compute the mapping proposal so the
    // review dialog is instant. Never let analysis block the capture.
    let proposal: Mapping = { fields: [] };
    try {
      const existing = await loadOwnerCustomFields(admin, hook.user_id);
      const p = await proposeMappingFromSample(payload, existing);
      proposal = {
        fields: p.fields.map((f) => ({
          source: f.source,
          target: f.target,
          ...(f.customLabel ? { customLabel: f.customLabel } : {}),
        })),
      };
    } catch {
      /* leave proposal empty — the dialog falls back to on-demand analysis */
    }
    await admin
      .from("lead_webhooks")
      .update({
        sample_payload: payload,
        field_mapping: proposal.fields.length ? proposal : null,
        status: "awaiting_mapping",
        last_activity_at: now,
        ...(sourceUrl ? { source_url: sourceUrl } : {}),
      })
      .eq("id", hook.id);
    return NextResponse.json({ received: true, awaiting_mapping: true });
  }

  // status === 'active' — apply the approved mapping.
  const mapping = (hook.field_mapping as Mapping | null) ?? { fields: [] };
  const flat = flatIncoming;
  let firstName = "";
  let lastName = "";
  let fullName = "";
  let phone = "";
  let email = "";
  let company = "";
  const customFields: Record<string, string> = {};

  for (const f of mapping.fields) {
    const value = flat[f.source];
    if (!value) continue;
    if (f.target === "fullName") fullName = value;
    else if (f.target === "firstName") firstName = value;
    else if (f.target === "lastName") lastName = value;
    else if (f.target === "phone") phone = value;
    else if (f.target === "email") email = value;
    else if (f.target === "company") company = value;
    else if (f.target.startsWith("custom:")) {
      customFields[f.target.slice("custom:".length)] = value;
    }
    // "ignore" → skip
  }
  const name =
    fullName || [firstName, lastName].filter(Boolean).join(" ").trim() || "ליד מדף נחיתה";

  // New-lead status from the team's configured statuses — same resolution
  // as the Facebook lead processor (Spec 8 §10): 'ליד חדש' if the team has
  // it, else the first status in the list. With no team or no statuses the
  // column default 'חדש' is the only name safe to write.
  let statusRows: { name: string; position: number }[] = [];
  if (hook.team_id) {
    const { data: statuses } = await admin
      .from("contact_statuses")
      .select("name, position")
      .eq("team_id", hook.team_id)
      .order("position", { ascending: true })
      .order("created_at", { ascending: true });
    statusRows = (statuses ?? []) as { name: string; position: number }[];
  }
  const status = newLeadStatusOrFallback(statusRows);

  const { error: insertErr } = await admin.from("contacts").insert({
    user_id: hook.user_id,
    team_id: hook.team_id,
    full_name: name,
    company,
    type: "ליד",
    email,
    phone,
    status,
    linked_processes: "",
    custom_fields: customFields,
    // Was `{ source: "..." }` — a PARTIAL object, so every other UTM key came
    // back `undefined` rather than "" and the columns rendered blank. The
    // landing URL was already resolved above for the audit trail but never
    // reached the contact, which is the one place a salesperson would look.
    utm: resolveContactUtm("webhook", {
      source: ((hook.name as string | null) ?? "").trim() || "Landing Page Webhook",
      landingUrl: sourceUrl ?? "",
    }),
  });
  if (insertErr) {
    await admin
      .from("lead_webhooks")
      .update({ last_activity_at: now })
      .eq("id", hook.id);
    return NextResponse.json({ error: "contact insert failed" }, { status: 500 });
  }

  const { data: current } = await admin
    .from("lead_webhooks")
    .select("leads_count")
    .eq("id", hook.id)
    .maybeSingle();
  await admin
    .from("lead_webhooks")
    .update({
      leads_count: ((current?.leads_count as number) ?? 0) + 1,
      last_activity_at: now,
      // Backfill the landing-page URL if we didn't capture it during setup.
      ...(sourceUrl && !(hook.source_url as string | null)?.trim()
        ? { source_url: sourceUrl }
        : {}),
    })
    .eq("id", hook.id);

  return NextResponse.json({ received: true, contact_created: true });
}
