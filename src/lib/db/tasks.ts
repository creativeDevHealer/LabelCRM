import { createClient } from "@/lib/supabase/server";

export type TaskStatus = "פתוח" | "בתהליך" | "הושלם" | "בוטל";
export type TaskPriority = "גבוהה" | "בינונית" | "נמוכה";

/** App-shaped task (camelCase) consumed by the UI. */
export type Task = {
  id: string;
  title: string;
  description: string;
  dueDate: string | null; // ISO date (yyyy-mm-dd) or null
  reminderAt: string | null; // ISO timestamp or null
  status: TaskStatus;
  priority: TaskPriority;
  assignee: string;
  linkedEntity: string;
  createdAt: string; // ISO timestamp
};

export type TaskInput = {
  title: string;
  description?: string;
  dueDate?: string | null;
  reminderAt?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  assignee?: string;
  linkedEntity?: string;
};

export type TaskActivity = {
  id: string;
  author: string;
  role: string;
  body: string;
  occurredAt: string;
};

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
  created_at: string;
};

const SELECT =
  "id, title, description, due_date, reminder_at, status, priority, assignee, linked_entity, created_at";

function rowToTask(r: TaskRow): Task {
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
    createdAt: r.created_at,
  };
}

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

export async function listTasks(): Promise<Task[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tasks")
    .select(SELECT)
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return (data as TaskRow[]).map(rowToTask);
}

export async function createTask(
  input: TaskInput,
): Promise<{ data?: Task; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tasks")
    .insert({
      user_id: userId,
      title: input.title,
      description: input.description ?? "",
      due_date: input.dueDate || null,
      reminder_at: input.reminderAt || null,
      status: input.status ?? "פתוח",
      priority: input.priority ?? "בינונית",
      assignee: input.assignee ?? "",
      linked_entity: input.linkedEntity ?? "",
    })
    .select(SELECT)
    .single();

  if (error || !data) return { error: error?.message ?? "יצירת משימה נכשלה" };
  return { data: rowToTask(data as TaskRow) };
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

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tasks")
    .update(row)
    .eq("id", id)
    .select(SELECT)
    .single();

  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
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
): Promise<{ data?: TaskActivity; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("task_activities")
    .insert({ user_id: userId, task_id: taskId, body, author, role })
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
