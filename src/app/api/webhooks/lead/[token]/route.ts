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

export const dynamic = "force-dynamic";

type Mapping = { fields: Array<{ source: string; target: string }> };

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
    .select("id, team_id, user_id, status, field_mapping")
    .eq("token", token)
    .maybeSingle();
  if (!hook) return NextResponse.json({ error: "not found" }, { status: 404 });

  const payload = await parseBody(req);
  if (!payload) {
    return NextResponse.json({ error: "empty or unparsable body" }, { status: 400 });
  }

  const now = new Date().toISOString();

  if (hook.status === "paused") {
    return NextResponse.json({ received: true, paused: true });
  }

  if (hook.status === "awaiting_sample" || hook.status === "awaiting_mapping") {
    await admin
      .from("lead_webhooks")
      .update({
        sample_payload: payload,
        status: "awaiting_mapping",
        last_activity_at: now,
      })
      .eq("id", hook.id);
    return NextResponse.json({ received: true, awaiting_mapping: true });
  }

  // status === 'active' — apply the approved mapping.
  const mapping = (hook.field_mapping as Mapping | null) ?? { fields: [] };
  const flat = flatten(payload);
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

  // New-lead status from the team's configured statuses (same resolution
  // as the Facebook lead processor).
  let status = "ליד חדש";
  if (hook.team_id) {
    const { data: statuses } = await admin
      .from("contact_statuses")
      .select("name, system_type")
      .eq("team_id", hook.team_id);
    const rows = (statuses ?? []) as { name: string; system_type: string }[];
    if (rows.length > 0) {
      status =
        rows.find((s) => s.name === "ליד חדש")?.name ??
        rows.find((s) => s.system_type === "start")?.name ??
        "חדש";
    }
  }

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
    utm: { source: "Landing Page Webhook" },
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
    })
    .eq("id", hook.id);

  return NextResponse.json({ received: true, contact_created: true });
}
