import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { getCurrentTeamId } from "@/lib/db/teams";
import { fetchAllRows, type CountedPage } from "@/lib/db/paged-read";
import {
  groupFilterError,
  isGroupFilterEmpty,
  normalizeGroupFilter as normFilter,
  removeStatusFromFilter,
  renameStatusInFilter,
  type ContactGroup,
  type ContactGroupFilter,
  type ContactGroupKind,
  type PickerContact,
} from "@/lib/db/contact-groups-types";

/**
 * Contact groups / segments — reusable recipient groups for broadcasts.
 *
 *   static  — explicit hand-curated membership (contact_group_members rows).
 *   dynamic — a saved rule over contact type/status, resolved at read time.
 *
 * Both resolve to a concrete contact list via `resolveGroupContacts`, which
 * the broadcast recipient step materializes into a recipients snapshot.
 *
 * Spec 8 §9 — every read here is either a server-side COUNT or a range-paged
 * select (`fetchAllRows`; Spec 8 §21 — counted, so a list under 1,000 rows is
 * a single request). The previous version loaded the whole contact book
 * with one unpaged select and filtered in memory, which PostgREST's `max_rows`
 * cap (1,000 by default) silently truncated on larger teams: group counts and
 * broadcast recipients were quietly short.
 */

export type {
  ContactGroup,
  ContactGroupFilter,
  ContactGroupKind,
  PickerContact,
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

/** Light contact columns for pickers / recipient lists. */
const PICKER_SELECT = "id, full_name, phone, email, type, status";

type PickerRow = {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  type: string;
  status: string;
};

/** Max ids per `.in()` filter — keeps the request URL well under proxy limits. */
const ID_CHUNK = 150;

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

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

function pickerRowTo(r: PickerRow): PickerContact {
  return {
    id: r.id,
    name: r.full_name,
    phone: r.phone ?? "",
    email: r.email ?? "",
    type: r.type,
    status: r.status,
  };
}

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

/**
 * Every contact of the current team in the light picker shape, newest first,
 * range-paged so large teams are complete. Used by the group member picker and
 * the broadcast recipient step.
 */
export async function listPickerContacts(): Promise<PickerContact[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  const { rows } = await fetchAllRows<PickerRow>(
    (from, to, withCount) =>
      supabase
        .from("contacts")
        .select(PICKER_SELECT, withCount ? { count: "exact" } : undefined)
        .eq("team_id", teamId)
        .order("created_at", { ascending: false })
        // Tie-breaker so paging is stable when created_at collides (imports).
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<CountedPage<PickerRow>>,
  );
  return rows.map(pickerRowTo);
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

  // One HEAD count per group, in parallel — no contact rows cross the wire,
  // and nothing is capped by max_rows. Teams have a handful of groups.
  const counts = await Promise.all(
    rows.map(async (r) => {
      if (r.kind === "dynamic") {
        const f = normFilter(r.filter);
        if (isGroupFilterEmpty(f)) return 0;
        let q = supabase
          .from("contacts")
          .select("id", { count: "exact", head: true })
          .eq("team_id", teamId);
        if (f.types?.length) q = q.in("type", f.types);
        if (f.statuses?.length) q = q.in("status", f.statuses);
        const { count } = await q;
        return count ?? 0;
      }
      const { count } = await supabase
        .from("contact_group_members")
        .select("contact_id", { count: "exact", head: true })
        .eq("group_id", r.id)
        .eq("team_id", teamId);
      return count ?? 0;
    }),
  );

  return rows.map((r, i) => rowTo(r, counts[i]));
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
  // Spec 8 §9.2 — a rule-based group needs at least one rule.
  const ruleError = groupFilterError(input.kind, input.filter);
  if (ruleError) return { error: ruleError };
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
  if (patch.filter !== undefined) {
    // Only rule-based groups carry a filter, so an emptied one is refused
    // rather than saved as "matches everybody" (Spec 8 §9.2).
    const ruleError = groupFilterError("dynamic", patch.filter);
    if (ruleError) return { error: ruleError };
    row.filter = normFilter(patch.filter);
  }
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

/** Add contacts to a static group (idempotent — existing rows are ignored).
 *  The one write path for manual membership: the contacts-table bulk bar, the
 *  group member picker and the broadcast step all call it (Spec 8 §9.3). */
export async function addContactsToGroup(
  groupId: string,
  contactIds: string[],
): Promise<{ error?: string; added?: number }> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return { error: "לא מחובר" };
  const ids = [...new Set(contactIds)].filter(Boolean);
  if (!ids.length) return { added: 0 };
  const supabase = await createClient();

  const { data: group } = await supabase
    .from("contact_groups")
    .select("kind")
    .eq("id", groupId)
    .eq("team_id", teamId)
    .maybeSingle<{ kind: ContactGroupKind }>();
  if (!group) return { error: "הקבוצה לא נמצאה" };
  if (group.kind !== "static") {
    return { error: "לקבוצה לפי כללים לא ניתן להוסיף אנשי קשר ידנית" };
  }

  let added = 0;
  // Bounded request bodies for very large selections.
  for (const part of chunk(ids, 1000)) {
    const rows = part.map((contact_id) => ({
      group_id: groupId,
      contact_id,
      team_id: teamId,
    }));
    const { error, count } = await supabase
      .from("contact_group_members")
      .upsert(rows, {
        onConflict: "group_id,contact_id",
        ignoreDuplicates: true,
        count: "exact",
      });
    if (error) return { error: error.message, added };
    added += count ?? part.length;
  }
  return { added };
}

export async function removeContactsFromGroup(
  groupId: string,
  contactIds: string[],
): Promise<{ error?: string }> {
  const ids = [...new Set(contactIds)].filter(Boolean);
  if (!ids.length) return {};
  const supabase = await createClient();
  for (const part of chunk(ids, ID_CHUNK)) {
    const { error } = await supabase
      .from("contact_group_members")
      .delete()
      .eq("group_id", groupId)
      .in("contact_id", part);
    if (error) return { error: error.message };
  }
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

/** Resolve a group to the concrete contacts it currently contains (light
 *  shape). Dynamic rules are evaluated in SQL; both paths are range-paged. */
export async function resolveGroupContacts(
  groupId: string,
): Promise<PickerContact[]> {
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

  if (group.kind === "dynamic") {
    const f = normFilter(group.filter);
    if (isGroupFilterEmpty(f)) return [];
    const { rows } = await fetchAllRows<PickerRow>((from, to, withCount) => {
      let q = supabase
        .from("contacts")
        .select(PICKER_SELECT, withCount ? { count: "exact" } : undefined)
        .eq("team_id", teamId);
      if (f.types?.length) q = q.in("type", f.types);
      if (f.statuses?.length) q = q.in("status", f.statuses);
      return q
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<CountedPage<PickerRow>>;
    });
    return rows.map(pickerRowTo);
  }

  // Static: page the member ids, then fetch those contacts in id chunks.
  type MemberRow = { contact_id: string };
  const { rows: memberRows } = await fetchAllRows<MemberRow>(
    (from, to, withCount) =>
      supabase
        .from("contact_group_members")
        .select("contact_id", withCount ? { count: "exact" } : undefined)
        .eq("group_id", groupId)
        .eq("team_id", teamId)
        .order("contact_id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<CountedPage<MemberRow>>,
  );
  const ids = memberRows.map((m) => m.contact_id);
  if (ids.length === 0) return [];
  const parts = await Promise.all(
    chunk(ids, ID_CHUNK).map(async (part) => {
      const { data } = await supabase
        .from("contacts")
        .select(PICKER_SELECT)
        .eq("team_id", teamId)
        .in("id", part);
      return (data ?? []) as PickerRow[];
    }),
  );
  return parts.flat().map(pickerRowTo).sort((a, b) => a.name.localeCompare(b.name, "he"));
}

/** The set of static-group ids each contact belongs to (for the contacts
 *  grid / broadcast step to show membership without N queries). Paged. */
export async function getContactGroupMemberships(): Promise<
  Record<string, string[]>
> {
  if (!(await crmReadAllowed())) return {};
  const teamId = await getCurrentTeamId();
  if (!teamId) return {};
  const supabase = await createClient();
  type MembershipRow = { group_id: string; contact_id: string };
  const { rows } = await fetchAllRows<MembershipRow>(
    (from, to, withCount) =>
      supabase
        .from("contact_group_members")
        .select("group_id, contact_id", withCount ? { count: "exact" } : undefined)
        .eq("team_id", teamId)
        .order("group_id", { ascending: true })
        .order("contact_id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<CountedPage<MembershipRow>>,
  );
  const out: Record<string, string[]> = {};
  for (const m of rows) {
    (out[m.contact_id] ??= []).push(m.group_id);
  }
  return out;
}

/** A rule update row-level security refused (it returns no row, no error). */
export const GROUP_RULE_WRITE_BLOCKED = "עדכון כללי הקבוצה נחסם";

/**
 * Spec 8 §9.2 — rule-based groups reference statuses by NAME, so a status
 * rename / delete has to be carried into their rules. Called from the status
 * DAL (contact-statuses.ts). Teams have a handful of rule groups, so this reads
 * them all and rewrites only the ones the pure helper says changed. Writes go
 * straight to the row: a delete may legitimately leave a rule empty (the group
 * then matches nobody and the manager flags it) — `updateContactGroup` would
 * refuse that.
 *
 * Spec 8 §21 — reports its failures instead of swallowing them: a failed
 * read, a failed update, or an update row-level security filtered out (no
 * error at all — only the empty `select` after it gives that away). `{}` when
 * every rule that named the status was rewritten.
 */
async function rewriteGroupRules(
  teamId: string,
  rewrite: (filter: ContactGroupFilter | null) => ContactGroupFilter | null,
): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contact_groups")
    .select("id, filter")
    .eq("team_id", teamId)
    .eq("kind", "dynamic");
  if (error) return { error: error.message };
  const rows = (data ?? []) as { id: string; filter: ContactGroupFilter | null }[];
  const failures = await Promise.all(
    rows.map(async (r): Promise<string | null> => {
      const next = rewrite(r.filter);
      if (!next) return null;
      const { data: written, error: writeError } = await supabase
        .from("contact_groups")
        .update({ filter: next })
        .eq("id", r.id)
        .eq("team_id", teamId)
        .select("id");
      if (writeError) return writeError.message;
      if (!written || written.length === 0) return GROUP_RULE_WRITE_BLOCKED;
      return null;
    }),
  );
  const first = failures.find((f): f is string => !!f);
  return first ? { error: first } : {};
}

export async function renameStatusInGroupRules(
  teamId: string,
  oldName: string,
  newName: string,
): Promise<{ error?: string }> {
  if (!oldName || oldName === newName) return {};
  return rewriteGroupRules(teamId, (f) =>
    renameStatusInFilter(f, oldName, newName),
  );
}

export async function removeStatusFromGroupRules(
  teamId: string,
  name: string,
): Promise<{ error?: string }> {
  if (!name) return {};
  return rewriteGroupRules(teamId, (f) => removeStatusFromFilter(f, name));
}
