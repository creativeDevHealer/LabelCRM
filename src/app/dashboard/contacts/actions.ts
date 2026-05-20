"use server";

import { revalidatePath } from "next/cache";
import {
  createContact,
  updateContact,
  deleteContacts,
  setContactsStatus,
  type Contact,
  type ContactInput,
  type ContactStatus,
} from "@/lib/db/contacts";

// Each action verifies auth/ownership inside the data layer (RLS + the
// getUserId guard), then revalidates the contacts route so a hard navigation
// or refresh reflects the latest server state.

export async function createContactAction(
  input: ContactInput,
): Promise<{ data?: Contact; error?: string }> {
  const res = await createContact(input);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}

export async function updateContactAction(
  id: string,
  patch: Partial<ContactInput>,
): Promise<{ data?: Contact; error?: string }> {
  const res = await updateContact(id, patch);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}

export async function deleteContactsAction(
  ids: string[],
): Promise<{ error?: string }> {
  const res = await deleteContacts(ids);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}

export async function setContactsStatusAction(
  ids: string[],
  status: ContactStatus,
): Promise<{ error?: string }> {
  const res = await setContactsStatus(ids, status);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}
