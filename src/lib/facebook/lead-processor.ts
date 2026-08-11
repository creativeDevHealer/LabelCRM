/**
 * Facebook Lead Forms — lead → contact + pipeline item automation.
 *
 * Flow when a webhook fires:
 *   1. Look up the page_id across all workspaces' `facebook_pages`.
 *      Multiple workspaces could theoretically share the same page;
 *      we process for each.
 *   2. For each owning workspace:
 *      a) Insert a `facebook_leads` row (idempotency via unique
 *         (workspace_user_id, leadgen_id)). If the row already exists
 *         and status='processed', skip — Meta is redelivering.
 *      b) Fetch the lead data from Graph API using the page token.
 *      c) Map FB form fields to CRM fields (name, phone, email).
 *      d) Look up existing contact by phone OR email.
 *      e) Create or update contact.
 *      f) Create pipeline item in stage_key='new_lead' on the first
 *         pipeline.
 *      g) Update the facebook_leads row with the linked contact +
 *         pipeline_item ids and status='processed'.
 *      h) Fire a notification to the workspace user.
 *
 * Uses the service-role Supabase client because the webhook isn't
 * authenticated as any user — we have to look up the workspace by
 * page_id ourselves and then act on its behalf.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import {
  fetchFormName,
  fetchLeadData,
  type FacebookLead,
} from "@/lib/facebook/client";
import { resolveContactUtm, type ContactUtm } from "@/lib/db/contact-types";

/**
 * Map a Facebook lead onto the contact's UTM/attribution block.
 *
 * Client feedback (2026-08-11): leads arrived with an empty `utm` even though
 * the campaign, ad set and creative were all present on the Graph response.
 * The processor was putting those ids into the PIPELINE ITEM's custom_fields
 * and into a free-text `source` label, but never onto the contact — so the
 * contact list and every UTM filter/column showed nothing.
 *
 * Names are preferred over ids throughout: `utm` is read by humans in the
 * contacts table, where "Test - Evo | Leads | Audiences 6.5.25" is useful and
 * "120221413560870680" is not. The ids stay on the pipeline item and in
 * `facebook_leads.raw_payload` for anyone who needs to reconcile with Ads
 * Manager.
 *
 * Exported for tests — it is pure, and the mapping is the part worth pinning.
 */
export function buildLeadUtm(
  lead: FacebookLead,
  formName: string | null,
): ContactUtm {
  // Goes through the shared resolver so "Facebook" is defined in exactly one
  // place alongside the other origins, and every key is present.
  return resolveContactUtm("facebook", {
    // An organic (non-paid) lead form submission has no campaign at all, so
    // the medium distinguishes the two rather than being a fixed string.
    source: lead.campaign_name ?? "",
    medium: lead.is_organic ? "organic" : lead.campaign_id ? "paid" : "",
    adset: lead.adset_name ?? "",
    ad: lead.ad_name ?? "",
    // Graph exposes no creative name separate from the ad, and putting the ad
    // id here would just repeat an unreadable number.
    formName: formName ?? "",
    leadId: lead.id,
    // Lead forms are filled inside Facebook — there is no landing page.
  });
}

/** True when the UTM block carries nothing worth keeping — used to decide
 *  whether an already-existing contact should be enriched. */
function isUtmEmpty(utm: unknown): boolean {
  if (!utm || typeof utm !== "object") return true;
  return Object.values(utm as Record<string, unknown>).every(
    (v) => v === "" || v === null || v === undefined,
  );
}

export async function processLeadgenChange(opts: {
  leadgenId: string;
  pageId: string;
  formId?: string;
  adId?: string;
  createdTime: string;
}): Promise<void> {
  const admin = tryCreateAdminClient();
  if (!admin) {
     
    console.error(
      "[fb-lead-processor] SUPABASE_SERVICE_ROLE_KEY not configured — cannot process leads",
    );
    return;
  }

  // 1. Find every workspace that owns this page.
  const { data: pageRows, error: pageErr } = await admin
    .from("facebook_pages")
    .select(
      "workspace_user_id, team_id, page_access_token, page_name, selected_form_ids",
    )
    .eq("page_id", opts.pageId)
    .eq("is_subscribed", true);
  if (pageErr) {
    console.error(
      `[fb-lead-processor] page lookup failed for page ${opts.pageId}:`,
      pageErr.message,
    );
    return;
  }
  if (!pageRows || pageRows.length === 0) {
    // Meta delivered a lead for a page nobody has subscribed on our side.
    // Silently returning here is what made a reset is_subscribed toggle
    // impossible to diagnose — the lead vanished with no row and no log.
    console.warn(
      `[fb-lead-processor] dropping lead ${opts.leadgenId}: no subscribed facebook_pages row for page ${opts.pageId}`,
    );
    return;
  }

  for (const page of pageRows) {
    // Form filter — `selected_form_ids` null means "sync ALL forms"
    // (legacy default); an array means only those forms. Skipped leads
    // are recorded nowhere: we bail before any facebook_leads write.
    const selectedFormIds = Array.isArray(page.selected_form_ids)
      ? (page.selected_form_ids as unknown[]).map((v) => String(v))
      : null;
    if (
      selectedFormIds &&
      opts.formId &&
      !selectedFormIds.includes(opts.formId)
    ) {
      console.info(
        `[fb-lead-processor] skipping lead ${opts.leadgenId}: form ${opts.formId} not in the selection for page ${opts.pageId}`,
      );
      continue;
    }

    // Leads target the team selected when the page was connected. Pages
    // connected before team targeting existed have team_id = null — the
    // DB fill_team_id trigger falls back to the owner's personal team.
    await processForWorkspace(admin, {
      workspaceUserId: page.workspace_user_id as string,
      teamId: (page.team_id as string | null) ?? null,
      pageAccessToken: page.page_access_token as string,
      pageId: opts.pageId,
      pageName: page.page_name as string,
      leadgenId: opts.leadgenId,
      formId: opts.formId,
      adId: opts.adId,
      selectedFormIds,
    });
  }
}

/**
 * Resolve the status string a NEW Facebook-lead contact should get,
 * from the team's configurable `contact_statuses` (§10 "New Lead
 * Synchronization"): prefer a status literally named 'ליד חדש', else
 * the one tagged system_type='start', else the team's first status.
 *
 * Every branch must return a status the team actually has configured.
 * The fallbacks previously returned the literal 'ליד חדש' for teamless
 * pages and unseeded teams — a string no team is seeded with, and one
 * the (now-dropped) contacts_status_check constraint rejected outright,
 * so those inserts failed and the lead was lost. 'חדש' is the seeded
 * `start` status name and the column default, making it the only safe
 * last resort.
 */
const FALLBACK_NEW_LEAD_STATUS = "חדש";

async function resolveNewLeadStatus(
  admin: NonNullable<ReturnType<typeof tryCreateAdminClient>>,
  teamId: string | null,
): Promise<string> {
  if (!teamId) return FALLBACK_NEW_LEAD_STATUS;
  const { data } = await admin
    .from("contact_statuses")
    .select("name, system_type")
    .eq("team_id", teamId)
    .order("position", { ascending: true });
  const rows = (data ?? []) as { name: string; system_type: string }[];
  if (rows.length === 0) return FALLBACK_NEW_LEAD_STATUS;
  const named = rows.find((s) => s.name === "ליד חדש");
  if (named) return named.name;
  const start = rows.find((s) => s.system_type === "start");
  if (start) return start.name;
  // A team that deleted its 'start' status still has *some* first column;
  // land the lead there rather than on a name it never configured.
  return rows[0].name;
}

async function processForWorkspace(
  admin: NonNullable<ReturnType<typeof tryCreateAdminClient>>,
  opts: {
    workspaceUserId: string;
    teamId: string | null;
    pageAccessToken: string;
    pageId: string;
    pageName: string;
    leadgenId: string;
    formId?: string;
    adId?: string;
    /** Non-null = only these form ids sync (null = all forms). */
    selectedFormIds: string[] | null;
  },
): Promise<void> {
  // 2a. Idempotency check — insert with ON CONFLICT DO NOTHING via
  // upsert with ignoreDuplicates.
  const { data: existing } = await admin
    .from("facebook_leads")
    .select("id, status")
    .eq("workspace_user_id", opts.workspaceUserId)
    .eq("leadgen_id", opts.leadgenId)
    .maybeSingle();
  if (existing && existing.status === "processed") {
    return; // already done
  }

  // 2b. Fetch the full lead via Graph API.
  let lead: FacebookLead;
  try {
    lead = await fetchLeadData({
      leadgenId: opts.leadgenId,
      pageAccessToken: opts.pageAccessToken,
    });
  } catch (err) {
    console.error(
      `[fb-lead-processor] Graph fetch failed for lead ${opts.leadgenId} on page ${opts.pageId}:`,
      err,
    );
    await admin
      .from("facebook_leads")
      .upsert(
        {
          workspace_user_id: opts.workspaceUserId,
          team_id: opts.teamId,
          leadgen_id: opts.leadgenId,
          page_id: opts.pageId,
          form_id: opts.formId ?? null,
          ad_id: opts.adId ?? null,
          status: "failed",
          error: String(err),
          raw_payload: { leadgen_id: opts.leadgenId, error: String(err) },
        },
        { onConflict: "workspace_user_id,leadgen_id" },
      );
    return;
  }

  // Form filter, second pass — webhook payloads occasionally omit the
  // form id, so re-check against the authoritative id on the fetched
  // lead. Bail BEFORE any facebook_leads write: skipped leads must
  // leave no trace (not even an idempotency row).
  if (
    opts.selectedFormIds &&
    lead.form_id &&
    !opts.selectedFormIds.includes(lead.form_id)
  ) {
    console.info(
      `[fb-lead-processor] skipping lead ${opts.leadgenId}: form ${lead.form_id} not in the selection for page ${opts.pageId}`,
    );
    return;
  }

  // 2c. Map FB form fields to CRM fields. FB delivers field_data
  // as [{name, values: [...]}]. Field names vary per form; we
  // match common ones case-insensitively.
  const fieldMap = new Map<string, string>();
  for (const f of lead.field_data ?? []) {
    fieldMap.set(f.name.toLowerCase(), (f.values ?? []).join(", "));
  }
  const pick = (...keys: string[]) => {
    for (const k of keys) {
      const v = fieldMap.get(k);
      if (v) return v;
    }
    return "";
  };
  const fullName =
    pick("full_name", "full name", "name", "שם מלא", "שם") ||
    [pick("first_name", "first name"), pick("last_name", "last name")]
      .filter(Boolean)
      .join(" ")
      .trim() ||
    "ליד מפייסבוק";
  const phone = pick("phone_number", "phone", "טלפון", "פלאפון");
  const email = pick("email", "אימייל", "מייל");
  const city = pick("city", "עיר");
  const note = lead.field_data
    .map((f) => `${f.name}: ${(f.values ?? []).join(", ")}`)
    .join("\n");

  // Resolve the lead form's display name (best-effort) for the audit row.
  const formId = lead.form_id ?? opts.formId ?? null;
  const formName = formId
    ? await fetchFormName({
        formId,
        pageAccessToken: opts.pageAccessToken,
      })
    : null;

  // Attribution for the contact — campaign / ad set / creative / form.
  const utm = buildLeadUtm(lead, formName);

  // 2d. Look up existing contact by phone OR email.
  let contactId: string | null = null;
  if (phone || email) {
    const orParts: string[] = [];
    if (phone) orParts.push(`phone.eq.${phone}`);
    if (email) orParts.push(`email.eq.${email}`);
    // Dedup within the target team (falls back to the owner's rows for
    // legacy pages with no team).
    let dedupQuery = admin.from("contacts").select("id, utm");
    dedupQuery = opts.teamId
      ? dedupQuery.eq("team_id", opts.teamId)
      : dedupQuery.eq("user_id", opts.workspaceUserId);
    const { data: existingContacts } = await dedupQuery
      .or(orParts.join(","))
      .limit(1);
    if (existingContacts && existingContacts.length > 0) {
      contactId = existingContacts[0].id as string;
      // Backfill attribution onto a contact that has none — every lead
      // imported before this mapping existed has an empty `utm`, and a
      // returning lead is the only chance to fill it in. An existing block is
      // left alone: first-touch attribution is the more useful of the two, and
      // silently rewriting it would destroy reporting history.
      if (isUtmEmpty(existingContacts[0].utm)) {
        await admin.from("contacts").update({ utm }).eq("id", contactId);
      }
    }
  }

  // 2e. Create new contact if none found. The status comes from the
  // team's configurable contact_statuses ('ליד חדש' → 'start' → 'חדש')
  // so new FB leads land in whatever "new lead" column the team set up.
  if (!contactId) {
    const newLeadStatus = await resolveNewLeadStatus(admin, opts.teamId);
    const { data: newContact, error: contactErr } = await admin
      .from("contacts")
      .insert({
        user_id: opts.workspaceUserId,
        team_id: opts.teamId,
        full_name: fullName,
        company: "",
        // Must be one of the values allowed by the contacts_type_check
        // constraint ('ליד','לקוח','ספק','קולגה','צוות'). A FB lead-form
        // submission is, by definition, a lead.
        type: "ליד",
        email,
        phone,
        status: newLeadStatus,
        linked_processes: "",
        custom_fields: { city },
        // Client feedback — campaign / ad set / creative / form name, so the
        // contact list and its UTM columns show where the lead came from.
        utm,
      })
      .select("id")
      .single();
    if (contactErr || !newContact) {
      await markLeadFailed(admin, opts, lead, `contact insert: ${contactErr?.message}`);
      return;
    }
    contactId = newContact.id as string;
  }

  // 2f. Find a pipeline + create the "new lead" item — in the target team.
  let pipelineQuery = admin.from("pipelines").select("id, stages");
  pipelineQuery = opts.teamId
    ? pipelineQuery.eq("team_id", opts.teamId)
    : pipelineQuery.eq("user_id", opts.workspaceUserId);
  const { data: pipelines } = await pipelineQuery
    .order("position", { ascending: true })
    .limit(1);
  const pipeline = pipelines?.[0];
  if (!pipeline) {
    // The CONTACT already exists at this point — losing the pipeline item is
    // a partial failure, not a total one. Recording the contact id makes that
    // visible instead of leaving a `failed` row with no link, which reads as
    // "the lead vanished". Status stays `failed` so the next backfill retries
    // and creates the item once a pipeline exists; dedup stops it creating a
    // second contact.
    await markLeadFailed(admin, opts, lead, "no pipeline configured", contactId);
    return;
  }
  const stages = (pipeline.stages ?? []) as Array<{
    key: string;
    type?: string;
  }>;
  // Prefer the stage explicitly tagged type='start' (lifecycle), else
  // a key matching 'new_lead' / 'new', else the first stage.
  const newStage =
    stages.find((s) => s.type === "start") ??
    stages.find((s) => s.key === "new_lead") ??
    stages.find((s) => s.key === "new") ??
    stages[0];

  const sourceLabel = [
    "Facebook",
    opts.pageName ? `(${opts.pageName})` : "",
    lead.campaign_name ? `· ${lead.campaign_name}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const { data: newItem, error: itemErr } = await admin
    .from("pipeline_items")
    .insert({
      user_id: opts.workspaceUserId,
      team_id: opts.teamId,
      created_by: opts.workspaceUserId,
      pipeline_id: pipeline.id,
      title: fullName,
      description: note,
      stage_key: newStage?.key ?? "new_lead",
      contact_id: contactId,
      contact_name: fullName,
      contact_phone: phone,
      contact_email: email,
      source: sourceLabel,
      assignee_id: null,
      assignee: "",
      priority: "בינונית",
      position: 0,
      custom_fields: {
        fb_lead_id: lead.id,
        fb_form_id: lead.form_id,
        fb_ad_id: lead.ad_id,
        fb_campaign_id: lead.campaign_id,
      },
    })
    .select("id")
    .single();
  if (itemErr || !newItem) {
    await markLeadFailed(admin, opts, lead, `item insert: ${itemErr?.message}`);
    return;
  }
  const pipelineItemId = newItem.id as string;

  // 2g. Persist the success.
  await admin
    .from("facebook_leads")
    .upsert(
      {
        workspace_user_id: opts.workspaceUserId,
        team_id: opts.teamId,
        leadgen_id: opts.leadgenId,
        page_id: opts.pageId,
        form_id: formId,
        form_name: formName,
        ad_id: lead.ad_id ?? opts.adId ?? null,
        campaign_id: lead.campaign_id ?? null,
        raw_payload: lead as unknown as Record<string, unknown>,
        contact_id: contactId,
        pipeline_item_id: pipelineItemId,
        status: "processed",
        processed_at: new Date().toISOString(),
      },
      { onConflict: "workspace_user_id,leadgen_id" },
    );

  // 2h. Notification — best-effort.
  try {
    await admin.from("notifications").insert({
      user_id: opts.workspaceUserId,
      type: "new_opportunity",
      title: "ליד חדש מפייסבוק",
      body: fullName + (sourceLabel ? ` · ${sourceLabel}` : ""),
      link_url: `/dashboard/pipeline?openItem=${pipelineItemId}`,
    });
  } catch {
    /* notifications table optional / RLS may vary — non-fatal */
  }
}

async function markLeadFailed(
  admin: NonNullable<ReturnType<typeof tryCreateAdminClient>>,
  opts: {
    workspaceUserId: string;
    teamId: string | null;
    leadgenId: string;
    pageId: string;
    formId?: string;
    adId?: string;
  },
  lead: FacebookLead | null,
  errMsg: string,
  /** Set when the contact was created before the failure — keeps a partial
   *  success traceable rather than looking like a lost lead. */
  contactId: string | null = null,
): Promise<void> {
  // The facebook_leads row has no UI surface, so without this log a failed
  // import is invisible outside a manual SQL query.
  console.error(
    `[fb-lead-processor] lead ${opts.leadgenId} on page ${opts.pageId} failed: ${errMsg}`,
  );
  await admin
    .from("facebook_leads")
    .upsert(
      {
        workspace_user_id: opts.workspaceUserId,
        team_id: opts.teamId,
        leadgen_id: opts.leadgenId,
        page_id: opts.pageId,
        form_id: lead?.form_id ?? opts.formId ?? null,
        ad_id: lead?.ad_id ?? opts.adId ?? null,
        campaign_id: lead?.campaign_id ?? null,
        raw_payload: lead
          ? (lead as unknown as Record<string, unknown>)
          : { error: errMsg },
        contact_id: contactId,
        status: "failed",
        error: errMsg,
      },
      { onConflict: "workspace_user_id,leadgen_id" },
    );
}
