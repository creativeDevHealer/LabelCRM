/** Client-safe task types (no server imports). */

export type TaskStatus = "פתוח" | "בתהליך" | "הושלם" | "בוטל";
export type TaskPriority = "קריטית" | "גבוהה" | "בינונית" | "נמוכה";
export type LinkedEntityType = "" | "contact" | "pipeline";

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
