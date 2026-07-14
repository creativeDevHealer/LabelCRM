import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { getCurrentTeamId } from "@/lib/db/teams";

/**
 * Dev Corrections §6 — configurable per-team contact statuses.
 *
 * Each status belongs to a fixed system type (lifecycle category) the user
 * can't invent or delete — the same model pipeline stages use. The contacts
 * grid + kanban read this list instead of the old hardcoded CONTACT_STATUSES.
 */

export type ContactStatusSystemType =
  | "start"
  | "in_progress"
  | "on_hold"
  | "success"
  | "failure";

export const SYSTEM_TYPE_LABELS: Record<ContactStatusSystemType, string> = {
  start: "התחלה",
  in_progress: "בתהליך",
  on_hold: "השהיה",
  success: "הצלחה",
  failure: "כישלון",
};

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
 *  that carry the old name so cards never orphan into a legacy column. */
export async function updateContactStatus(
  id: string,
  patch: {
    name?: string;
    systemType?: ContactStatusSystemType;
    color?: string;
    position?: number;
  },
): Promise<{ data?: ContactStatusDef; error?: string }> {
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
  if (oldName && patch.name !== undefined && oldName !== next.name) {
    await supabase
      .from("contacts")
      .update({ status: next.name })
      .eq("team_id", teamId)
      .eq("status", oldName);
  }
  return { data: next };
}

/** Delete a status definition. Contacts keep their status string — the
 *  kanban renders a fallback column for it, so no data is lost. */
export async function deleteContactStatus(
  id: string,
): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("contact_statuses")
    .delete()
    .eq("id", id);
  if (error) return { error: error.message };
  return {};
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
