import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { getCurrentTeamId } from "@/lib/db/teams";
import { listContacts, type Contact } from "@/lib/db/contacts";
import {
  contactMatchesFilter,
  normalizeGroupFilter as normFilter,
  type ContactGroup,
  type ContactGroupFilter,
  type ContactGroupKind,
} from "@/lib/db/contact-groups-types";

/**
 * Contact groups / segments — reusable recipient groups for broadcasts.
 *
 *   static  — explicit hand-curated membership (contact_group_members rows).
 *   dynamic — a saved rule over contact type/status, resolved at read time.
 *
 * Both resolve to a concrete contact list via `resolveGroupContacts`, which
 * the broadcast recipient step materializes into a recipients snapshot.
 */

export type {
  ContactGroup,
  ContactGroupFilter,
  ContactGroupKind,
} from "@/lib/db/contact-groups-types";
export { contactMatchesFilter } from "@/lib/db/contact-groups-types";

type Row = {
  id: string;
  name: string;
  kind: ContactGroupKind;
  color: string;
  filter: ContactGroupFilter | null;
  position: number;
};

const SELECT = "id, name, kind, color, filter, position";

function rowTo(r: Row, memberCount: number): ContactGroup {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    color: r.color,
    filter: normFilter(r.filter),
    position: r.position,
    memberCount,
  };
}

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

/** All groups for the current team with resolved member counts, ordered. */
export async function listContactGroups(): Promise<ContactGroup[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("contact_groups")
    .select(SELECT)
    .eq("team_id", teamId)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  const rows = data as Row[];

  // Static member counts in one round trip.
  const { data: memberRows } = await supabase
    .from("contact_group_members")
    .select("group_id")
    .eq("team_id", teamId);
  const staticCounts = new Map<string, number>();
  for (const m of (memberRows ?? []) as { group_id: string }[]) {
    staticCounts.set(m.group_id, (staticCounts.get(m.group_id) ?? 0) + 1);
  }

  // Dynamic counts need the contacts; load once and count in memory (the
  // group manager isn't a hot path and contact volumes are modest).
  const hasDynamic = rows.some((r) => r.kind === "dynamic");
  const contacts = hasDynamic ? await listContacts() : [];

  return rows.map((r) => {
    if (r.kind === "dynamic") {
      const f = normFilter(r.filter);
      const count = contacts.filter((c) => contactMatchesFilter(c, f)).length;
      return rowTo(r, count);
    }
    return rowTo(r, staticCounts.get(r.id) ?? 0);
  });
}

export async function createContactGroup(input: {
  name: string;
  kind: ContactGroupKind;
  color?: string;
  filter?: ContactGroupFilter;
}): Promise<{ data?: ContactGroup; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const teamId = await getCurrentTeamId();
  const name = input.name.trim();
  if (!name) return { error: "יש להזין שם קבוצה" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contact_groups")
    .insert({
      user_id: userId,
      team_id: teamId,
      name,
      kind: input.kind,
      color: input.color ?? "",
      filter: input.kind === "dynamic" ? normFilter(input.filter) : {},
      position: 99,
    })
    .select(SELECT)
    .single();
  if (error || !data) {
    const msg = error?.message ?? "יצירת קבוצה נכשלה";
    return { error: msg.includes("duplicate") ? "קבוצה בשם הזה כבר קיימת" : msg };
  }
  return { data: rowTo(data as Row, 0) };
}

export async function updateContactGroup(
  id: string,
  patch: {
    name?: string;
    color?: string;
    filter?: ContactGroupFilter;
    position?: number;
  },
): Promise<{ error?: string }> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name.trim();
  if (patch.color !== undefined) row.color = patch.color;
  if (patch.filter !== undefined) row.filter = normFilter(patch.filter);
  if (patch.position !== undefined) row.position = patch.position;
  if (Object.keys(row).length === 0) return {};
  const { error } = await supabase
    .from("contact_groups")
    .update(row)
    .eq("id", id)
    .eq("team_id", teamId);
  if (error) {
    return {
      error: error.message.includes("duplicate")
        ? "קבוצה בשם הזה כבר קיימת"
        : error.message,
    };
  }
  return {};
}

export async function deleteContactGroup(id: string): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { error } = await supabase.from("contact_groups").delete().eq("id", id);
  if (error) return { error: error.message };
  return {};
}

/** Add contacts to a static group (idempotent — existing rows are ignored). */
export async function addContactsToGroup(
  groupId: string,
  contactIds: string[],
): Promise<{ error?: string; added?: number }> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return { error: "לא מחובר" };
  const ids = [...new Set(contactIds)].filter(Boolean);
  if (!ids.length) return { added: 0 };
  const supabase = await createClient();
  const rows = ids.map((contact_id) => ({
    group_id: groupId,
    contact_id,
    team_id: teamId,
  }));
  const { error, count } = await supabase
    .from("contact_group_members")
    .upsert(rows, { onConflict: "group_id,contact_id", ignoreDuplicates: true, count: "exact" });
  if (error) return { error: error.message };
  return { added: count ?? ids.length };
}

export async function removeContactsFromGroup(
  groupId: string,
  contactIds: string[],
): Promise<{ error?: string }> {
  const ids = [...new Set(contactIds)].filter(Boolean);
  if (!ids.length) return {};
  const supabase = await createClient();
  const { error } = await supabase
    .from("contact_group_members")
    .delete()
    .eq("group_id", groupId)
    .in("contact_id", ids);
  if (error) return { error: error.message };
  return {};
}

/** Replace a static group's entire membership with `contactIds`. */
export async function setGroupMembers(
  groupId: string,
  contactIds: string[],
): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { error: delErr } = await supabase
    .from("contact_group_members")
    .delete()
    .eq("group_id", groupId);
  if (delErr) return { error: delErr.message };
  return addContactsToGroup(groupId, contactIds);
}

/** Resolve a group to the concrete contacts it currently contains. */
export async function resolveGroupContacts(groupId: string): Promise<Contact[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();

  const { data: group } = await supabase
    .from("contact_groups")
    .select("kind, filter")
    .eq("id", groupId)
    .eq("team_id", teamId)
    .maybeSingle<{ kind: ContactGroupKind; filter: ContactGroupFilter | null }>();
  if (!group) return [];

  const contacts = await listContacts();

  if (group.kind === "dynamic") {
    const f = normFilter(group.filter);
    return contacts.filter((c) => contactMatchesFilter(c, f));
  }

  const { data: memberRows } = await supabase
    .from("contact_group_members")
    .select("contact_id")
    .eq("group_id", groupId)
    .eq("team_id", teamId);
  const memberIds = new Set(
    ((memberRows ?? []) as { contact_id: string }[]).map((m) => m.contact_id),
  );
  return contacts.filter((c) => memberIds.has(c.id));
}

/** The set of static-group ids each contact belongs to (for the contacts
 *  grid to show membership without N queries). */
export async function getContactGroupMemberships(): Promise<
  Record<string, string[]>
> {
  if (!(await crmReadAllowed())) return {};
  const teamId = await getCurrentTeamId();
  if (!teamId) return {};
  const supabase = await createClient();
  const { data } = await supabase
    .from("contact_group_members")
    .select("group_id, contact_id")
    .eq("team_id", teamId);
  const out: Record<string, string[]> = {};
  for (const m of (data ?? []) as { group_id: string; contact_id: string }[]) {
    (out[m.contact_id] ??= []).push(m.group_id);
  }
  return out;
}
