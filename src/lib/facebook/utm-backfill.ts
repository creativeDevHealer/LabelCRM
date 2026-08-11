/**
 * One-off (and re-runnable) backfill: attribution for Facebook-sourced
 * contacts created before the UTM mapping existed.
 *
 * Client feedback (2026-08-11) was "we don't have the UTM". The forward fix is
 * in `lead-processor.ts`, but it only helps leads arriving from now on. Every
 * contact already imported still has `utm = {}` — and the data to reconstruct
 * it is sitting in `facebook_leads.raw_payload`, which stores the full Graph
 * response for every lead we ever processed.
 *
 * Safe to run repeatedly:
 *   - only touches contacts linked from a `facebook_leads` row,
 *   - only fills a contact whose UTM block is EMPTY, so a re-run is a no-op and
 *     a contact whose attribution was set by hand is never overwritten,
 *   - `dryRun` reports exactly what would change without writing.
 *
 * Server-only (service role — this is a cross-tenant maintenance job).
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { buildLeadUtm } from "@/lib/facebook/lead-processor";
import type { FacebookLead } from "@/lib/facebook/client";
import type { ContactUtm } from "@/lib/db/contact-types";

export type BackfillReport = {
  /** facebook_leads rows examined. */
  scanned: number;
  /** Rows whose missing `contact_id` was recovered by matching phone/email
   *  and written back onto the lead. */
  relinked: number;
  /** Contacts whose utm was written (or would be, when dryRun). */
  updated: number;
  /** Contacts that already had attribution — left untouched. */
  alreadySet: number;
  /** Leads whose linked contact no longer exists (deleted since import). */
  orphaned: number;
  /** Leads whose raw_payload is too thin to build anything useful from. */
  unusable: number;
  failures: { contactId: string; error: string }[];
  /** A few worked examples, for eyeballing before committing. */
  samples: { contactId: string; name: string; utm: ContactUtm }[];
};

/** Pull the phone/email out of a stored Graph payload, using the same field
 *  aliases the live processor matches on. */
function leadContactFields(lead: FacebookLead): {
  phone: string;
  email: string;
} {
  const map = new Map<string, string>();
  for (const f of lead.field_data ?? []) {
    map.set(f.name.toLowerCase(), (f.values ?? []).join(", "));
  }
  const pick = (...keys: string[]) => {
    for (const k of keys) {
      const v = map.get(k);
      if (v) return v;
    }
    return "";
  };
  return {
    phone: pick("phone_number", "phone", "טלפון", "פלאפון"),
    email: pick("email", "אימייל", "מייל"),
  };
}

/** The contact this lead produced, for rows whose `contact_id` was lost. */
async function findContactByLeadFields(
  admin: NonNullable<ReturnType<typeof tryCreateAdminClient>>,
  lead: FacebookLead,
  scope: { teamId: string | null; workspaceUserId: string },
): Promise<string | null> {
  const { phone, email } = leadContactFields(lead);
  if (!phone && !email) return null;
  const orParts: string[] = [];
  if (phone) orParts.push(`phone.eq.${phone}`);
  if (email) orParts.push(`email.eq.${email}`);

  let q = admin.from("contacts").select("id");
  q = scope.teamId
    ? q.eq("team_id", scope.teamId)
    : q.eq("user_id", scope.workspaceUserId);
  const { data } = await q.or(orParts.join(",")).limit(1);
  return (data?.[0]?.id as string | undefined) ?? null;
}

/** Nothing worth keeping in this block — same rule the lead processor uses. */
function isEmptyUtm(utm: unknown): boolean {
  if (!utm || typeof utm !== "object") return true;
  return Object.values(utm as Record<string, unknown>).every(
    (v) => v === "" || v === null || v === undefined,
  );
}

export async function backfillFacebookContactUtm(
  opts: { dryRun?: boolean; sampleLimit?: number } = {},
): Promise<BackfillReport> {
  const dryRun = opts.dryRun ?? true;
  const sampleLimit = opts.sampleLimit ?? 5;

  const admin = tryCreateAdminClient();
  if (!admin) throw new Error("SUPABASE_SERVICE_ROLE_KEY not configured");

  const report: BackfillReport = {
    scanned: 0,
    relinked: 0,
    updated: 0,
    alreadySet: 0,
    orphaned: 0,
    unusable: 0,
    failures: [],
    samples: [],
  };

  // form_id → form_name, learned from whichever rows recorded it.
  //
  // The failure path never called fetchFormName, so a partially-failed lead
  // has `form_name: null` — but another lead on the SAME form usually
  // succeeded and stored it. Reusing that avoids a Graph round trip (and a
  // page access token) just to label a form we already know the name of.
  const formNames = new Map<string, string>();
  {
    const { data } = await admin
      .from("facebook_leads")
      .select("form_id, form_name")
      .not("form_name", "is", null);
    for (const r of (data ?? []) as {
      form_id: string | null;
      form_name: string | null;
    }[]) {
      if (r.form_id && r.form_name && !formNames.has(r.form_id)) {
        formNames.set(r.form_id, r.form_name);
      }
    }
  }

  // Paged so this still works once the table is large.
  const PAGE = 500;
  for (let from = 0; ; from += PAGE) {
    // Deliberately NOT filtered to rows with a contact_id. A lead that failed
    // partway (e.g. "no pipeline configured") created its contact and then
    // lost the link, so those rows read as `contact_id: null` while the
    // contact is sitting in the CRM with no attribution — exactly the rows
    // this backfill exists for.
    const { data: leads, error } = await admin
      .from("facebook_leads")
      .select(
        "leadgen_id, contact_id, form_name, raw_payload, team_id, workspace_user_id",
      )
      .order("received_at", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`facebook_leads read failed: ${error.message}`);
    const rows = (leads ?? []) as {
      leadgen_id: string;
      contact_id: string | null;
      form_name: string | null;
      raw_payload: Record<string, unknown> | null;
      team_id: string | null;
      workspace_user_id: string;
    }[];
    if (rows.length === 0) break;

    for (const row of rows) {
      report.scanned++;

      const payload = row.raw_payload as unknown as FacebookLead | null;
      // A `failed` row's payload is `{ error: "..." }` rather than a lead.
      if (!payload || typeof payload !== "object" || !payload.id) {
        report.unusable++;
        continue;
      }

      let contactId = row.contact_id;
      let relinked = false;
      if (!contactId) {
        // Recover the link the same way the processor dedups: phone or email,
        // scoped to the lead's team (or the owner's rows for legacy teamless
        // pages).
        contactId = await findContactByLeadFields(admin, payload, {
          teamId: row.team_id,
          workspaceUserId: row.workspace_user_id,
        });
        if (!contactId) {
          report.orphaned++;
          continue;
        }
        relinked = true;
      }

      const { data: contact } = await admin
        .from("contacts")
        .select("id, full_name, utm")
        .eq("id", contactId)
        .maybeSingle<{ id: string; full_name: string; utm: unknown }>();
      if (!contact) {
        report.orphaned++;
        continue;
      }

      // Repair the audit trail regardless of whether the UTM needs writing —
      // a lead row with no contact link reads as a lost lead.
      if (relinked && !dryRun) {
        await admin
          .from("facebook_leads")
          .update({ contact_id: contact.id })
          .eq("workspace_user_id", row.workspace_user_id)
          .eq("leadgen_id", row.leadgen_id);
      }
      if (relinked) report.relinked++;

      if (!isEmptyUtm(contact.utm)) {
        report.alreadySet++;
        continue;
      }

      const formId = payload.form_id ?? null;
      const formName =
        row.form_name ?? (formId ? (formNames.get(formId) ?? null) : null);
      const utm = buildLeadUtm(payload, formName);
      if (report.samples.length < sampleLimit) {
        report.samples.push({
          contactId: contact.id,
          name: contact.full_name,
          utm,
        });
      }

      if (!dryRun) {
        const { error: updErr } = await admin
          .from("contacts")
          .update({ utm })
          .eq("id", contact.id);
        if (updErr) {
          report.failures.push({ contactId: contact.id, error: updErr.message });
          continue;
        }
      }
      report.updated++;
    }

    if (rows.length < PAGE) break;
  }

  return report;
}
