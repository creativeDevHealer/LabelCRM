"use server";

/**
 * Contact-group (segment) server actions — CRUD, static membership, and
 * group→recipients resolution shared by the Contacts page and the Broadcast
 * recipient step.
 */

import { revalidatePath } from "next/cache";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";
import {
  addContactsToGroup,
  createContactGroup,
  deleteContactGroup,
  getContactGroupMemberships,
  listContactGroups,
  listPickerContacts,
  removeContactsFromGroup,
  resolveGroupContacts,
  setGroupMembers,
  updateContactGroup,
} from "@/lib/db/contact-groups";
import type {
  ContactGroup,
  ContactGroupFilter,
  ContactGroupKind,
  PickerContact,
} from "@/lib/db/contact-groups-types";
import {
  listContactStatuses,
  type ContactStatusDef,
} from "@/lib/db/contact-statuses";

export async function listContactGroupsAction(): Promise<ContactGroup[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  return listContactGroups();
}

/** Statuses configured for the team — the dynamic-filter status options. */
export async function listContactStatusesAction(): Promise<ContactStatusDef[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  return listContactStatuses();
}

export async function getContactGroupMembershipsAction(): Promise<
  Record<string, string[]>
> {
  const gate = await billingReadGateError();
  if (gate) return {};
  return getContactGroupMemberships();
}

/** Spec 8 §9.3 — light contact list for the group member picker when the
 *  host screen hasn't already loaded one. */
export async function listGroupPickerContactsAction(): Promise<PickerContact[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  return listPickerContacts();
}

export async function createContactGroupAction(input: {
  name: string;
  kind: ContactGroupKind;
  color?: string;
  filter?: ContactGroupFilter;
}): Promise<{ data?: ContactGroup; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await createContactGroup(input);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}

export async function updateContactGroupAction(
  id: string,
  patch: {
    name?: string;
    color?: string;
    filter?: ContactGroupFilter;
    position?: number;
  },
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updateContactGroup(id, patch);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}

export async function deleteContactGroupAction(
  id: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteContactGroup(id);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}

export async function addContactsToGroupAction(
  groupId: string,
  contactIds: string[],
): Promise<{ error?: string; added?: number }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await addContactsToGroup(groupId, contactIds);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}

export async function removeContactsFromGroupAction(
  groupId: string,
  contactIds: string[],
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await removeContactsFromGroup(groupId, contactIds);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}

export async function setGroupMembersAction(
  groupId: string,
  contactIds: string[],
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await setGroupMembers(groupId, contactIds);
  if (!res.error) revalidatePath("/dashboard/contacts");
  return res;
}

/** Resolve a whole group to its current members (light shape) — the group
 *  manager's member list, and the broadcast step's group lookup. */
export async function resolveGroupContactsAction(
  groupId: string,
): Promise<PickerContact[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  return resolveGroupContacts(groupId);
}
