"use server";

import { revalidatePath } from "next/cache";
import {
  createContact,
  createContacts,
  getContact,
  updateContact,
  deleteContacts,
  listContacts,
  listContactStatusRows,
  setContactsStatus,
  type Contact,
  type ContactInput,
  type ContactStatus,
} from "@/lib/db/contacts";
import { importedRowToContactInput } from "@/lib/db/contact-types";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";

/** All team contacts — client-callable (e.g. the task drawer's linked-contact
 *  picker when opened outside the contacts/tasks pages, like the assistant). */
export async function listContactsAction(): Promise<Contact[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  return listContacts();
}

/**
 * Spec 8 §21 — id + current status of the contacts carrying any of
 * `statuses`. After a status rename whose contact cascade only partly landed,
 * the contacts table re-syncs just those rows from this instead of reloading.
 */
export async function listContactStatusRowsAction(
  statuses: string[],
): Promise<{ id: string; status: string }[]> {
  const gate = await billingReadGateError();
  if (gate || !Array.isArray(statuses)) return [];
  const names = statuses
    .filter((s): s is string => typeof s === "string" && s.length <= 200)
    .slice(0, 20);
  return listContactStatusRows(names);
}

/** One contact — QA 31/08 §20, for the WhatsApp header's "open contact"
 *  action, which knows an id and needs the full record to fill the drawer. */
export async function getContactAction(id: string): Promise<Contact | null> {
  const gate = await billingReadGateError();
  if (gate) return null;
  return getContact(id);
}

// Each action verifies auth/ownership inside the data layer (RLS + the
// getUserId guard), then revalidates the contacts route so a hard navigation
// or refresh reflects the latest server state.

export async function createContactAction(
  input: ContactInput,
): Promise<{ data?: Contact; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await createContact(input);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}

/**
 * Bulk-import contacts from parsed spreadsheet rows. `rows` are keyed by
 * contact column key (as produced by the import dialog's column mapping).
 * Rows with no identifying value are skipped. Returns how many were created
 * and how many were skipped so the dialog can report a summary — plus a
 * `notice` when rows carried a status the team doesn't have (Spec 8 §10:
 * they land in the new-lead status, and the user is told so).
 */
export async function importContactsAction(
  rows: Record<string, string>[],
  customFields: { id: string }[] = [],
): Promise<{
  created: number;
  skipped: number;
  unknownStatuses?: number;
  notice?: string;
  error?: string;
}> {
  const gate = await billingGateError();
  if (gate) return { created: 0, skipped: 0, error: gate };
  const inputs = rows
    .map((r) => importedRowToContactInput(r, customFields))
    .filter((c): c is NonNullable<typeof c> => c !== null);
  const skipped = rows.length - inputs.length;

  if (inputs.length === 0) {
    return { created: 0, skipped, error: "לא נמצאו שורות תקינות לייבוא" };
  }

  const res = await createContacts(inputs);
  if (res.error) return { created: 0, skipped, error: res.error };
  revalidatePath("/dashboard/contacts");
  const unknown = res.unknownStatuses ?? 0;
  return {
    created: res.created,
    skipped,
    unknownStatuses: unknown,
    notice: unknownStatusNotice(unknown, res.defaultStatus),
  };
}

/** Summary line for rows whose status matched none of the team's. */
function unknownStatusNotice(
  count: number,
  defaultStatus: string | undefined,
): string | undefined {
  if (count <= 0 || !defaultStatus) return undefined;
  return count === 1
    ? `שורה אחת עם סטטוס לא מוכר נקלטה בסטטוס "${defaultStatus}"`
    : `${count} שורות עם סטטוס לא מוכר נקלטו בסטטוס "${defaultStatus}"`;
}

export async function updateContactAction(
  id: string,
  patch: Partial<ContactInput>,
): Promise<{ data?: Contact; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updateContact(id, patch);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}

/** Moves the contacts to the Recycle Bin; `binIds` undo it
 *  (`restoreRecycleBinAction`). */
export async function deleteContactsAction(
  ids: string[],
): Promise<{ error?: string; binIds?: string[] }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteContacts(ids);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}

export async function setContactsStatusAction(
  ids: string[],
  status: ContactStatus,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await setContactsStatus(ids, status);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}
