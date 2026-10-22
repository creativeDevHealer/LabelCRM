import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { checkAbsoluteQuota, requireFeature } from "@/lib/entitlements/server";
import { getCurrentTeamId } from "@/lib/db/teams";
import { trackEventFireAndForget } from "@/lib/analytics/events";
import { moveToRecycleBin } from "@/lib/recycle-bin/server";
import { fetchAllRows, type CountedPage } from "@/lib/db/paged-read";
import { buildStorageObjectKey, UPLOAD_FAILED_MESSAGE } from "@/lib/storage-key";
import type {
  DynamicFieldDef,
  DynamicFieldValue,
  Pipeline,
  PipelineInput,
  PipelineItem,
  PipelineItemActivity,
  PipelineItemAttachment,
  PipelineItemInput,
  PipelineItemPriority,
  PipelineStage,
} from "@/lib/db/pipeline-types";
import { DEFAULT_PIPELINE_STAGES } from "@/lib/db/pipeline-types";

export type {
  DynamicFieldDef,
  DynamicFieldValue,
  Pipeline,
  PipelineInput,
  PipelineItem,
  PipelineItemActivity,
  PipelineItemAttachment,
  PipelineItemInput,
  PipelineItemPriority,
  PipelineStage,
} from "@/lib/db/pipeline-types";

type PipelineRow = {
  id: string;
  name: string;
  description: string | null;
  stages: PipelineStage[] | null;
  field_defs: DynamicFieldDef[] | null;
  position: number;
  created_at: string;
};

type ItemRow = {
  id: string;
  pipeline_id: string;
  title: string;
  description: string | null;
  stage_key: string;
  contact_id: string | null;
  contact_name: string;
  contact_phone: string;
  contact_email: string;
  source: string;
  assignee_id: string | null;
  assignee: string;
  priority: PipelineItemPriority;
  value_amount: number | null;
  deadline: string | null;
  follow_up_at: string | null;
  reminder_at: string | null;
  last_stage_change_at: string;
  position: number;
  custom_fields: Record<string, DynamicFieldValue> | null;
  created_by: string | null;
  created_at: string;
};

type AttachmentRow = {
  id: string;
  item_id: string;
  name: string;
  url: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
};

// Spec 5.3 — `statuses` column dropped from pipelines, `status_key`
// + `last_status_change_at` dropped from pipeline_items. Reads are
// stage-only now.
const PIPELINE_SELECT =
  "id, name, description, stages, field_defs, position, created_at";
export const ITEM_SELECT =
  "id, pipeline_id, title, description, stage_key, contact_id, contact_name, contact_phone, contact_email, source, assignee_id, assignee, priority, value_amount, deadline, follow_up_at, reminder_at, last_stage_change_at, position, custom_fields, created_by, created_at";

function rowToPipeline(r: PipelineRow): Pipeline {
  return {
    id: r.id,
    name: r.name,
    description: r.description ?? "",
    stages: r.stages?.length ? r.stages : DEFAULT_PIPELINE_STAGES,
    fieldDefs: r.field_defs ?? [],
    position: r.position,
    createdAt: r.created_at,
  };
}

export function rowToItem(r: ItemRow): PipelineItem {
  return {
    id: r.id,
    pipelineId: r.pipeline_id,
    title: r.title,
    description: r.description ?? "",
    stageKey: r.stage_key,
    contactId: r.contact_id,
    contactName: r.contact_name,
    contactPhone: r.contact_phone,
    contactEmail: r.contact_email,
    source: r.source,
    assigneeId: r.assignee_id,
    assignee: r.assignee,
    priority: r.priority,
    valueAmount: r.value_amount,
    deadline: r.deadline,
    followUpAt: r.follow_up_at,
    reminderAt: r.reminder_at,
    lastStageChangeAt: r.last_stage_change_at,
    position: r.position,
    customFields: r.custom_fields ?? {},
    createdBy: r.created_by,
    createdAt: r.created_at,
  };
}

function rowToAttachment(r: AttachmentRow): PipelineItemAttachment {
  return {
    id: r.id,
    itemId: r.item_id,
    name: r.name,
    url: r.url,
    mimeType: r.mime_type,
    sizeBytes: r.size_bytes,
    createdAt: r.created_at,
  };
}

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

// ---------------------------------------------------------------------------
// Pipelines
// ---------------------------------------------------------------------------

/**
 * Turn a Postgres error into something a user can act on.
 *
 * A raw `violates foreign key constraint "pipeline_items_assignee_id_fkey"`
 * reached the toast verbatim when the assignee FK still pointed at `contacts`.
 * Even once the schema is right, a constraint message is an internal detail:
 * it names tables and constraints, is untranslated, and tells the person
 * nothing about what to change.
 *
 * Unrecognised errors fall back to a generic Hebrew message rather than the
 * raw text, and the original is logged for whoever is debugging.
 */
function friendlyPipelineError(
  error: { message: string; code?: string } | null,
  fallback: string,
): string {
  if (!error) return fallback;
  console.error("[pipelines]", error.code ?? "", error.message);
  const msg = error.message;
  if (msg.includes("pipeline_items_assignee_id_fkey")) {
    return "המטפל שנבחר אינו קיים ברשימת אנשי הצוות. בחרו איש צוות פעיל ונסו שוב.";
  }
  if (msg.includes("pipeline_items_contact_id_fkey")) {
    return "איש הקשר שנבחר לא נמצא. רעננו את הדף ונסו שוב.";
  }
  if (msg.includes("pipeline_items_pipeline_id_fkey")) {
    return "הפייפליין שנבחר לא נמצא. רעננו את הדף ונסו שוב.";
  }
  // 23503 = foreign_key_violation, 23514 = check_violation.
  if (error.code === "23503" || error.code === "23514") {
    return "אחד הערכים שנבחרו אינו תקין. רעננו את הדף ונסו שוב.";
  }
  return fallback;
}

export async function listPipelines(): Promise<Pipeline[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("pipelines")
    .select(PIPELINE_SELECT)
    .eq("team_id", teamId)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return (data as PipelineRow[]).map(rowToPipeline);
}

export async function ensureDefaultPipeline(): Promise<Pipeline | null> {
  const existing = await listPipelines();
  if (existing.length > 0) return existing[0];
  const res = await createPipeline({});
  return res.data ?? null;
}

export async function createPipeline(
  input: PipelineInput,
): Promise<{ data?: Pipeline; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  // §8.3 — "Projects are not available" on בסיסי. The board itself is gated,
  // not just the items on it: a plan that cannot hold projects should not be
  // able to mint the container either. `ensureDefaultPipeline` therefore
  // returns null on that plan, which is exactly what the page's upgrade state
  // needs to render instead of an empty board.
  const locked = await requireFeature("projects");
  if (locked) return { error: locked.message };

  const teamId = await getCurrentTeamId();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("pipelines")
    .insert({
      user_id: userId,
      team_id: teamId,
      name: input.name ?? "לידים כלליים",
      description: input.description ?? "",
      stages: input.stages ?? DEFAULT_PIPELINE_STAGES,
      field_defs: input.fieldDefs ?? [],
      position: input.position ?? 0,
    })
    .select(PIPELINE_SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "יצירה נכשלה" };
  return { data: rowToPipeline(data as PipelineRow) };
}

export async function updatePipeline(
  id: string,
  patch: Partial<PipelineInput>,
): Promise<{ data?: Pipeline; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.description !== undefined) row.description = patch.description;
  if (patch.stages !== undefined) row.stages = patch.stages;
  if (patch.fieldDefs !== undefined) row.field_defs = patch.fieldDefs;
  if (patch.position !== undefined) row.position = patch.position;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("pipelines")
    .update(row)
    .eq("id", id)
    .select(PIPELINE_SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  return { data: rowToPipeline(data as PipelineRow) };
}

/**
 * Recycle Bin — the whole pipeline (stages config, every project with its
 * timeline, attachments and links) moves to the bin as ONE entry; `binIds`
 * restore it in one go.
 */
export async function deletePipeline(
  id: string,
): Promise<{ error?: string; binIds?: string[] }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const res = await moveToRecycleBin("pipeline", [id]);
  if (res.movedIds.length === 0) return { error: res.error ?? "המחיקה נכשלה" };
  return { binIds: res.binIds };
}

export async function duplicatePipeline(
  id: string,
): Promise<{ data?: Pipeline; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { data: source } = await supabase
    .from("pipelines")
    .select(PIPELINE_SELECT)
    .eq("id", id)
    .single();
  if (!source) return { error: "פייפליין לא נמצא" };
  const src = source as PipelineRow;
  return createPipeline({
    name: `${src.name} (עותק)`,
    description: src.description ?? "",
    stages: src.stages ?? DEFAULT_PIPELINE_STAGES,
    fieldDefs: src.field_defs ?? [],
    position: (src.position ?? 0) + 1,
  });
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

/**
 * Every project (pipeline item) of the current team, board order.
 *
 * Spec 8 §21 — range-paged: one unpaged select is capped at PostgREST's
 * max_rows (1,000 on hosted Supabase), which silently cut a large team's
 * projects short. `id` breaks position/created_at ties so offset paging can't
 * skip or repeat a row. A team under 1,000 rows still pays one request.
 */
export async function listPipelineItems(): Promise<PipelineItem[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  const { rows, error } = await fetchAllRows<ItemRow>(
    (from, to, withCount) =>
      supabase
        .from("pipeline_items")
        .select(ITEM_SELECT, withCount ? { count: "exact" } : undefined)
        .eq("team_id", teamId)
        .order("position", { ascending: true })
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<CountedPage<ItemRow>>,
  );
  if (error) return [];
  return rows.map(rowToItem);
}

/** Spec 8 §21 — the four columns the contacts screen needs from a project:
 *  who it's linked to and what to call it. */
export type ProjectLink = Pick<
  PipelineItem,
  "id" | "pipelineId" | "title" | "contactId"
>;

type ProjectLinkRow = {
  id: string;
  pipeline_id: string;
  title: string;
  contact_id: string | null;
};

/**
 * Spec 8 §21 — the light projection of every project the contacts screen
 * paints with: the "פרויקטים מקושרים" column, its picker, and the kanban
 * card's project count. The page used to load every full project row
 * (descriptions, custom fields, …) for this. Same order and paging as
 * `listPipelineItems`; the full rows load on demand for the drawer.
 */
export async function listProjectLinks(): Promise<ProjectLink[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  const { rows, error } = await fetchAllRows<ProjectLinkRow>(
    (from, to, withCount) =>
      supabase
        .from("pipeline_items")
        .select(
          "id, pipeline_id, title, contact_id",
          withCount ? { count: "exact" } : undefined,
        )
        .eq("team_id", teamId)
        .order("position", { ascending: true })
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<CountedPage<ProjectLinkRow>>,
  );
  if (error) return [];
  return rows.map((r) => ({
    id: r.id,
    pipelineId: r.pipeline_id,
    title: r.title,
    contactId: r.contact_id,
  }));
}

/**
 * Spec 8 §10 — the status a new item starts in: the requested key when this
 * board has it, otherwise the board's FIRST status (the rule the Facebook
 * lead processor follows too). Boards carry their own statuses, so no key —
 * "new_lead" included — is guaranteed to exist on a custom board. An empty
 * `stages` column is the default board (see rowToPipeline).
 */
export function resolveItemStageKey(
  requested: string | null | undefined,
  stages: readonly PipelineStage[] | null | undefined,
): string {
  const list = (stages?.length ? stages : DEFAULT_PIPELINE_STAGES).filter(
    (s) => typeof s?.key === "string" && s.key !== "",
  );
  const key = requested?.trim();
  if (key && list.some((s) => s.key === key)) return key;
  return list[0]?.key ?? DEFAULT_PIPELINE_STAGES[0].key;
}

export async function createPipelineItem(
  input: PipelineItemInput,
): Promise<{ data?: PipelineItem; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  if (!input.pipelineId) return { error: "יש לבחור פייפליין" };

  // §8.3 — "פרויקטים פעילים" is the metered thing (up to 100 on צמיחה). A zero
  // quota comes back as a `feature` denial, so בסיסי gets the upgrade state
  // rather than a "you ran out" message for something it never had.
  const denied = await checkAbsoluteQuota("projects");
  if (denied) return { error: denied.message };

  const supabase = await createClient();
  // The target board's statuses decide where the item starts — callers may
  // send no stage (the assistant with an empty board list, an API client) or
  // one this board doesn't have.
  const { data: board } = await supabase
    .from("pipelines")
    .select("stages")
    .eq("id", input.pipelineId)
    .maybeSingle<{ stages: PipelineStage[] | null }>();
  if (!board) return { error: "הפייפליין לא נמצא" };

  const { data, error } = await supabase
    .from("pipeline_items")
    .insert({
      user_id: userId,
      created_by: userId,
      pipeline_id: input.pipelineId,
      title: input.title ?? "",
      description: input.description ?? "",
      stage_key: resolveItemStageKey(input.stageKey, board.stages),
      contact_id: input.contactId ?? null,
      contact_name: input.contactName ?? "",
      contact_phone: input.contactPhone ?? "",
      contact_email: input.contactEmail ?? "",
      source: input.source ?? "",
      assignee_id: input.assigneeId ?? null,
      assignee: input.assignee ?? "",
      priority: input.priority ?? "בינונית",
      value_amount: input.valueAmount ?? null,
      deadline: input.deadline ?? null,
      follow_up_at: input.followUpAt ?? null,
      reminder_at: input.reminderAt ?? null,
      position: input.position ?? 0,
      custom_fields: input.customFields ?? {},
    })
    .select(ITEM_SELECT)
    .single();
  if (error || !data)
    return { error: friendlyPipelineError(error, "יצירה נכשלה") };
  trackEventFireAndForget({
    type: "pipeline_item_created",
    userId,
    teamId: await getCurrentTeamId(),
    objectType: "pipeline_item",
    objectId: (data as ItemRow).id,
  });
  return { data: rowToItem(data as ItemRow) };
}

export async function updatePipelineItem(
  id: string,
  patch: Partial<PipelineItemInput>,
): Promise<{ data?: PipelineItem; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const row: Record<string, unknown> = {};
  if (patch.pipelineId !== undefined) row.pipeline_id = patch.pipelineId;
  if (patch.title !== undefined) row.title = patch.title;
  if (patch.description !== undefined) row.description = patch.description;
  if (patch.stageKey !== undefined) row.stage_key = patch.stageKey;
  if (patch.contactId !== undefined) row.contact_id = patch.contactId;
  if (patch.contactName !== undefined) row.contact_name = patch.contactName;
  if (patch.contactPhone !== undefined) row.contact_phone = patch.contactPhone;
  if (patch.contactEmail !== undefined) row.contact_email = patch.contactEmail;
  if (patch.source !== undefined) row.source = patch.source;
  if (patch.assigneeId !== undefined) row.assignee_id = patch.assigneeId;
  if (patch.assignee !== undefined) row.assignee = patch.assignee;
  if (patch.priority !== undefined) row.priority = patch.priority;
  if (patch.valueAmount !== undefined) row.value_amount = patch.valueAmount;
  if (patch.deadline !== undefined) row.deadline = patch.deadline;
  if (patch.followUpAt !== undefined) row.follow_up_at = patch.followUpAt;
  if (patch.reminderAt !== undefined) row.reminder_at = patch.reminderAt;
  if (patch.position !== undefined) row.position = patch.position;
  if (patch.customFields !== undefined) row.custom_fields = patch.customFields;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("pipeline_items")
    .update(row)
    .eq("id", id)
    .select(ITEM_SELECT)
    .single();
  if (error || !data)
    return { error: friendlyPipelineError(error, "עדכון נכשל") };
  trackEventFireAndForget({
    type: "pipeline_item_updated",
    userId,
    teamId: await getCurrentTeamId(),
    objectType: "pipeline_item",
    objectId: id,
  });
  return { data: rowToItem(data as ItemRow) };
}

/** Recycle Bin — the project (with its timeline and attachments) moves to
 *  the bin; `binIds` restore it. */
export async function deletePipelineItem(
  id: string,
): Promise<{ error?: string; binIds?: string[] }> {
  return deletePipelineItems([id]);
}

export async function deletePipelineItems(
  ids: string[],
): Promise<{ error?: string; binIds?: string[] }> {
  if (ids.length === 0) return { binIds: [] };
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const res = await moveToRecycleBin("pipeline_item", ids);
  if (res.movedIds.length === 0) return { error: res.error ?? "המחיקה נכשלה" };
  return { binIds: res.binIds };
}

export async function moveItemsToStage(
  ids: string[],
  stageKey: string,
): Promise<{ error?: string }> {
  if (ids.length === 0) return {};
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("pipeline_items")
    .update({ stage_key: stageKey })
    .in("id", ids);
  if (error) return { error: error.message };
  // Dragging a card between stages is the single most common pipeline action,
  // and it never passes through updatePipelineItem — without this the §18
  // pipeline usage numbers would badly under-count.
  trackEventFireAndForget({
    type: "pipeline_item_updated",
    userId,
    teamId: await getCurrentTeamId(),
    objectType: "pipeline_item",
    metadata: { count: ids.length, stageKey },
  });
  return {};
}

// ---------------------------------------------------------------------------
// Activities
// ---------------------------------------------------------------------------

export async function listItemActivities(
  itemId: string,
): Promise<PipelineItemActivity[]> {
  if (!(await crmReadAllowed())) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("pipeline_item_activities")
    .select("id, author, role, body, occurred_at")
    .eq("item_id", itemId)
    .order("occurred_at", { ascending: false });
  if (error || !data) return [];
  return data.map((r) => ({
    id: r.id,
    author: r.author,
    role: r.role,
    body: r.body,
    occurredAt: r.occurred_at,
  }));
}

export async function createItemActivity(
  itemId: string,
  body: string,
  author = "",
  role = "",
  occurredAt?: string,
): Promise<{ data?: PipelineItemActivity; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const row: Record<string, unknown> = {
    user_id: userId,
    item_id: itemId,
    body,
    author,
    role,
  };
  if (occurredAt) row.occurred_at = occurredAt;
  const { data, error } = await supabase
    .from("pipeline_item_activities")
    .insert(row)
    .select("id, author, role, body, occurred_at")
    .single();
  if (error || !data) return { error: error?.message ?? "הוספה נכשלה" };
  return {
    data: {
      id: data.id,
      author: data.author,
      role: data.role,
      body: data.body,
      occurredAt: data.occurred_at,
    },
  };
}

export async function updateItemActivity(
  id: string,
  patch: { body?: string; occurredAt?: string },
): Promise<{ data?: PipelineItemActivity; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const row: Record<string, unknown> = {};
  if (patch.body !== undefined) row.body = patch.body;
  if (patch.occurredAt !== undefined) row.occurred_at = patch.occurredAt;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("pipeline_item_activities")
    .update(row)
    .eq("id", id)
    .select("id, author, role, body, occurred_at")
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  return {
    data: {
      id: data.id,
      author: data.author,
      role: data.role,
      body: data.body,
      occurredAt: data.occurred_at,
    },
  };
}

export async function deleteItemActivity(
  id: string,
): Promise<{ error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("pipeline_item_activities")
    .delete()
    .eq("id", id);
  if (error) return { error: error.message };
  return {};
}

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------

export async function listItemAttachments(
  itemId: string,
): Promise<PipelineItemAttachment[]> {
  if (!(await crmReadAllowed())) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("pipeline_item_attachments")
    .select("id, item_id, name, url, mime_type, size_bytes, created_at")
    .eq("item_id", itemId)
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return (data as AttachmentRow[]).map(rowToAttachment);
}

export async function createItemAttachment(
  itemId: string,
  attachment: {
    name: string;
    url: string;
    mimeType?: string;
    sizeBytes?: number;
  },
): Promise<{ data?: PipelineItemAttachment; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("pipeline_item_attachments")
    .insert({
      user_id: userId,
      item_id: itemId,
      name: attachment.name,
      url: attachment.url,
      mime_type: attachment.mimeType ?? "",
      size_bytes: attachment.sizeBytes ?? 0,
    })
    .select("id, item_id, name, url, mime_type, size_bytes, created_at")
    .single();
  if (error || !data) return { error: error?.message ?? "הוספה נכשלה" };
  return { data: rowToAttachment(data as AttachmentRow) };
}

export async function deleteItemAttachment(
  id: string,
): Promise<{ error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("pipeline_item_attachments")
    .delete()
    .eq("id", id);
  if (error) return { error: error.message };
  return {};
}

/**
 * Upload a file to the pipeline-attachments bucket and return its public URL.
 * Path layout: `<user_id>/<item_id>/<timestamp>_<random>[_<ascii slug>].<ext>`.
 *
 * The key never contains the raw filename — Supabase Storage rejects
 * non-ASCII keys, so a Hebrew filename used to fail here. The original name
 * is stored on the attachment row (`name`) by the caller.
 */
export async function uploadItemAttachmentFile(
  itemId: string,
  fileBuffer: ArrayBuffer,
  filename: string,
  contentType: string,
): Promise<{ url?: string; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const path = buildStorageObjectKey([userId, itemId], filename);
  const { error } = await supabase.storage
    .from("pipeline-attachments")
    .upload(path, fileBuffer, { contentType, upsert: false });
  if (error) {
    console.error("[pipeline-attachments] upload failed", path, error.message);
    return { error: UPLOAD_FAILED_MESSAGE };
  }
  const { data } = supabase.storage
    .from("pipeline-attachments")
    .getPublicUrl(path);
  return { url: data?.publicUrl };
}
