"use server";

import { revalidatePath } from "next/cache";
import { getCurrentActor } from "@/lib/db/current-actor";
import {
  createTask,
  createTasks,
  updateTask,
  deleteTasksWithSnapshot,
  restoreDeletedTasks,
  listTasks,
  setTasksStatus,
  listTaskActivities,
  createTaskActivity,
  updateTaskActivity,
  deleteTaskActivityWithSnapshot,
  restoreTaskActivity,
  type DeletedTasksSnapshot,
  type Task,
  type TaskInput,
  type TaskStatus,
  type TaskActivity,
} from "@/lib/db/tasks";
import { importedRowToTaskInput } from "@/lib/db/task-types";
import { createClient } from "@/lib/supabase/server";
import { createNotification } from "@/lib/db/notifications";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";

const touch = () => revalidatePath("/dashboard/tasks");

/** Server-action wrapper around `listTasks`. Used by the contact
 *  drawer to lazy-fetch tasks so freshly-linked rows (created via
 *  quick actions) appear in the section list and the related-entity
 *  overlay without forcing the parent page to refetch. */
export async function listTasksAction(): Promise<Task[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  try {
    return await listTasks();
  } catch {
    return [];
  }
}

export async function createTaskAction(
  input: TaskInput,
): Promise<{ data?: Task; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await createTask(input);
  if (!res.error) {
    // Spec 14 — fan a notification to the assignee if they're a
    // team member with a matching auth.users row. Best-effort so
    // notification failures don't block task creation.
    if (res.data?.assignee?.trim()) {
      await notifyAssignee({
        assigneeName: res.data.assignee,
        taskId: res.data.id,
        taskTitle: res.data.title,
        verb: "הוקצתה לך",
      });
    }
    touch();
  }
  return res;
}

/**
 * Bulk-import tasks from parsed spreadsheet rows (keyed by task column key).
 * Rows without a title are skipped. Returns created + skipped counts.
 */
export async function importTasksAction(
  rows: Record<string, string>[],
  customFields: { id: string }[] = [],
): Promise<{ created: number; skipped: number; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { created: 0, skipped: 0, error: gate };
  const inputs = rows
    .map((r) => importedRowToTaskInput(r, customFields))
    .filter((t): t is NonNullable<typeof t> => t !== null);
  const skipped = rows.length - inputs.length;

  if (inputs.length === 0) {
    return { created: 0, skipped, error: "לא נמצאו שורות עם כותרת משימה" };
  }

  const res = await createTasks(inputs);
  if (res.error) return { created: 0, skipped, error: res.error };
  touch();
  return { created: res.created, skipped };
}

export async function updateTaskAction(
  id: string,
  patch: Partial<TaskInput>,
): Promise<{ data?: Task; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updateTask(id, patch);
  if (!res.error) {
    // Spec 14 — when the assignee CHANGES, notify the new one. We
    // only fire when `assignee` is in the patch (so a non-assignee
    // edit doesn't spam) AND the value is non-empty.
    if (patch.assignee && patch.assignee.trim() && res.data) {
      await notifyAssignee({
        assigneeName: patch.assignee,
        taskId: res.data.id,
        taskTitle: res.data.title,
        verb: "הוקצתה לך מחדש",
      });
    }
    touch();
  }
  return res;
}

/**
 * Spec 14 — look up an assignee by name in `team_members`, find the
 * matching `auth.users` row (joined by email), and fan a notification
 * to them. Silent no-op when the assignee isn't a team member or
 * doesn't have a matching auth account — the task assignment is
 * still meaningful for free-text assignees (e.g. "אני"), there's
 * just nobody on the other end to notify.
 */
async function notifyAssignee(opts: {
  assigneeName: string;
  taskId: string;
  taskTitle: string;
  verb: string;
}): Promise<void> {
  try {
    const supabase = await createClient();
    // 1. Resolve assignee name → team_member row → email.
    const { data: member } = await supabase
      .from("team_members")
      .select("email")
      .eq("full_name", opts.assigneeName.trim())
      .maybeSingle();
    if (!member?.email) return;
    // 2. Resolve email → auth.users id. We don't have access to
    //    `auth.users` directly from client-side queries, but `profiles`
    //    mirrors the auth user id and email, so we use that.
    const { data: profile } = await supabase
      .from("profiles")
      .select("id")
      .eq("email", member.email)
      .maybeSingle();
    if (!profile?.id) return;
    // 3. Fan the notification out.
    await createNotification({
      userId: profile.id,
      type: "task.assigned",
      title: `משימה ${opts.verb}`,
      body: opts.taskTitle,
      linkUrl: `/dashboard/tasks?openTask=${opts.taskId}`,
    });
  } catch (err) {
    console.warn("[notifyAssignee] notification fan-out failed:", err);
  }
}

/**
 * BUG-007 — deletes immediately. The returned snapshot is what
 * `restoreTasksAction` needs for the toast's undo; callers that don't offer
 * undo just ignore it.
 */
export async function deleteTasksAction(
  ids: string[],
): Promise<{ error?: string; snapshot?: DeletedTasksSnapshot }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteTasksWithSnapshot(ids);
  if (!res.error) touch();
  return res;
}

/** Undo for `deleteTasksAction`: re-inserts the tasks with the same ids. */
export async function restoreTasksAction(
  snapshot: DeletedTasksSnapshot,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await restoreDeletedTasks(snapshot);
  if (!res.error) touch();
  return res;
}

export async function setTasksStatusAction(
  ids: string[],
  status: TaskStatus,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await setTasksStatus(ids, status);
  if (!res.error) touch();
  return res;
}

export async function getTaskActivitiesAction(
  taskId: string,
): Promise<TaskActivity[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  return listTaskActivities(taskId);
}

/**
 * Author/role come from the session, not the caller — see
 * `getCurrentActor`. Call sites previously passed a hardcoded role
 * string, so the timeline showed a label that was not the writer's.
 */
export async function createTaskActivityAction(
  taskId: string,
  body: string,
  occurredAt?: string,
): Promise<{ data?: TaskActivity; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const { author, role } = await getCurrentActor();
  const res = await createTaskActivity(taskId, body, author, role, occurredAt);
  if (!res.error) touch();
  return res;
}

export async function updateTaskActivityAction(
  id: string,
  patch: { body?: string; occurredAt?: string },
): Promise<{ data?: TaskActivity; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updateTaskActivity(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deleteTaskActivityAction(
  id: string,
): Promise<{ error?: string; snapshot?: Record<string, unknown> }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteTaskActivityWithSnapshot(id);
  if (!res.error) touch();
  return res;
}

/** Undo for `deleteTaskActivityAction`. */
export async function restoreTaskActivityAction(
  snapshot: Record<string, unknown>,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await restoreTaskActivity(snapshot);
  if (!res.error) touch();
  return res;
}
