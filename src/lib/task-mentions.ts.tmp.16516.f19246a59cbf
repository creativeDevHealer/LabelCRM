import type { MentionOption } from "@/components/dashboard/ActivityComposer";
import type { Contact } from "@/lib/db/contact-types";
import { contactTypeLabel } from "@/lib/db/contact-types";
import type { Task } from "@/lib/db/task-types";

export const TASK_ASSIGNEE_OPTIONS = [
  "עומר אדם",
  "דנה לוי",
  "שירה גבאי",
  "אדיר כהן",
] as const;

export function buildTaskMentionOptions(
  contacts: Contact[],
  tasks: Task[],
): MentionOption[] {
  const team: MentionOption[] = TASK_ASSIGNEE_OPTIONS.map((name, i) => ({
    id: `team-${i}`,
    label: name,
    kind: "חבר צוות",
  }));

  const clients: MentionOption[] = contacts.map((c) => ({
    id: c.id,
    label: c.fullName,
    kind: contactTypeLabel(c.type),
  }));

  const pipelineNames = [
    ...new Set(
      tasks
        .filter((t) => t.linkedEntityType === "pipeline" && t.linkedEntity.trim())
        .map((t) => t.linkedEntity.trim()),
    ),
  ];
  const pipelines: MentionOption[] = pipelineNames.map((name, i) => ({
    id: `pipeline-${i}`,
    label: name,
    kind: "תהליך",
  }));

  return [...team, ...clients, ...pipelines];
}

/** Task free-search — scans every field (case-insensitive), incl. custom columns. */
export function taskMatchesTextSearch(
  task: Task,
  query: string,
  customFields: { id: string; type: string }[] = [],
  formatDate?: (iso: string | null) => string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const textFields = [
    task.title,
    task.description,
    task.status,
    task.priority,
    task.assignee,
    task.linkedEntity,
  ];
  if (textFields.some((f) => f.toLowerCase().includes(q))) return true;
  const dates = [task.dueDate, task.reminderAt, task.createdAt];
  for (const d of dates) {
    const text = formatDate ? formatDate(d) : (d ?? "");
    if (text.toLowerCase().includes(q)) return true;
  }
  for (const cf of customFields) {
    const v = task.customFields?.[cf.id];
    if (v != null && String(v).toLowerCase().includes(q)) return true;
  }
  return false;
}
