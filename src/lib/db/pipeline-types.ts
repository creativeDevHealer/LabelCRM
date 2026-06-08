/** Client-safe pipeline (process) types — no server imports. */

/* =========================================================================
 * Stages — kanban columns. Each stage has a semantic TYPE that drives both
 * its display color and which bottom-segment it rolls up into.
 * ======================================================================= */

export type PipelineStageType =
  | "start"
  | "process"
  | "pause"
  | "success"
  | "failure"
  | "irrelevant";

export const STAGE_TYPES: Record<
  PipelineStageType,
  { label: string; color: string }
> = {
  start: { label: "התחלה", color: "#A6E22D" },
  process: { label: "תהליך", color: "#7DD3FC" },
  pause: { label: "השהייה", color: "#F472B6" },
  success: { label: "הצלחה", color: "#8B9BFF" },
  failure: { label: "ללא הצלחה", color: "#FCA5A5" },
  irrelevant: { label: "חוסר רלוונטיות", color: "#94A3B8" },
};

export const STAGE_TYPE_ORDER: PipelineStageType[] = [
  "start",
  "process",
  "pause",
  "success",
  "failure",
  "irrelevant",
];

/** Default type for stages persisted before the `type` field existed. */
export const FALLBACK_STAGE_TYPE: PipelineStageType = "process";

export function stageColor(stage: PipelineStage): string {
  const t = stage.type ?? FALLBACK_STAGE_TYPE;
  return STAGE_TYPES[t]?.color ?? stage.color;
}

export function stageType(stage: PipelineStage): PipelineStageType {
  return stage.type ?? FALLBACK_STAGE_TYPE;
}

export type PipelineStage = {
  /** Stable id referenced by pipeline_items.stage_key. Kebab/snake-case. */
  key: string;
  label: string;
  type?: PipelineStageType;
  color: string;
};

export const DEFAULT_PIPELINE_STAGES: PipelineStage[] = [
  { key: "new", label: "ליד חדש", type: "start", color: STAGE_TYPES.start.color },
  { key: "follow_up", label: "פולו-אפ", type: "process", color: STAGE_TYPES.process.color },
  { key: "quote", label: "הצעת מחיר", type: "process", color: STAGE_TYPES.process.color },
  { key: "close", label: "סגירה", type: "success", color: STAGE_TYPES.success.color },
];

/* =========================================================================
 * Statuses — INDEPENDENT from stages. A ticket can sit in a stage AND have
 * a separate status (e.g. stage="follow_up", status="ממתין ללקוח").
 * ======================================================================= */

export type PipelineStatus = {
  key: string;
  label: string;
  color: string;
};

export const DEFAULT_PIPELINE_STATUSES: PipelineStatus[] = [
  { key: "new",         label: "חדש",          color: "#7DD3FC" },
  { key: "in_progress", label: "בטיפול",       color: "#A6E22D" },
  { key: "waiting",     label: "ממתין ללקוח",  color: "#F59E0B" },
  { key: "docs",        label: "ממתין למסמכים", color: "#F472B6" },
  { key: "done",        label: "הושלם",        color: "#8B9BFF" },
  { key: "canceled",    label: "בוטל",         color: "#94A3B8" },
];

/** Color palette offered by the status color-swatch picker. */
export const STATUS_COLOR_PALETTE: string[] = [
  "#7DD3FC", // sky
  "#A6E22D", // lime
  "#F59E0B", // amber
  "#F472B6", // pink
  "#8B9BFF", // indigo
  "#FCA5A5", // red-rose
  "#94A3B8", // slate
  "#D8B4FE", // purple
  "#34D399", // emerald
  "#FBBF24", // yellow
];

/* =========================================================================
 * Dynamic Fields — schema-defined by the user per pipeline.
 * ======================================================================= */

export type DynamicFieldType =
  | "text"
  | "number"
  | "currency"
  | "date"
  | "dropdown"
  | "multi"
  | "checkbox"
  | "boolean";

export const DYNAMIC_FIELD_TYPE_LABEL: Record<DynamicFieldType, string> = {
  text: "טקסט",
  number: "מספר",
  currency: "מטבע (₪)",
  date: "תאריך",
  dropdown: "רשימה נפתחת",
  multi: "בחירה מרובה",
  checkbox: "תיבת סימון",
  boolean: "כן / לא",
};

export type DynamicFieldDef = {
  key: string;
  label: string;
  type: DynamicFieldType;
  /** Only for dropdown / multi. */
  options?: string[];
};

/* =========================================================================
 * Pipeline + items
 * ======================================================================= */

export type Pipeline = {
  id: string;
  name: string;
  description: string;
  stages: PipelineStage[];
  statuses: PipelineStatus[];
  fieldDefs: DynamicFieldDef[];
  position: number;
  createdAt: string;
};

export type PipelineInput = {
  name?: string;
  description?: string;
  stages?: PipelineStage[];
  statuses?: PipelineStatus[];
  fieldDefs?: DynamicFieldDef[];
  position?: number;
};

export type PipelineItemPriority =
  | "קריטית"
  | "גבוהה"
  | "בינונית"
  | "נמוכה";

export const PIPELINE_PRIORITIES: PipelineItemPriority[] = [
  "קריטית",
  "גבוהה",
  "בינונית",
  "נמוכה",
];

export const PRIORITY_CONFIG: Record<
  PipelineItemPriority,
  { bg: string; fg: string; dot: string }
> = {
  // קריטית sits above גבוהה — deeper red, white-readable foreground on the
  // pill to stand apart at-a-glance from the lighter pink "high" tier.
  קריטית: { bg: "#FEE2E2", fg: "#991B1B", dot: "#DC2626" },
  גבוהה: { bg: "#FFE4EC", fg: "#C81E4E", dot: "#F0357E" },
  בינונית: { bg: "#FFF0E0", fg: "#0F1115", dot: "#F59E0B" },
  נמוכה: { bg: "#EEF0FF", fg: "#475467", dot: "#8B9BFF" },
};

/** Per-row value bag for dynamic fields. Type per def: text/dropdown=string,
 *  number/currency=number, date=string("YYYY-MM-DD"), checkbox/boolean=boolean,
 *  multi=string[]. */
export type DynamicFieldValue =
  | string
  | number
  | boolean
  | string[]
  | null;

export type CustomFieldValue = DynamicFieldValue;

export type PipelineItem = {
  id: string;
  pipelineId: string;
  title: string;
  description: string;
  stageKey: string;
  statusKey: string;
  contactId: string | null;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  source: string;
  assigneeId: string | null;
  assignee: string;
  priority: PipelineItemPriority;
  valueAmount: number | null;
  /** "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM". */
  deadline: string | null;
  followUpAt: string | null;
  reminderAt: string | null;
  lastStageChangeAt: string;
  lastStatusChangeAt: string;
  position: number;
  customFields: Record<string, DynamicFieldValue>;
  createdBy: string | null;
  createdAt: string;
};

export type PipelineItemInput = {
  pipelineId?: string;
  title?: string;
  description?: string;
  stageKey?: string;
  statusKey?: string;
  contactId?: string | null;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
  source?: string;
  assigneeId?: string | null;
  assignee?: string;
  priority?: PipelineItemPriority;
  valueAmount?: number | null;
  deadline?: string | null;
  followUpAt?: string | null;
  reminderAt?: string | null;
  position?: number;
  customFields?: Record<string, DynamicFieldValue>;
};

export type PipelineItemActivity = {
  id: string;
  author: string;
  role: string;
  body: string;
  occurredAt: string;
};

export type PipelineItemAttachment = {
  id: string;
  itemId: string;
  name: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
};

/* =========================================================================
 * Helpers — status lookups, list columns, sorting, grouping.
 * ======================================================================= */

export function findStatus(
  pipeline: Pipeline | null | undefined,
  key: string | null | undefined,
): PipelineStatus | null {
  if (!pipeline || !key) return null;
  return pipeline.statuses.find((s) => s.key === key) ?? null;
}

export function statusColor(
  pipeline: Pipeline | null | undefined,
  key: string | null | undefined,
): string {
  return findStatus(pipeline, key)?.color ?? "#94A3B8";
}

export function statusLabel(
  pipeline: Pipeline | null | undefined,
  key: string | null | undefined,
): string {
  return findStatus(pipeline, key)?.label ?? key ?? "—";
}

/** Table column keys for the list view. `dyn:<key>` for dynamic fields. */
export type PipelineColKey =
  | "title"
  | "stage"
  | "status"
  | "contact"
  | "assignee"
  | "value"
  | "priority"
  | "source"
  | "deadline"
  | "followUpAt"
  | "reminderAt"
  | "lastStatusChangeAt"
  | "description"
  | "createdAt"
  | `dyn:${string}`;

export const PIPELINE_COLUMNS: { key: PipelineColKey; label: string }[] = [
  { key: "title", label: "שם הזדמנות" },
  { key: "stage", label: "שלב" },
  { key: "status", label: "סטטוס" },
  { key: "contact", label: "איש קשר" },
  { key: "value", label: "סה\"כ שווי (₪)" },
  { key: "assignee", label: "מטפל" },
  { key: "priority", label: "דחיפות" },
  { key: "source", label: "מקור" },
  { key: "followUpAt", label: "תאריך פולו-אפ" },
  { key: "deadline", label: "תאריך לביצוע" },
  { key: "reminderAt", label: "תזכורת" },
  { key: "lastStatusChangeAt", label: "שינוי סטטוס אחרון" },
  { key: "description", label: "תיאור" },
  { key: "createdAt", label: "תאריך יצירה" },
];

export const PIPELINE_COLUMN_LABEL = Object.fromEntries(
  PIPELINE_COLUMNS.map((c) => [c.key, c.label]),
) as Record<string, string>;

export function dynamicColLabel(field: DynamicFieldDef): string {
  return field.label || field.key;
}

export function pipelineColumnLabel(
  key: PipelineColKey,
  pipeline?: Pipeline | null,
): string {
  if (key.startsWith("dyn:")) {
    const k = key.slice(4);
    const f = pipeline?.fieldDefs.find((d) => d.key === k);
    return f ? dynamicColLabel(f) : k;
  }
  return PIPELINE_COLUMN_LABEL[key] ?? key;
}

export function pipelineColumnValue(
  item: PipelineItem,
  key: PipelineColKey,
  pipeline?: Pipeline | null,
  formatDate?: (iso: string | null) => string,
): string {
  if (key.startsWith("dyn:")) {
    const k = key.slice(4);
    const v = item.customFields?.[k];
    if (v == null) return "";
    if (Array.isArray(v)) return v.join(", ");
    if (typeof v === "boolean") return v ? "כן" : "לא";
    return String(v);
  }
  switch (key) {
    case "title":
      return item.title;
    case "stage":
      return item.stageKey;
    case "status":
      return statusLabel(pipeline, item.statusKey);
    case "contact":
      return item.contactName || item.contactPhone || item.contactEmail;
    case "assignee":
      return item.assignee;
    case "value":
      return item.valueAmount != null ? String(item.valueAmount) : "";
    case "priority":
      return item.priority;
    case "source":
      return item.source;
    case "deadline":
      return formatDate ? formatDate(item.deadline) : item.deadline ?? "";
    case "followUpAt":
      return formatDate ? formatDate(item.followUpAt) : item.followUpAt ?? "";
    case "reminderAt":
      return formatDate ? formatDate(item.reminderAt) : item.reminderAt ?? "";
    case "lastStatusChangeAt":
      return formatDate
        ? formatDate(item.lastStatusChangeAt)
        : item.lastStatusChangeAt;
    case "description":
      return item.description;
    case "createdAt":
      return formatDate ? formatDate(item.createdAt) : item.createdAt;
  }
  return "";
}

/** Free-text search — covers the spec's search list. */
export function pipelineItemMatchesTextSearch(
  item: PipelineItem,
  query: string,
  pipeline?: Pipeline | null,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const parts = [
    item.title,
    item.description,
    item.contactName,
    item.contactPhone,
    item.contactEmail,
    item.assignee,
    item.source,
    item.priority,
    statusLabel(pipeline, item.statusKey),
  ];
  for (const v of Object.values(item.customFields ?? {})) {
    if (v == null) continue;
    if (Array.isArray(v)) parts.push(v.join(" "));
    else parts.push(String(v));
  }
  return parts.join(" ").toLowerCase().includes(q);
}

/* =========================================================================
 * Sort + group keys for the list view.
 * ======================================================================= */

export type PipelineSortKey =
  | "title"
  | "createdAt"
  | "updatedAt"
  | "followUpAt"
  | "deadline"
  | "value";

export const PIPELINE_SORT_KEYS: { key: PipelineSortKey; label: string }[] = [
  { key: "title", label: "שם" },
  { key: "createdAt", label: "תאריך יצירה" },
  { key: "updatedAt", label: "תאריך עדכון" },
  { key: "followUpAt", label: "תאריך פולו-אפ" },
  { key: "deadline", label: "תאריך לביצוע" },
  { key: "value", label: "שווי" },
];

export type PipelineGroupKey =
  | "none"
  | "stage"
  | "status"
  | "followUpAt"
  | "createdAt";

export const PIPELINE_GROUP_KEYS: { key: PipelineGroupKey; label: string }[] = [
  { key: "none", label: "ללא קיבוץ" },
  { key: "stage", label: "לפי שלב" },
  { key: "status", label: "לפי סטטוס" },
  { key: "followUpAt", label: "לפי תאריך פולו-אפ" },
  { key: "createdAt", label: "לפי תאריך יצירה" },
];

/* =========================================================================
 * Fast-filter classification — Today/Tomorrow/Week/Late by follow-up date.
 * ======================================================================= */
export type FollowUpBucket = "today" | "tomorrow" | "week" | "late";

export function followUpBucket(item: PipelineItem): FollowUpBucket | null {
  if (!item.followUpAt) return null;
  const [datePart] = item.followUpAt.split("T");
  const due = new Date(datePart);
  if (Number.isNaN(due.getTime())) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dueDay = new Date(due.getFullYear(), due.getMonth(), due.getDate());
  const diff = Math.round((+dueDay - +today) / 86400000);
  if (diff < 0) return "late";
  if (diff === 0) return "today";
  if (diff === 1) return "tomorrow";
  if (diff <= 7) return "week";
  return null;
}
