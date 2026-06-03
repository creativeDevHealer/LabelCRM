"use server";

import { revalidatePath } from "next/cache";
import {
  createPipeline,
  updatePipeline,
  deletePipeline,
  duplicatePipeline,
  createPipelineItem,
  updatePipelineItem,
  deletePipelineItem,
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

const touch = () => revalidatePath("/dashboard/pipeline");

// Pipelines ------------------------------------------------------------------

export async function createPipelineAction(
  input: PipelineInput,
): Promise<{ data?: Pipeline; error?: string }> {
  const res = await createPipeline(input);
  if (!res.error) touch();
  return res;
}

export async function updatePipelineAction(
  id: string,
  patch: Partial<PipelineInput>,
): Promise<{ data?: Pipeline; error?: string }> {
  const res = await updatePipeline(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deletePipelineAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await deletePipeline(id);
  if (!res.error) touch();
  return res;
}

export async function duplicatePipelineAction(
  id: string,
): Promise<{ data?: Pipeline; error?: string }> {
  const res = await duplicatePipeline(id);
  if (!res.error) touch();
  return res;
}

// Items ----------------------------------------------------------------------

export async function createPipelineItemAction(
  input: PipelineItemInput,
): Promise<{ data?: PipelineItem; error?: string }> {
  const res = await createPipelineItem(input);
  if (!res.error) touch();
  return res;
}

export async function updatePipelineItemAction(
  id: string,
  patch: Partial<PipelineItemInput>,
): Promise<{ data?: PipelineItem; error?: string }> {
  const res = await updatePipelineItem(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deletePipelineItemAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await deletePipelineItem(id);
  if (!res.error) touch();
  return res;
}

export async function moveItemsToStageAction(
  ids: string[],
  stageKey: string,
): Promise<{ error?: string }> {
  const res = await moveItemsToStage(ids, stageKey);
  if (!res.error) touch();
  return res;
}

// Activities -----------------------------------------------------------------

export async function getItemActivitiesAction(
  itemId: string,
): Promise<PipelineItemActivity[]> {
  return listItemActivities(itemId);
}

export async function createItemActivityAction(
  itemId: string,
  body: string,
  author = "",
  role = "",
  occurredAt?: string,
): Promise<{ data?: PipelineItemActivity; error?: string }> {
  const res = await createItemActivity(itemId, body, author, role, occurredAt);
  if (!res.error) touch();
  return res;
}

export async function updateItemActivityAction(
  id: string,
  patch: { body?: string; occurredAt?: string },
): Promise<{ data?: PipelineItemActivity; error?: string }> {
  const res = await updateItemActivity(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deleteItemActivityAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await deleteItemActivity(id);
  if (!res.error) touch();
  return res;
}

// Attachments ----------------------------------------------------------------

export async function listItemAttachmentsAction(
  itemId: string,
): Promise<PipelineItemAttachment[]> {
  return listItemAttachments(itemId);
}

export async function uploadItemAttachmentAction(
  itemId: string,
  formData: FormData,
): Promise<{ data?: PipelineItemAttachment; error?: string }> {
  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "קובץ לא תקין" };
  const buffer = await file.arrayBuffer();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const up = await uploadItemAttachmentFile(
    itemId,
    buffer,
    file.name,
    file.type || "application/octet-stream",
    stamp,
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
  const res = await deleteItemAttachment(id);
  if (!res.error) touch();
  return res;
}
