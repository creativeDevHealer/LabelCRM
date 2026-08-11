"use server";

import { revalidatePath } from "next/cache";
import { getCurrentActor } from "@/lib/db/current-actor";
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
  signContactDocumentUrl,
  type ContactChildren,
  type ContactTask,
  type ContactProcess,
  type ContactMeeting,
  type ContactActivity,
  type ContactDocument,
} from "@/lib/db/contact-children";

import { billingGateError, billingReadGateError } from "@/lib/billing/access";

const touch = () => revalidatePath("/dashboard/contacts");

const EMPTY_CHILDREN: ContactChildren = {
  tasks: [],
  processes: [],
  linkedProcesses: [],
  meetings: [],
  activities: [],
  documents: [],
};

export async function getContactChildrenAction(
  contactId: string,
): Promise<ContactChildren> {
  const gate = await billingReadGateError();
  if (gate) return EMPTY_CHILDREN;
  return getContactChildren(contactId);
}

export async function createContactTaskAction(
  contactId: string,
  title: string,
  subtitle = "",
): Promise<{ data?: ContactTask; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await createContactTask(contactId, title, subtitle);
  if (!res.error) touch();
  return res;
}

export async function createContactProcessAction(
  contactId: string,
  title: string,
  subtitle = "",
): Promise<{ data?: ContactProcess; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await createContactProcess(contactId, title, subtitle);
  if (!res.error) touch();
  return res;
}

export async function createContactMeetingAction(
  contactId: string,
  title: string,
  detail = "",
): Promise<{ data?: ContactMeeting; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await createContactMeeting(contactId, title, detail);
  if (!res.error) touch();
  return res;
}

/**
 * Author and role are resolved from the SESSION and the client's values are
 * ignored — this is the trust boundary. The drawer used to pass a hardcoded
 * ("אדיר", "מנהל צוות"), which is why every note in "תיעוד ופעילויות" carried
 * that name whoever wrote it.
 */
export async function createContactActivityAction(
  contactId: string,
  body: string,
  occurredAt?: string,
): Promise<{ data?: ContactActivity; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const { author, role } = await getCurrentActor();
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
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updateContactActivity(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deleteContactActivityAction(
  id: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteContactActivity(id);
  if (!res.error) touch();
  return res;
}

export async function uploadContactDocumentAction(
  contactId: string,
  formData: FormData,
): Promise<{ data?: ContactDocument; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "לא נבחר קובץ" };
  }
  // Spec 8 — enforce the file-type allow-list server-side.
  const rejected = serverValidateAttachment(file);
  if (rejected) return { error: rejected };
  const res = await uploadContactDocument(contactId, file);
  if (!res.error) touch();
  return res;
}

/**
 * Spec 8 — server-side allow-list. Inlined (rather than imported
 * from the client-only `lib/allowed-attachments`) so the server
 * action stays "use server" clean. */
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

export async function deleteContactProcessRowAction(
  id: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteContactProcessRow(id);
  if (!res.error) touch();
  return res;
}

export async function deleteContactMeetingRowAction(
  id: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteContactMeetingRow(id);
  if (!res.error) touch();
  return res;
}

export async function deleteContactLinkedProcessRowAction(
  id: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteContactLinkedProcessRow(id);
  if (!res.error) touch();
  return res;
}

export async function deleteContactDocumentRowAction(
  id: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteContactDocumentRow(id);
  if (!res.error) touch();
  return res;
}

/**
 * Spec 8 — return a short-lived signed URL for a contact's uploaded
 * file so the UI can fire the Open or Download actions. The drawer
 * calls this on-click rather than at list time, so URLs aren't
 * embedded in the page HTML and expire quickly if leaked.
 */
export async function signContactDocumentUrlAction(
  id: string,
): Promise<{ url?: string; error?: string }> {
  const gate = await billingReadGateError();
  if (gate) return { error: gate };
  return signContactDocumentUrl(id);
}
