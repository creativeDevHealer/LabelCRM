/** Client-safe pipeline (process) types — no server imports. */

/* =========================================================================
 * Spec 5.3 — Status / Stage refactor.
 *
 * The previous model carried TWO axes per item:
 *   - `stage_key` (kanban column)        — e.g. "Follow Up"
 *   - `status_key` (separate state)      — e.g. "ממתין ללקוח"
 * which confused users.
 *
 * The new model collapses to a SINGLE axis:
 *   - `stageKey` (still the DB column) IS the kanban column AND the
 *     only status the item carries. UI label is "שלב" / "סטטוס"
 *     depending on context — same thing.
 *   - Each stage belongs to a `LifecycleCategory` — the higher-level
 *     lifecycle banner (Start / In Progress / On Hold / Success /
 *     Failure).
 *
 * The legacy `PipelineStatus` system + `Pipeline.statuses` + the
 * `pipeline_items.status_key` column were dropped in migration
 * `20260610180000_pipeline_drop_statuses.sql`. Unique custom status
 * labels were promoted to stages during the migration so users
 * didn't lose data.
 *
 * `PipelineStageType` stays alive as the persisted enum on each
 * stage (6 values, including `irrelevant`) — it drives both the
 * `LifecycleCategory` projection and the System Default Filters
 * (which need to distinguish `irrelevant` from `failure`).
 * ======================================================================= */

export type LifecycleCategory =
  | "start"
  | "in_progress"
  | "on_hold"
  | "success"
  | "failure";

export const LIFECYCLE_CATEGORIES: Record<
  LifecycleCategory,
  { label: string; color: string }
> = {
  start: { label: "התחלה", color: "#A6E22D" },
  in_progress: { label: "בתהליך", color: "#7DD3FC" },
  on_hold: { label: "השהייה", color: "#F472B6" },
  success: { label: "הצלחה", color: "#8B9BFF" },
  failure: { label: "כישלון", color: "#FCA5A5" },
};

export const LIFECYCLE_CATEGORY_ORDER: LifecycleCategory[] = [
  "start",
  "in_progress",
  "on_hold",
  "success",
  "failure",
];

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
  process: { label: "בתהליך", color: "#7DD3FC" },
  pause: { label: "השהייה", color: "#F472B6" },
  success: { label: "הצלחה", color: "#8B9BFF" },
  failure: { label: "כישלון", color: "#FCA5A5" },
  irrelevant: { label: "לא רלוונטי", color: "#94A3B8" },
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

/** Project the (possibly more granular) `PipelineStageType` onto the
 *  spec's 5-category lifecycle. Used everywhere the UI shows the
 *  lifecycle banner above kanban columns / list groupings. */
export function stageLifecycleCategory(
  stage: PipelineStage,
): LifecycleCategory {
  const t = stage.type ?? FALLBACK_STAGE_TYPE;
  switch (t) {
    case "start":
      return "start";
    case "process":
      return "in_progress";
    case "pause":
      return "on_hold";
    case "success":
      return "success";
    case "failure":
      return "failure";
    case "irrelevant":
      // Legacy bucket — fold into failure since the new spec doesn't
      // have a separate "irrelevant" lifecycle category.
      return "failure";
  }
}

/* ===========================================================================
 * System Default Filters — Spec "System Default Filters"
 *
 * The four built-in segment tabs at the bottom of the pipeline view
 * automatically slice items by the stage's OUTCOME TYPE
 * (PipelineStageType, NOT LifecycleCategory — those are different
 * resolutions and "irrelevant" is its own outcome distinct from
 * "failure"). These are SYSTEM-OWNED and can't be renamed or deleted
 * by the user. Custom user segments live alongside them.
 *
 * The mapping is:
 *   פרויקטים פעילים → stage.type ∉ {success, failure, irrelevant}
 *   הצלחה            → stage.type === "success"
 *   ללא הצלחה        → stage.type === "failure"
 *   לא רלוונטי       → stage.type === "irrelevant"
 *
 * Each predicate runs AFTER the user's free-text + filter chain so
 * the user can still combine system tabs with custom filters.
 * ========================================================================= */

export type SystemSegmentKey =
  | "active"
  | "won"
  | "lost"
  | "not_relevant";

export const SYSTEM_SEGMENT_LABELS: Record<SystemSegmentKey, string> = {
  active: "פרויקטים פעילים",
  won: "הצלחה",
  lost: "ללא הצלחה",
  not_relevant: "לא רלוונטי",
};

/** Older display labels for system segments that may still be persisted
 *  (e.g. in the pipeline view's localStorage segment list). Terminology
 *  renames land here so stored strings keep resolving to the right
 *  system segment. */
export const LEGACY_SYSTEM_SEGMENT_LABELS: Record<string, SystemSegmentKey> = {
  "הזדמנויות פעילות": "active",
};

/** Order the tabs render in (matches the previous DEFAULT_PIPELINE_SEGMENTS). */
export const SYSTEM_SEGMENT_ORDER: SystemSegmentKey[] = [
  "active",
  "won",
  "lost",
  "not_relevant",
];

/** Look up a system segment by its (Hebrew) display label. Used to
 *  recognise legacy `DEFAULT_PIPELINE_SEGMENTS` entries that were
 *  stored as strings before the spec was wired. */
export function systemSegmentForLabel(
  label: string,
): SystemSegmentKey | null {
  for (const k of SYSTEM_SEGMENT_ORDER) {
    if (SYSTEM_SEGMENT_LABELS[k] === label) return k;
  }
  return LEGACY_SYSTEM_SEGMENT_LABELS[label] ?? null;
}

/** True iff the pipeline item belongs in the given system segment.
 *  Reads the item's current stage's `type` directly from the supplied
 *  pipeline. When no pipeline is supplied (defensive — shouldn't
 *  happen in the actual view) only the `active` predicate succeeds,
 *  matching the historic "default to active opportunities" behavior. */
/**
 * Whether a stage belongs to a system segment.
 *
 * A system segment IS a set of stage types — an item's segment is decided
 * entirely by which stage it sits in. Exposing that at stage level lets the
 * kanban board show only the columns the active segment can contain, instead
 * of rendering every column and filtering the cards out of them (which looked
 * like the data had disappeared).
 */
export function stageTypeMatchesSystemSegment(
  segment: SystemSegmentKey,
  type: PipelineStageType,
): boolean {
  switch (segment) {
    case "won":
      return type === "success";
    case "lost":
      return type === "failure";
    case "not_relevant":
      return type === "irrelevant";
    case "active":
      return (
        type !== "success" && type !== "failure" && type !== "irrelevant"
      );
  }
}

export function stageMatchesSystemSegment(
  segment: SystemSegmentKey,
  stage: PipelineStage,
): boolean {
  return stageTypeMatchesSystemSegment(
    segment,
    stage.type ?? FALLBACK_STAGE_TYPE,
  );
}

export function matchesSystemSegment(
  segment: SystemSegmentKey,
  item: PipelineItem,
  pipeline: Pipeline | null | undefined,
): boolean {
  if (!pipeline) return segment === "active";
  const stage = pipeline.stages.find((s) => s.key === item.stageKey);
  return stageTypeMatchesSystemSegment(
    segment,
    stage?.type ?? FALLBACK_STAGE_TYPE,
  );
}

/** Convenience inverse — when editing/creating a stage from a spec
 *  lifecycle category, pick the closest legacy `PipelineStageType`. */
export function lifecycleCategoryToStageType(
  cat: LifecycleCategory,
): PipelineStageType {
  switch (cat) {
    case "start":
      return "start";
    case "in_progress":
      return "process";
    case "on_hold":
      return "pause";
    case "success":
      return "success";
    case "failure":
      return "failure";
  }
}

export type PipelineStage = {
  /** Stable id referenced by pipeline_items.stage_key. Kebab/snake-case. */
  key: string;
  label: string;
  type?: PipelineStageType;
  color: string;
};

/** Spec 5.3 — canonical default columns for a freshly-created
 *  pipeline. Match the spec's example list directly. Each carries a
 *  `type` (lifecycle category) so dashboards + filters work out of
 *  the box without further configuration. */
export const DEFAULT_PIPELINE_STAGES: PipelineStage[] = [
  { key: "new_lead",       label: "ליד חדש",      type: "start",       color: STAGE_TYPES.start.color },
  { key: "follow_up",      label: "פולו-אפ",      type: "process",     color: STAGE_TYPES.process.color },
  { key: "no_answer",      label: "אין מענה",     type: "pause",       color: STAGE_TYPES.pause.color },
  { key: "proposal",       label: "הצעת מחיר",    type: "process",     color: STAGE_TYPES.process.color },
  { key: "negotiation",    label: "משא ומתן",     type: "process",     color: STAGE_TYPES.process.color },
  { key: "closed_won",     label: "סגירה - הצלחה", type: "success",    color: STAGE_TYPES.success.color },
  { key: "closed_lost",    label: "סגירה - הפסד",  type: "failure",    color: STAGE_TYPES.failure.color },
];

/* =========================================================================
 * Spec 5.3 — Status / Stage Refactor.
 *
 * The legacy `PipelineStatus` system + `DEFAULT_PIPELINE_STATUSES` +
 * `STATUS_COLOR_PALETTE` were removed here. A pipeline item now has
 * ONE classification: `stageKey`, which references a `PipelineStage`.
 * Each stage carries a lifecycle category (`stage.type`) — that's the
 * only "status" concept. The standalone Statuses list was confusing
 * users (two parallel labels per item) and has been dropped.
 *
 * For migration of existing data, see
 * `supabase/migrations/20260610180000_pipeline_drop_statuses.sql` —
 * unique custom status labels were promoted into stages so users
 * don't lose their work.
 * ======================================================================= */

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
  fieldDefs: DynamicFieldDef[];
  position: number;
  createdAt: string;
};

export type PipelineInput = {
  name?: string;
  description?: string;
  stages?: PipelineStage[];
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

// Spec 5.3 — `findStatus` / `statusColor` / `statusLabel` were
// removed along with the standalone Status system. Use the
// equivalent stage helpers: `pipeline.stages.find(s => s.key === ...)`,
// `stage.color`, `stage.label`.

/** Table column keys for the list view. `dyn:<key>` for dynamic fields. */
export type PipelineColKey =
  | "title"
  | "stage"
  | "contact"
  | "assignee"
  | "value"
  | "priority"
  | "source"
  | "deadline"
  | "followUpAt"
  | "reminderAt"
  | "lastStageChangeAt"
  | "description"
  | "createdAt"
  | `dyn:${string}`;

// Spec 5.3 — column labels match the unified "סטטוס" terminology
// (the kanban column IS the status). "שלב" / "שלבים" was the old
// dual-system wording.
export const PIPELINE_COLUMNS: { key: PipelineColKey; label: string }[] = [
  { key: "title", label: "שם פרויקט" },
  { key: "stage", label: "סטטוס" },
  { key: "contact", label: "איש קשר" },
  { key: "value", label: "סה\"כ שווי (₪)" },
  { key: "assignee", label: "מטפל" },
  { key: "priority", label: "דחיפות" },
  { key: "source", label: "מקור" },
  { key: "followUpAt", label: "תאריך פולו-אפ" },
  { key: "deadline", label: "תאריך לביצוע" },
  { key: "reminderAt", label: "תזכורת" },
  { key: "lastStageChangeAt", label: "שינוי סטטוס אחרון" },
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
    case "lastStageChangeAt":
      return formatDate
        ? formatDate(item.lastStageChangeAt)
        : item.lastStageChangeAt;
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
  // Spec 5.2/5.3 — search matches Process ID, Name, Contact, Status
  // (the kanban-column label that the user now sees as "סטטוס"), and
  // the lifecycle category banner. The legacy separate-status field
  // is no longer shown to the user, so it's omitted from the match
  // set even though the column still exists in the DB.
  const statusObj = pipeline?.stages.find((s) => s.key === item.stageKey);
  const statusLabelStr = statusObj?.label ?? item.stageKey;
  const lifecycleLabel = statusObj
    ? LIFECYCLE_CATEGORIES[stageLifecycleCategory(statusObj)].label
    : "";
  const parts = [
    item.id,
    item.title,
    item.description,
    item.contactName,
    item.contactPhone,
    item.contactEmail,
    item.assignee,
    item.source,
    item.priority,
    statusLabelStr,
    lifecycleLabel,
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

// Spec 5.3 — "status" grouping option was removed. The stage IS
// the status concept now; grouping by stage gives the same result.
export type PipelineGroupKey =
  | "none"
  | "stage"
  | "followUpAt"
  | "createdAt";

export const PIPELINE_GROUP_KEYS: { key: PipelineGroupKey; label: string }[] = [
  { key: "none", label: "ללא קיבוץ" },
  { key: "stage", label: "לפי סטטוס" },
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

/* =========================================================================
 * Picker labelling — how a project identifies itself in a list.
 * ======================================================================= */

/**
 * "board · stage" for a project shown in a picker.
 *
 * Two problems this solves, both reported from the contact drawer's
 * "צרף פרויקט קיים" list:
 *
 *   · The board was absent. A workspace with several boards routinely has
 *     similar titles on each ("test1" on SECOND, "test2" on לידים כלליים),
 *     and a list of bare titles cannot be told apart.
 *   · The stage rendered its raw KEY ("follow_up") — an internal identifier,
 *     not Hebrew, and not the label configured on the board.
 *
 * Falls back gracefully: an unknown board or stage contributes nothing rather
 * than printing "undefined", and the raw key is used only when the board is
 * unavailable to translate it.
 */
export function projectPickerSubtitle(
  item: Pick<PipelineItem, "pipelineId" | "stageKey">,
  pipelines: Pipeline[],
): string {
  const board = pipelines.find((b) => b.id === item.pipelineId);
  const stage = board?.stages.find((s) => s.key === item.stageKey);
  return [board?.name, stage?.label ?? item.stageKey]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" · ");
}
