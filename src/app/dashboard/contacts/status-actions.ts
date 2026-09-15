"use server";

/**
 * Dev Corrections §6 — contact status management server actions.
 * Thin wrappers over the DAL with the billing gate + revalidation.
 *
 * Spec 8 §9.2 / §10 — rename and delete may also return a `warning`: the
 * status change succeeded, but a follow-up step (renaming it on contacts,
 * carrying it into group rules) did not. The dialog shows it.
 */

import { revalidatePath } from "next/cache";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";
import {
  createContactStatus,
  deleteContactStatus,
  listContactStatuses,
  reorderContactStatuses,
  updateContactStatus,
  type ContactStatusDef,
  type ContactStatusSystemType,
} from "@/lib/db/contact-statuses";

export type { ContactStatusDef, ContactStatusSystemType } from "@/lib/db/contact-statuses";

export async function listContactStatusesAction(): Promise<ContactStatusDef[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  return listContactStatuses();
}

export async function createContactStatusAction(input: {
  name: string;
  systemType?: ContactStatusSystemType;
  color?: string;
  position?: number;
}): Promise<{ data?: ContactStatusDef; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await createContactStatus(input);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}

export async function updateContactStatusAction(
  id: string,
  patch: {
    name?: string;
    systemType?: ContactStatusSystemType;
    color?: string;
    position?: number;
  },
): Promise<{ data?: ContactStatusDef; error?: string; warning?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updateContactStatus(id, patch);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}

export async function deleteContactStatusAction(
  id: string,
): Promise<{ error?: string; warning?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteContactStatus(id);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}

export async function reorderContactStatusesAction(
  orderedIds: string[],
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await reorderContactStatuses(orderedIds);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}
