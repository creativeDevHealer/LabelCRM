/** Client-safe task types (no server imports). */

export type TaskStatus = "פתוח" | "בתהליך" | "הושלם" | "בוטל";
export type TaskPriority = "קריטית" | "גבוהה" | "בינונית" | "נמוכה";
export type LinkedEntityType = "" | "contact" | "pipeline";

export const TASK_STATUSES: TaskStatus[] = ["פתוח", "בתהליך", "הושלם", "בוטל"];
export const TASK_PRIORITIES: TaskPriority[] = [
  "קריטית",
  "גבוהה",
  "בינונית",
  "נמוכה",
];

/** User-defined custom-column value (mirrors the contacts custom fields). */
export type CustomFieldValue = string | number | null;

export type Task = {
  id: string;
  title: string;
  description: string;
  dueDate: string | null;
  reminderAt: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assignee: string;
  linkedEntity: string;
  linkedContactId: string | null;
  linkedEntityType: LinkedEntityType;
  customFields: Record<string, CustomFieldValue>;
  createdAt: string;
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
  linkedContactId?: string | null;
  linkedEntityType?: LinkedEntityType;
  customFields?: Record<string, CustomFieldValue>;
};

export type TaskActivity = {
  id: string;
  author: string;
  role: string;
  body: string;
  occurredAt: string;
};

/** Best-effort ISO coercion for imported date cells; null when unparseable. */
function coerceIsoDate(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/**
 * Map a spreadsheet row (keyed by task column key, as produced by the import
 * dialog's column mapping) into a `TaskInput`. Returns null for rows with no
 * title so importers can skip blank lines. Client-safe (pure).
 */
export function importedRowToTaskInput(
  row: Record<string, string>,
  customFields: { id: string }[] = [],
): TaskInput | null {
  const get = (k: string) => (row[k] ?? "").trim();

  const title = get("title");
  if (!title) return null;

  const rawStatus = get("status");
  const status = TASK_STATUSES.includes(rawStatus as TaskStatus)
    ? (rawStatus as TaskStatus)
    : undefined;

  const rawPriority = get("priority");
  const priority = TASK_PRIORITIES.includes(rawPriority as TaskPriority)
    ? (rawPriority as TaskPriority)
    : undefined;

  const customFieldValues: Record<string, CustomFieldValue> = {};
  for (const cf of customFields) {
    const v = get(cf.id);
    if (v) customFieldValues[cf.id] = v;
  }

  return {
    title,
    description: get("description") || undefined,
    dueDate: coerceIsoDate(get("dueDate")),
    reminderAt: coerceIsoDate(get("reminderAt")),
    status,
    priority,
    assignee: get("assignee") || undefined,
    linkedEntity: get("linkedEntity") || undefined,
    customFields: customFieldValues,
  };
}
