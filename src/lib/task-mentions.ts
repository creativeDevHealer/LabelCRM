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

/** Task table search — text fields only (not status / priority / dates). */
export function taskMatchesTextSearch(task: Task, query: string): boolean {
  const q = query.trim();
  if (!q) return true;
  return (
    task.title.includes(q) ||
    task.description.includes(q) ||
    task.assignee.includes(q) ||
    task.linkedEntity.includes(q)
  );
}
