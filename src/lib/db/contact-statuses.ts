import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { getCurrentTeamId } from "@/lib/db/teams";
import {
  removeStatusFromGroupRules,
  renameStatusInGroupRules,
} from "@/lib/db/contact-groups";
import {
  normalizeGroupFilter,
  type ContactGroupFilter,
} from "@/lib/db/contact-groups-types";

/**
 * Dev Corrections §6 — configurable per-team contact statuses.
 *
 * The contacts grid + kanban read this list instead of the old hardcoded
 * status list. Spec 8 §10 — a status is just a name, a colour and a place in
 * the list. The `system_type` column (a hidden category) is still stored for
 * old rows but nothing reads or shows it; where a rule needs "which status?"
 * it goes by name and order (see lib/contact-status-resolve).
 */

/** Legacy category column — stored, never shown or relied on. */
export type ContactStatusSystemType =
  | "start"
  | "in_progress"
  | "on_hold"
  | "success"
  | "failure";

export type ContactStatusDef = {
  id: string;
  name: string;
  systemType: ContactStatusSystemType;
  color: string;
  position: number;
};

type Row = {
  id: string;
  name: string;
  system_type: ContactStatusSystemType;
  color: string;
  position: number;
};

const SELECT = "id, name, system_type, color, position";

function rowTo(r: Row): ContactStatusDef {
  return {
    id: r.id,
    name: r.name,
    systemType: r.system_type,
    color: r.color,
    position: r.position,
  };
}

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

/**
 * Spec 8 §9.2 / §10 — renaming or deleting a status is followed by separate
 * writes: the contacts that carry the old name, and the rule-based groups
 * that name it. By then the status change itself has been made, so a
 * follow-up that didn't land is not an error — but it must not pass silently
 * either. `undefined` when everything was carried along.
 */
export function statusCascadeWarning(
  change: "rename" | "delete",
  failed: { contacts?: boolean; groups?: boolean },
): string | undefined {
  if (change === "delete") {
    return failed.groups
      ? "הסטטוס נמחק, אבל הוא עדיין מופיע בכללי קבוצות — הסירו אותו בניהול קבוצות"
      : undefined;
  }
  if (failed.contacts && failed.groups) {
    return "הסטטוס עודכן, אבל חלק מאנשי הקשר וכללי הקבוצות נשארו עם השם הקודם";
  }
  if (failed.contacts) {
    return "הסטטוס עודכן, אבל חלק מאנשי הקשר נשארו עם השם הקודם";
  }
  if (failed.groups) {
    return "הסטטוס עודכן, אבל כללי קבוצות עדיין משתמשים בשם הקודם — עדכנו אותם בניהול קבוצות";
  }
  return undefined;
}

/** True when any of these group rules still names `status`. */
export function groupRulesNameStatus(
  filters: readonly (ContactGroupFilter | null | undefined)[],
  status: string,
): boolean {
  return filters.some(
    (f) => normalizeGroupFilter(f).statuses?.includes(status) ?? false,
  );
}

type ServerClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Carry a status change into the team's rule-based groups. True when no rule
 * still names `oldName`.
 *
 * Spec 8 §21 — the rewrite now returns its own error (a failed read, a failed
 * or RLS-filtered update), so a reported failure is final. The read-back
 * stays as the last word when the rewrite reports success or throws: another
 * session can save a rule naming the old status in between.
 */
async function carryIntoGroupRules(
  supabase: ServerClient,
  teamId: string,
  oldName: string,
  rewrite: () => Promise<{ error?: string } | void>,
): Promise<boolean> {
  try {
    const res = await rewrite();
    if (res && res.error) return false;
  } catch {
    // The read-back below decides.
  }
  const { data, error } = await supabase
    .from("contact_groups")
    .select("filter")
    .eq("team_id", teamId)
    .eq("kind", "dynamic");
  if (error) return false;
  const filters = ((data ?? []) as { filter: ContactGroupFilter | null }[]).map(
    (r) => r.filter,
  );
  return !groupRulesNameStatus(filters, oldName);
}

export async function listContactStatuses(): Promise<ContactStatusDef[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contact_statuses")
    .select(SELECT)
    .eq("team_id", teamId)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return (data as Row[]).map(rowTo);
}

export async function createContactStatus(input: {
  name: string;
  systemType?: ContactStatusSystemType;
  color?: string;
  position?: number;
}): Promise<{ data?: ContactStatusDef; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const teamId = await getCurrentTeamId();
  const name = input.name.trim();
  if (!name) return { error: "יש להזין שם סטטוס" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contact_statuses")
    .insert({
      user_id: userId,
      team_id: teamId,
      name,
      system_type: input.systemType ?? "in_progress",
      color: input.color ?? "",
      position: input.position ?? 99,
    })
    .select(SELECT)
    .single();
  if (error || !data) {
    const msg = error?.message ?? "יצירת סטטוס נכשלה";
    return {
      error: msg.includes("duplicate") ? "סטטוס בשם הזה כבר קיים" : msg,
    };
  }
  return { data: rowTo(data as Row) };
}

/** Rename / retype / recolor a status. A rename cascades to the contacts
 *  that carry the old name so cards never orphan into a legacy column, and
 *  to the group rules that name it. `warning` says when a cascade step did
 *  not land — the rename itself has succeeded by then. */
export async function updateContactStatus(
  id: string,
  patch: {
    name?: string;
    systemType?: ContactStatusSystemType;
    color?: string;
    position?: number;
  },
): Promise<{ data?: ContactStatusDef; error?: string; warning?: string }> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return { error: "לא מחובר" };
  const supabase = await createClient();

  let oldName: string | null = null;
  if (patch.name !== undefined) {
    const { data: current } = await supabase
      .from("contact_statuses")
      .select("name")
      .eq("id", id)
      .maybeSingle<{ name: string }>();
    oldName = current?.name ?? null;
  }

  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = patch.name.trim();
  if (patch.systemType !== undefined) row.system_type = patch.systemType;
  if (patch.color !== undefined) row.color = patch.color;
  if (patch.position !== undefined) row.position = patch.position;

  const { data, error } = await supabase
    .from("contact_statuses")
    .update(row)
    .eq("id", id)
    .select(SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };

  const next = rowTo(data as Row);
  if (!oldName || patch.name === undefined || oldName === next.name) {
    return { data: next };
  }
  const from = oldName;
  const { error: contactsError } = await supabase
    .from("contacts")
    .update({ status: next.name })
    .eq("team_id", teamId)
    .eq("status", from);
  // Spec 8 §9.2 — rule-based groups name statuses too; keep them matching.
  const groupsOk = await carryIntoGroupRules(supabase, teamId, from, () =>
    renameStatusInGroupRules(teamId, from, next.name),
  );
  const warning = statusCascadeWarning("rename", {
    contacts: !!contactsError,
    groups: !groupsOk,
  });
  return warning ? { data: next, warning } : { data: next };
}

/** Delete a status definition. Contacts keep their status string — the
 *  kanban renders a fallback column for it, so no data is lost. Rule-based
 *  groups drop it; `warning` says when that step did not land. */
export async function deleteContactStatus(
  id: string,
): Promise<{ error?: string; warning?: string }> {
  const supabase = await createClient();
  // Spec 8 §9.2 — read the name first so rule-based groups can drop it.
  const { data: current } = await supabase
    .from("contact_statuses")
    .select("name, team_id")
    .eq("id", id)
    .maybeSingle<{ name: string; team_id: string | null }>();
  const { error } = await supabase
    .from("contact_statuses")
    .delete()
    .eq("id", id);
  if (error) return { error: error.message };
  if (!current?.team_id) return {};
  const teamId = current.team_id;
  const name = current.name;
  const groupsOk = await carryIntoGroupRules(supabase, teamId, name, () =>
    removeStatusFromGroupRules(teamId, name),
  );
  const warning = statusCascadeWarning("delete", { groups: !groupsOk });
  return warning ? { warning } : {};
}

/** Persist a full drag-reorder in one round trip per row (small lists). */
export async function reorderContactStatuses(
  orderedIds: string[],
): Promise<{ error?: string }> {
  const supabase = await createClient();
  for (let i = 0; i < orderedIds.length; i++) {
    const { error } = await supabase
      .from("contact_statuses")
      .update({ position: i })
      .eq("id", orderedIds[i]);
    if (error) return { error: error.message };
  }
  return {};
}
