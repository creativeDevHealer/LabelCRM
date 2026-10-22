"use server";

import { revalidatePath } from "next/cache";
import { getCurrentActor } from "@/lib/db/current-actor";
import {
  createPipeline,
  ensureDefaultPipeline,
  updatePipeline,
  deletePipeline,
  duplicatePipeline,
  createPipelineItem,
  updatePipelineItem,
  deletePipelineItem,
  deletePipelineItems,
  listPipelineItems,
  moveItemsToStage,
  listItemActivities,
  createItemActivity,
  updateItemActivity,
  deleteItemActivity,
  listItemAttachments,
  createItemAttachment,
  deleteItemAttachment,
  uploadItemAttachmentFile,
  type Pipeline,
  type PipelineInput,
  type PipelineItem,
  type PipelineItemActivity,
  type PipelineItemAttachment,
  type PipelineItemInput,
} from "@/lib/db/pipelines";
import { createClient } from "@/lib/supabase/server";
import { createNotification } from "@/lib/db/notifications";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";

const touch = () => revalidatePath("/dashboard/pipeline");

/**
 * Spec 8 — server-side allow-list for attachment uploads. Mirrors
 * the client-side `lib/allowed-attachments` predicate, but kept
 * inline here so the server action doesn't import a "use client"
 * module (and so a malicious client can't bypass it by skipping the
 * client validator).
 */
function serverValidateAttachment(file: File): string | null {
  const MAX = 25 * 1024 * 1024;
  if (file.size > MAX) return "הקובץ גדול מ-25MB";
  const allowedMimes = new Set([
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/gif",
    "image/webp",
    "image/svg+xml",
    "image/heic",
    "image/heif",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.template",
    "application/vnd.ms-excel.sheet.macroEnabled.12",
    "application/vnd.ms-excel.sheet.binary.macroEnabled.12",
    "text/csv",
  ]);
  if (file.type && allowedMimes.has(file.type)) return null;
  const exts = [
    ".pdf",
    ".jpg",
    ".jpeg",
    ".png",
    ".gif",
    ".webp",
    ".svg",
    ".heic",
    ".heif",
    ".xls",
    ".xlsx",
    ".xlsm",
    ".xlsb",
    ".xltx",
    ".csv",
  ];
  const lowered = file.name.toLowerCase();
  if (exts.some((e) => lowered.endsWith(e))) return null;
  return "סוג הקובץ לא נתמך. ניתן להעלות PDF, תמונות או קבצי Excel.";
}

/** Server-action wrapper around `listPipelineItems`. Used by the
 *  contact drawer to lazy-fetch pipeline items so the section reflects
 *  freshly-created records without needing the parent contacts page
 *  to refetch. */
export async function listPipelineItemsAction(): Promise<PipelineItem[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  try {
    return await listPipelineItems();
  } catch {
    return [];
  }
}

// Pipelines ------------------------------------------------------------------

export async function createPipelineAction(
  input: PipelineInput,
): Promise<{ data?: Pipeline; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await createPipeline(input);
  if (!res.error) touch();
  return res;
}

/**
 * Return the workspace's first pipeline, creating the default one only if none
 * exists.
 *
 * Client feedback (2026-08-11): "פרויקט חדש" did nothing on the first visit and
 * only worked after a refresh. The dialog is gated on a loaded pipeline
 * (`newItemOpen && activePipeline`), so whenever the client had no pipeline in
 * state the button silently did nothing at all.
 *
 * Deliberately idempotent rather than a plain create: the client can be wrong
 * about having no pipeline (a prefetched RSC payload from before the default
 * board existed), and a blind create would give that workspace a second,
 * duplicate board every time someone clicked the button.
 */
export async function ensureDefaultPipelineAction(): Promise<{
  data?: Pipeline;
  error?: string;
}> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const existing = await ensureDefaultPipeline();
  if (!existing) return { error: "יצירת הפרויקט נכשלה" };
  touch();
  return { data: existing };
}

export async function updatePipelineAction(
  id: string,
  patch: Partial<PipelineInput>,
): Promise<{ data?: Pipeline; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updatePipeline(id, patch);
  if (!res.error) touch();
  return res;
}

/** Moves the whole pipeline to the Recycle Bin; `binIds` undo it. */
export async function deletePipelineAction(
  id: string,
): Promise<{ error?: string; binIds?: string[] }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deletePipeline(id);
  if (!res.error) touch();
  return res;
}

export async function duplicatePipelineAction(
  id: string,
): Promise<{ data?: Pipeline; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await duplicatePipeline(id);
  if (!res.error) touch();
  return res;
}

// Items ----------------------------------------------------------------------

export async function createPipelineItemAction(
  input: PipelineItemInput,
): Promise<{ data?: PipelineItem; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await createPipelineItem(input);
  if (!res.error) {
    // Spec 14 — notify the assignee of a brand-new item if they're a
    // mapped team member (silent no-op for free-text assignees).
    if (res.data?.assignee) {
      await notifyAssignee(res.data, "הוקצה לך פרויקט חדש");
    }
    touch();
  }
  return res;
}

/**
 * Spec 14 — look up a pipeline item's assignee (team_members → email
 * → profiles.id → auth.users id) and fan a notification to them.
 * Silent no-op when the assignee isn't a team member.
 */
async function notifyAssignee(
  item: PipelineItem,
  title: string,
): Promise<void> {
  try {
    if (!item.assignee?.trim()) return;
    const supabase = await createClient();
    const { data: member } = await supabase
      .from("team_members")
      .select("email")
      .eq("full_name", item.assignee.trim())
      .maybeSingle();
    if (!member?.email) return;
    const { data: profile } = await supabase
      .from("profiles")
      .select("id")
      .eq("email", member.email)
      .maybeSingle();
    if (!profile?.id) return;
    await createNotification({
      userId: profile.id,
      type: "pipeline.assigned",
      title,
      body: item.title,
      linkUrl: `/dashboard/pipeline?openItem=${item.id}`,
    });
  } catch (err) {
    console.warn("[pipeline:notifyAssignee] fan-out failed:", err);
  }
}

export async function updatePipelineItemAction(
  id: string,
  patch: Partial<PipelineItemInput>,
): Promise<{ data?: PipelineItem; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updatePipelineItem(id, patch);
  if (!res.error) {
    // Spec 14 follow-up — fan notifications on assignee change or
    // stage change (the only "status" axis now per spec 5.3). Both
    // target the assignee of the resulting row; assignment changes
    // also fire the new-owner notification.
    if (res.data) {
      if (patch.assignee !== undefined) {
        await notifyAssignee(res.data, "הוקצה לך פרויקט חדש");
      } else if (patch.stageKey !== undefined && res.data.assignee) {
        await notifyAssignee(
          res.data,
          `סטטוס הפרויקט עודכן: ${res.data.stageKey}`,
        );
      }
    }
    touch();
  }
  return res;
}

/** Moves the project to the Recycle Bin; `binIds` undo it
 *  (`restoreRecycleBinAction`). */
export async function deletePipelineItemAction(
  id: string,
): Promise<{ error?: string; binIds?: string[] }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deletePipelineItem(id);
  if (!res.error) touch();
  return res;
}

/** Bulk form of `deletePipelineItemAction` — one bin move for all ids. */
export async function deletePipelineItemsAction(
  ids: string[],
): Promise<{ error?: string; binIds?: string[] }> {
  if (!Array.isArray(ids)) return { error: "בקשה לא תקינה" };
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deletePipelineItems(ids);
  if (!res.error) touch();
  return res;
}

export async function moveItemsToStageAction(
  ids: string[],
  stageKey: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await moveItemsToStage(ids, stageKey);
  if (!res.error) touch();
  return res;
}

// Activities -----------------------------------------------------------------

export async function getItemActivitiesAction(
  itemId: string,
): Promise<PipelineItemActivity[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  return listItemActivities(itemId);
}

/**
 * Author/role come from the session, not the caller — see
 * `getCurrentActor`. Call sites previously passed a hardcoded role
 * string, so the timeline showed a label that was not the writer's.
 */
export async function createItemActivityAction(
  itemId: string,
  body: string,
  occurredAt?: string,
): Promise<{ data?: PipelineItemActivity; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const { author, role } = await getCurrentActor();
  const res = await createItemActivity(itemId, body, author, role, occurredAt);
  if (!res.error) touch();
  return res;
}

export async function updateItemActivityAction(
  id: string,
  patch: { body?: string; occurredAt?: string },
): Promise<{ data?: PipelineItemActivity; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updateItemActivity(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deleteItemActivityAction(
  id: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteItemActivity(id);
  if (!res.error) touch();
  return res;
}

// Attachments ----------------------------------------------------------------

export async function listItemAttachmentsAction(
  itemId: string,
): Promise<PipelineItemAttachment[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  return listItemAttachments(itemId);
}

export async function uploadItemAttachmentAction(
  itemId: string,
  formData: FormData,
): Promise<{ data?: PipelineItemAttachment; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "קובץ לא תקין" };
  // Spec 8 — server-side enforcement of the allowed-file policy so
  // the system doesn't trust the client-side accept= / validator.
  const rejected = serverValidateAttachment(file);
  if (rejected) return { error: rejected };
  const buffer = await file.arrayBuffer();
  const up = await uploadItemAttachmentFile(
    itemId,
    buffer,
    file.name,
    file.type || "application/octet-stream",
  );
  if (up.error || !up.url) return { error: up.error ?? "העלאה נכשלה" };
  const res = await createItemAttachment(itemId, {
    name: file.name,
    url: up.url,
    mimeType: file.type,
    sizeBytes: file.size,
  });
  if (!res.error) touch();
  return res;
}

export async function deleteItemAttachmentAction(
  id: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteItemAttachment(id);
  if (!res.error) touch();
  return res;
}
