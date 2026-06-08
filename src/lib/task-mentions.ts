import type { MentionOption } from "@/components/dashboard/ActivityComposer";
import type { Contact } from "@/lib/db/contact-types";
import { contactTypeLabel } from "@/lib/db/contact-types";
import type { PipelineItem } from "@/lib/db/pipeline-types";
import type { Task } from "@/lib/db/task-types";

export const TASK_ASSIGNEE_OPTIONS = [
  "עומר אדם",
  "דנה לוי",
  "שירה גבאי",
  "אדיר כהן",
] as const;

/** Build the hardcoded team-member mention rows. Synthetic ids
 *  (`team-N`) are intentional — the mention renderer treats them as
 *  non-navigable since there's no real user record to open. */
function teamMentionOptions(): MentionOption[] {
  return TASK_ASSIGNEE_OPTIONS.map((name, i) => ({
    id: `team-${i}`,
    label: name,
    kind: "חבר צוות",
  }));
}

/** Map contacts → mention options. The real contact id is preserved so
 *  the mention renderer can route clicks to
 *  `/dashboard/contacts?openContact=<id>`. */
function contactMentionOptions(contacts: Contact[]): MentionOption[] {
  return contacts.map((c) => ({
    id: c.id,
    label: c.fullName,
    kind: contactTypeLabel(c.type),
  }));
}

/**
 * Map opportunities (real PipelineItem rows) → mention options. The kind
 * label is "הזדמנות" (opportunity), NOT "תהליך" (process) — a process is
 * the funnel definition, an opportunity is one deal/lead inside it, and
 * the renderer / route open the latter. The PipelineItem id is preserved
 * so clicks route to `/dashboard/pipeline?openItem=<id>`.
 */
function opportunityMentionOptions(items: PipelineItem[]): MentionOption[] {
  return items.map((it) => ({
    id: it.id,
    label: it.title,
    kind: "הזדמנות",
  }));
}

/**
 * Map tasks → mention options. The kind label is "משימה" (task) and the
 * Task id is preserved so clicks route to `/dashboard/tasks?openTask=<id>`.
 */
function taskMentionOptions(tasks: Task[]): MentionOption[] {
  return tasks.map((t) => ({
    id: t.id,
    label: t.title,
    kind: "משימה",
  }));
}

/**
 * Generalised "what can be @-mentioned in an activity" builder. Combines
 * team members, real contacts, real opportunities, and real tasks into a
 * single list the ActivityComposer and `renderActivityBody` both consume.
 * Callers pass whichever lists they have in scope — missing inputs just
 * drop the corresponding section.
 *
 * The four categories surfaced by this builder map directly to the spec:
 *   - Users        → kind "חבר צוות"
 *   - Contacts     → kind = contact type label (לקוח, ליד, ספק, …)
 *   - Opportunities→ kind "הזדמנות"
 *   - Entities     → kind "משימה" (i.e. tasks)
 */
export function buildMentionOptions(opts: {
  contacts?: Contact[];
  opportunities?: PipelineItem[];
  tasks?: Task[];
}): MentionOption[] {
  return [
    ...teamMentionOptions(),
    ...contactMentionOptions(opts.contacts ?? []),
    ...opportunityMentionOptions(opts.opportunities ?? []),
    ...taskMentionOptions(opts.tasks ?? []),
  ];
}

/**
 * Fallback builder used by the tasks view when the PipelineItem list
 * isn't in scope. Generates synthetic opportunity-N entries from each
 * task's `linkedEntity` label so autocomplete still surfaces those
 * names. The mention renderer treats synthetic ids as non-navigable —
 * once a real PipelineItem list is available the caller should switch
 * to `buildMentionOptions({ opportunities })` instead.
 *
 * `allTasks` here is also threaded so tasks can mention each other.
 */
export function buildTaskMentionOptions(
  contacts: Contact[],
  tasks: Task[],
): MentionOption[] {
  const opportunityNames = [
    ...new Set(
      tasks
        .filter(
          (t) => t.linkedEntityType === "pipeline" && t.linkedEntity.trim(),
        )
        .map((t) => t.linkedEntity.trim()),
    ),
  ];
  const syntheticOpportunities: MentionOption[] = opportunityNames.map(
    (name, i) => ({
      id: `opportunity-${i}`,
      label: name,
      kind: "הזדמנות",
    }),
  );
  return [
    ...teamMentionOptions(),
    ...contactMentionOptions(contacts),
    ...syntheticOpportunities,
    ...taskMentionOptions(tasks),
  ];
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
