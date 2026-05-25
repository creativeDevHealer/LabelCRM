"use server";

import { revalidatePath } from "next/cache";
import {
  createTask,
  updateTask,
  deleteTasks,
  setTasksStatus,
  listTaskActivities,
  createTaskActivity,
  updateTaskActivity,
  deleteTaskActivity,
  type Task,
  type TaskInput,
  type TaskStatus,
  type TaskActivity,
} from "@/lib/db/tasks";

const touch = () => revalidatePath("/dashboard/tasks");

export async function createTaskAction(
  input: TaskInput,
): Promise<{ data?: Task; error?: string }> {
  const res = await createTask(input);
  if (!res.error) touch();
  return res;
}

export async function updateTaskAction(
  id: string,
  patch: Partial<TaskInput>,
): Promise<{ data?: Task; error?: string }> {
  const res = await updateTask(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deleteTasksAction(
  ids: string[],
): Promise<{ error?: string }> {
  const res = await deleteTasks(ids);
  if (!res.error) touch();
  return res;
}

export async function setTasksStatusAction(
  ids: string[],
  status: TaskStatus,
): Promise<{ error?: string }> {
  const res = await setTasksStatus(ids, status);
  if (!res.error) touch();
  return res;
}

export async function getTaskActivitiesAction(
  taskId: string,
): Promise<TaskActivity[]> {
  return listTaskActivities(taskId);
}

export async function createTaskActivityAction(
  taskId: string,
  body: string,
  author = "",
  role = "",
  occurredAt?: string,
): Promise<{ data?: TaskActivity; error?: string }> {
  const res = await createTaskActivity(taskId, body, author, role, occurredAt);
  if (!res.error) touch();
  return res;
}

export async function updateTaskActivityAction(
  id: string,
  patch: { body?: string; occurredAt?: string },
): Promise<{ data?: TaskActivity; error?: string }> {
  const res = await updateTaskActivity(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deleteTaskActivityAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await deleteTaskActivity(id);
  if (!res.error) touch();
  return res;
}
