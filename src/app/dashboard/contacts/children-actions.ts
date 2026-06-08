"use server";

import { revalidatePath } from "next/cache";
import {
  getContactChildren,
  createContactTask,
  createContactProcess,
  createContactMeeting,
  createContactActivity,
  updateContactActivity,
  deleteContactActivity,
  uploadContactDocument,
  deleteContactProcessRow,
  deleteContactMeetingRow,
  deleteContactLinkedProcessRow,
  deleteContactDocumentRow,
  type ContactChildren,
  type ContactTask,
  type ContactProcess,
  type ContactMeeting,
  type ContactActivity,
  type ContactDocument,
} from "@/lib/db/contact-children";

const touch = () => revalidatePath("/dashboard/contacts");

export async function getContactChildrenAction(
  contactId: string,
): Promise<ContactChildren> {
  return getContactChildren(contactId);
}

export async function createContactTaskAction(
  contactId: string,
  title: string,
  subtitle = "",
): Promise<{ data?: ContactTask; error?: string }> {
  const res = await createContactTask(contactId, title, subtitle);
  if (!res.error) touch();
  return res;
}

export async function createContactProcessAction(
  contactId: string,
  title: string,
  subtitle = "",
): Promise<{ data?: ContactProcess; error?: string }> {
  const res = await createContactProcess(contactId, title, subtitle);
  if (!res.error) touch();
  return res;
}

export async function createContactMeetingAction(
  contactId: string,
  title: string,
  detail = "",
): Promise<{ data?: ContactMeeting; error?: string }> {
  const res = await createContactMeeting(contactId, title, detail);
  if (!res.error) touch();
  return res;
}

export async function createContactActivityAction(
  contactId: string,
  body: string,
  author = "",
  role = "",
  occurredAt?: string,
): Promise<{ data?: ContactActivity; error?: string }> {
  const res = await createContactActivity(
    contactId,
    body,
    author,
    role,
    occurredAt,
  );
  if (!res.error) touch();
  return res;
}

export async function updateContactActivityAction(
  id: string,
  patch: { body?: string; occurredAt?: string },
): Promise<{ data?: ContactActivity; error?: string }> {
  const res = await updateContactActivity(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deleteContactActivityAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await deleteContactActivity(id);
  if (!res.error) touch();
  return res;
}

export async function uploadContactDocumentAction(
  contactId: string,
  formData: FormData,
): Promise<{ data?: ContactDocument; error?: string }> {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "לא נבחר קובץ" };
  }
  const res = await uploadContactDocument(contactId, file);
  if (!res.error) touch();
  return res;
}

export async function deleteContactProcessRowAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await deleteContactProcessRow(id);
  if (!res.error) touch();
  return res;
}

export async function deleteContactMeetingRowAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await deleteContactMeetingRow(id);
  if (!res.error) touch();
  return res;
}

export async function deleteContactLinkedProcessRowAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await deleteContactLinkedProcessRow(id);
  if (!res.error) touch();
  return res;
}

export async function deleteContactDocumentRowAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await deleteContactDocumentRow(id);
  if (!res.error) touch();
  return res;
}
