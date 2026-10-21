import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { checkAbsoluteQuota } from "@/lib/entitlements/server";
import { getCurrentTeamId } from "@/lib/db/teams";
import { trackEventFireAndForget } from "@/lib/analytics/events";
import { fetchAllRows, type CountedPage } from "@/lib/db/paged-read";
import { CLOSED_TASK_STATUSES } from "@/lib/assistant-sidebar";
import type {
  CustomFieldValue,
  LinkedEntityType,
  Task,
  TaskActivity,
  TaskInput,
  TaskPriority,
  TaskStatus,
} from "@/lib/db/task-types";

export type {
  CustomFieldValue,
  LinkedEntityType,
  Task,
  TaskActivity,
  TaskInput,
  TaskPriority,
  TaskStatus,
} from "@/lib/db/task-types";

type TaskRow = {
  id: string;
  title: string;
  description: string;
  due_date: string | null;
  reminder_at: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assignee: string;
  linked_entity: string;
  linked_contact_id: string | null;
  linked_entity_type: LinkedEntityType;
  custom_fields: Record<string, CustomFieldValue> | null;
  created_at: string;
};

const SELECT =
  "id, title, description, due_date, reminder_at, status, priority, assignee, linked_entity, linked_contact_id, linked_entity_type, custom_fields, created_at";

export function rowToTask(r: TaskRow): Task {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    dueDate: r.due_date,
    reminderAt: r.reminder_at,
    status: r.status,
    priority: r.priority,
    assignee: r.assignee,
    linkedEntity: r.linked_entity,
    linkedContactId: r.linked_contact_id,
    linkedEntityType: r.linked_entity_type ?? "",
    customFields: r.custom_fields ?? {},
    createdAt: r.created_at,
  };
}

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

/**
 * Every task of the current team, newest first.
 *
 * Spec 8 §21 — range-paged: one unpaged select is capped at PostgREST's
 * max_rows (1,000 on hosted Supabase), which silently cut a large team's task
 * list short. `id` breaks created_at ties (bulk imports share a timestamp) so
 * offset paging can't skip or repeat a row.
 */
export async function listTasks(): Promise<Task[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  const { rows, error } = await fetchAllRows<TaskRow>(
    (from, to, withCount) =>
      supabase
        .from("tasks")
        .select(SELECT, withCount ? { count: "exact" } : undefined)
        .eq("team_id", teamId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to) as unknown as PromiseLike<CountedPage<TaskRow>>,
  );
  if (error) return [];
  return rows.map(rowToTask);
}

/**
 * Open tasks that carry a due date — the only rows the assistant page's
 * "urgent tasks" rail can show (Spec 8 §21: it used to read every task the
 * team has ever had, closed ones included, to keep a handful).
 *
 * The due-date cut-off itself stays in JS (`isUrgentTask`): `due_date` is
 * free text ("YYYY-MM-DD[THH:MM]"), and a string bound in SQL could drop a
 * row `new Date()` would still parse as due. So this is a superset; the
 * caller applies the exact rule. Paged like `listTasks`.
 */
export async function listOpenDatedTasks(): Promise<Task[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  const closed = `(${CLOSED_TASK_STATUSES.map((s) => `"${s}"`).join(",")})`;
  const { rows, error } = await fetchAllRows<TaskRow>(
    (from, to, withCount) =>
      supabase
        .from("tasks")
        .select(SELECT, withCount ? { count: "exact" } : undefined)
        .eq("team_id", teamId)
        .not("status", "in", closed)
        .not("due_date", "is", null)
        .neq("due_date", "")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to) as unknown as PromiseLike<CountedPage<TaskRow>>,
  );
  if (error) return [];
  return rows.map(rowToTask);
}

export async function createTask(
  input: TaskInput,
): Promise<{ data?: Task; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  // §8.2 — the quota counts ACTIVE tasks, so a team at the ceiling can always
  // free space by closing work rather than by deleting their history.
  const denied = await checkAbsoluteQuota("tasks");
  if (denied) return { error: denied.message };

  const teamId = await getCurrentTeamId();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tasks")
    .insert({
      user_id: userId,
      team_id: teamId,
      title: input.title,
      description: input.description ?? "",
      due_date: input.dueDate || null,
      reminder_at: input.reminderAt || null,
      status: input.status ?? "פתוח",
      priority: input.priority ?? "בינונית",
      assignee: input.assignee ?? "",
      linked_entity: input.linkedEntity ?? "",
      linked_contact_id: input.linkedContactId ?? null,
      linked_entity_type: input.linkedEntityType ?? "",
      custom_fields: input.customFields ?? {},
    })
    .select(SELECT)
    .single();

  if (error || !data) return { error: error?.message ?? "יצירת משימה נכשלה" };
  trackEventFireAndForget({
    type: "task_created",
    userId,
    teamId,
    objectType: "task",
    objectId: (data as TaskRow).id,
  });
  return { data: rowToTask(data as TaskRow) };
}

/** Bulk-insert tasks in a single round-trip (Excel import). */
export async function createTasks(
  inputs: TaskInput[],
): Promise<{ created: number; error?: string }> {
  if (inputs.length === 0) return { created: 0 };
  const userId = await getUserId();
  if (!userId) return { created: 0, error: "לא מחובר" };

  // §8.2 — same all-or-nothing rule as the contact import.
  const denied = await checkAbsoluteQuota("tasks", inputs.length);
  if (denied) return { created: 0, error: denied.message };

  const teamId = await getCurrentTeamId();

  const supabase = await createClient();
  const rows = inputs.map((input) => ({
    user_id: userId,
    team_id: teamId,
    title: input.title,
    description: input.description ?? "",
    due_date: input.dueDate || null,
    reminder_at: input.reminderAt || null,
    status: input.status ?? "פתוח",
    priority: input.priority ?? "בינונית",
    assignee: input.assignee ?? "",
    linked_entity: input.linkedEntity ?? "",
    linked_contact_id: input.linkedContactId ?? null,
    linked_entity_type: input.linkedEntityType ?? "",
    custom_fields: input.customFields ?? {},
  }));

  const { data, error } = await supabase.from("tasks").insert(rows).select("id");
  if (error) return { created: 0, error: error.message };
  return { created: data?.length ?? 0 };
}

export async function updateTask(
  id: string,
  patch: Partial<TaskInput>,
): Promise<{ data?: Task; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  const row: Record<string, unknown> = {};
  if (patch.title !== undefined) row.title = patch.title;
  if (patch.description !== undefined) row.description = patch.description;
  if (patch.dueDate !== undefined) row.due_date = patch.dueDate || null;
  if (patch.reminderAt !== undefined)
    row.reminder_at = patch.reminderAt || null;
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.priority !== undefined) row.priority = patch.priority;
  if (patch.assignee !== undefined) row.assignee = patch.assignee;
  if (patch.linkedEntity !== undefined) row.linked_entity = patch.linkedEntity;
  if (patch.linkedContactId !== undefined)
    row.linked_contact_id = patch.linkedContactId;
  if (patch.linkedEntityType !== undefined)
    row.linked_entity_type = patch.linkedEntityType;
  if (patch.customFields !== undefined) row.custom_fields = patch.customFields;

  // An empty patch reaches PostgREST as `update({})`, which fails with a raw
  // parser error that then gets shown to whoever asked for the change.
  if (Object.keys(row).length === 0) {
    return { error: "לא התקבלו שדות לעדכון" };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tasks")
    .update(row)
    .eq("id", id)
    .select(SELECT)
    .maybeSingle();

  if (error) return { error: error.message };
  // Zero rows means the row is gone or RLS hid it — the update was refused,
  // not malformed. `.single()` used to turn this into "Cannot coerce the
  // result to a single JSON object", which reads as a system fault.
  if (!data) {
    return { error: "המשימה לא נמצאה או שאין לך הרשאה לעדכן אותה" };
  }
  trackEventFireAndForget({
    type: "task_updated",
    userId,
    teamId: await getCurrentTeamId(),
    objectType: "task",
    objectId: id,
  });
  return { data: rowToTask(data as TaskRow) };
}

export async function deleteTasks(
  ids: string[],
): Promise<{ error?: string }> {
  if (ids.length === 0) return {};
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase.from("tasks").delete().in("id", ids);
  if (error) return { error: error.message };
  return {};
}

// ---------------------------------------------------------------------------
// BUG-007 — immediate delete with an explicit undo
// ---------------------------------------------------------------------------
//
// The UI used to hold the delete back for an undo window, so leaving the page
// inside that window silently cancelled it. Now the delete is sent at once and
// returns a snapshot of the full rows (task + its timeline, which cascades);
// "undo" sends the snapshot back and the rows are re-inserted with the same
// ids. The snapshot round-trips through the client, so restore re-checks
// everything a create would: RLS pins team_id to a writable team and user_id
// to the caller, and the active-task quota applies.

type RawRow = Record<string, unknown>;

export type DeletedTasksSnapshot = {
  tasks: RawRow[];
  activities: RawRow[];
};

const MAX_RESTORE_ROWS = 5000;
const DELETE_DENIED = "המחיקה נכשלה — ייתכן שאין לך הרשאה למחוק פריט זה";

function isRowList(v: unknown): v is RawRow[] {
  return (
    Array.isArray(v) &&
    v.length <= MAX_RESTORE_ROWS &&
    v.every(
      (r) =>
        !!r && typeof r === "object" && typeof (r as RawRow).id === "string",
    )
  );
}

/**
 * Re-insert snapshot rows. INSERT RLS requires `user_id = auth.uid()`, so
 * rows go in as the caller and teammates' rows are then handed back to their
 * original author (UPDATE RLS only checks the team). The hand-back is
 * best-effort: the content is restored either way.
 */
async function reinsertRows(
  supabase: Awaited<ReturnType<typeof createClient>>,
  table: "tasks" | "task_activities",
  rows: RawRow[],
  userId: string,
): Promise<string | null> {
  if (rows.length === 0) return null;
  const { error } = await supabase
    .from(table)
    .insert(rows.map((r) => ({ ...r, user_id: userId })));
  if (error) return error.message;

  const byOwner = new Map<string, string[]>();
  for (const r of rows) {
    const owner = r.user_id;
    if (typeof owner !== "string" || owner === userId) continue;
    const list = byOwner.get(owner) ?? [];
    list.push(r.id as string);
    byOwner.set(owner, list);
  }
  for (const [owner, ids] of byOwner) {
    const { error: ownerErr } = await supabase
      .from(table)
      .update({ user_id: owner })
      .in("id", ids);
    if (ownerErr) {
      console.warn(`[restore ${table}] author hand-back failed:`, ownerErr);
    }
  }
  return null;
}

/**
 * Delete tasks now and return what `restoreDeletedTasks` needs to undo it.
 * A delete RLS refuses affects zero rows without an error, so the deleted
 * rows are read back and "nothing deleted" is reported as a failure — the UI
 * must not claim success for a task that is still there.
 */
export async function deleteTasksWithSnapshot(
  ids: string[],
): Promise<{ error?: string; snapshot?: DeletedTasksSnapshot }> {
  if (ids.length === 0) return { snapshot: { tasks: [], activities: [] } };
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();

  // Snapshot first. A failed snapshot only costs the undo, never the delete
  // the user asked for.
  const [tasksRes, actsRes] = await Promise.all([
    supabase.from("tasks").select("*").in("id", ids),
    supabase.from("task_activities").select("*").in("task_id", ids),
  ]);

  const { data: deleted, error } = await supabase
    .from("tasks")
    .delete()
    .in("id", ids)
    .select("id");
  if (error) return { error: error.message };
  if (!deleted || deleted.length === 0) return { error: DELETE_DENIED };

  if (tasksRes.error || actsRes.error || !tasksRes.data) return {};
  const gone = new Set(deleted.map((r) => r.id as string));
  return {
    snapshot: {
      tasks: (tasksRes.data as RawRow[]).filter((r) =>
        gone.has(r.id as string),
      ),
      activities: ((actsRes.data ?? []) as RawRow[]).filter((r) =>
        gone.has(r.task_id as string),
      ),
    },
  };
}

/** Undo for `deleteTasksWithSnapshot`: same ids, same timeline. */
export async function restoreDeletedTasks(
  snapshot: DeletedTasksSnapshot,
): Promise<{ error?: string }> {
  if (!snapshot || !isRowList(snapshot.tasks) || !isRowList(snapshot.activities)) {
    return { error: "שחזור נכשל — נתונים לא תקינים" };
  }
  if (snapshot.tasks.length === 0) return {};
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  // §8.2 — the quota counts ACTIVE tasks; closed ones restore freely.
  const active = snapshot.tasks.filter(
    (t) => !CLOSED_TASK_STATUSES.includes(String(t.status ?? "")),
  ).length;
  if (active > 0) {
    const denied = await checkAbsoluteQuota("tasks", active);
    if (denied) return { error: denied.message };
  }

  const supabase = await createClient();
  const taskErr = await reinsertRows(supabase, "tasks", snapshot.tasks, userId);
  if (taskErr) return { error: `שחזור המשימה נכשל: ${taskErr}` };

  const taskIds = new Set(snapshot.tasks.map((t) => t.id as string));
  const acts = snapshot.activities.filter((a) =>
    taskIds.has(a.task_id as string),
  );
  const actErr = await reinsertRows(supabase, "task_activities", acts, userId);
  // The task itself is back (and the UI already shows it), so a lost
  // timeline is logged rather than turned into a failed undo.
  if (actErr) console.warn("[restoreDeletedTasks] timeline not restored:", actErr);
  return {};
}

export async function setTasksStatus(
  ids: string[],
  status: TaskStatus,
): Promise<{ error?: string }> {
  if (ids.length === 0) return {};
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("tasks")
    .update({ status })
    .in("id", ids);
  if (error) return { error: error.message };
  return {};
}

// ---------------------------------------------------------------------------
// Task activities
// ---------------------------------------------------------------------------

export async function listTaskActivities(
  taskId: string,
): Promise<TaskActivity[]> {
  if (!(await crmReadAllowed())) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("task_activities")
    .select("id, author, role, body, occurred_at")
    .eq("task_id", taskId)
    .order("occurred_at", { ascending: false });
  if (error || !data) return [];
  return data.map((r) => ({
    id: r.id,
    author: r.author,
    role: r.role,
    body: r.body,
    occurredAt: r.occurred_at,
  }));
}

export async function createTaskActivity(
  taskId: string,
  body: string,
  author = "",
  role = "",
  occurredAt?: string,
): Promise<{ data?: TaskActivity; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const row: Record<string, unknown> = {
    user_id: userId,
    task_id: taskId,
    body,
    author,
    role,
  };
  if (occurredAt) row.occurred_at = occurredAt;
  const { data, error } = await supabase
    .from("task_activities")
    .insert(row)
    .select("id, author, role, body, occurred_at")
    .single();
  if (error || !data) return { error: error?.message ?? "הוספה נכשלה" };
  return {
    data: {
      id: data.id,
      author: data.author,
      role: data.role,
      body: data.body,
      occurredAt: data.occurred_at,
    },
  };
}

export async function updateTaskActivity(
  id: string,
  patch: { body?: string; occurredAt?: string },
): Promise<{ data?: TaskActivity; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const row: Record<string, unknown> = {};
  if (patch.body !== undefined) row.body = patch.body;
  if (patch.occurredAt !== undefined) row.occurred_at = patch.occurredAt;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("task_activities")
    .update(row)
    .eq("id", id)
    .select("id, author, role, body, occurred_at")
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  return {
    data: {
      id: data.id,
      author: data.author,
      role: data.role,
      body: data.body,
      occurredAt: data.occurred_at,
    },
  };
}

export async function deleteTaskActivity(
  id: string,
): Promise<{ error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("task_activities")
    .delete()
    .eq("id", id);
  if (error) return { error: error.message };
  return {};
}

/** BUG-007 — delete a timeline entry now; the row is the undo snapshot. */
export async function deleteTaskActivityWithSnapshot(
  id: string,
): Promise<{ error?: string; snapshot?: RawRow }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { data: rows, error } = await supabase
    .from("task_activities")
    .delete()
    .eq("id", id)
    .select("*");
  if (error) return { error: error.message };
  if (!rows || rows.length === 0) return { error: DELETE_DENIED };
  return { snapshot: rows[0] as RawRow };
}

/** Undo for `deleteTaskActivityWithSnapshot` (same id, author, time). */
export async function restoreTaskActivity(
  snapshot: RawRow,
): Promise<{ error?: string }> {
  if (!isRowList([snapshot]) || typeof snapshot.task_id !== "string") {
    return { error: "שחזור נכשל — נתונים לא תקינים" };
  }
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const err = await reinsertRows(supabase, "task_activities", [snapshot], userId);
  if (err) return { error: `שחזור התיעוד נכשל: ${err}` };
  return {};
}
