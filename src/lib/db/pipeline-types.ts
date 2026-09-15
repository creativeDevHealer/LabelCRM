/** Client-safe pipeline (process) types — no server imports. */

import {
  categoryBucket,
  dateBucket,
  groupOptionsFromColumns,
  groupRows,
  type GroupBucket,
  type GroupColumnKind,
  type GroupOption,
  type RowGroup,
} from "@/lib/grouping";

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
 *
 * The legacy `PipelineStatus` system + `Pipeline.statuses` + the
 * `pipeline_items.status_key` column were dropped in migration
 * `20260610180000_pipeline_drop_statuses.sql`. Unique custom status
 * labels were promoted to stages during the migration so users
 * didn't lose data.
 *
 * Spec 8 §10 — there is no category layer any more. A status can
 * optionally be marked as an OUTCOME (הצלחה / ללא הצלחה / לא רלוונטי);
 * every unmarked status is open. The mark is stored in the existing
 * `stage.type` field so no data migration was needed:
 *   success / failure / irrelevant → that outcome
 *   start / process / pause        → open (new stages are written as
 *                                    "process"; the other two are kept
 *                                    as-is on old data)
 * Read it through `stageOutcome` / `isOpenStage`, never by comparing
 * `stage.type` to the open values.
 * ======================================================================= */

/** Internal projection kept for the dashboard metrics (see
 *  `stageLifecycleCategory`). Never shown to users. */
export type LifecycleCategory =
  | "start"
  | "in_progress"
  | "on_hold"
  | "success"
  | "failure";

export type PipelineStageType =
  | "start"
  | "process"
  | "pause"
  | "success"
  | "failure"
  | "irrelevant";

/** Colour a stage fell back to when it had no colour of its own. Stages
 *  used to be painted by their type, so older rows carry these hues. */
const STAGE_TYPE_COLORS: Record<PipelineStageType, string> = {
  start: "#A6E22D",
  process: "#7DD3FC",
  pause: "#F472B6",
  success: "#8B9BFF",
  failure: "#FCA5A5",
  irrelevant: "#94A3B8",
};

/** Swatches offered by the per-status colour picker. */
export const STAGE_COLOR_PALETTE: string[] = [
  "#A6E22D",
  "#7DD3FC",
  "#8B9BFF",
  "#F472B6",
  "#FCA5A5",
  "#FDBA74",
  "#FDE68A",
  "#6EE7B7",
  "#C4B5FD",
  "#F9A8D4",
  "#94A3B8",
  "#0F1115",
];

/** Default type for stages persisted before the `type` field existed. */
export const FALLBACK_STAGE_TYPE: PipelineStageType = "process";

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** Spec 8 §10 — a status is painted in its OWN colour. The type colour is
 *  only a fallback for rows saved without one; picking an outcome no longer
 *  recolours the status. */
export function stageColor(stage: PipelineStage): string {
  if (stage.color && HEX_COLOR_RE.test(stage.color)) return stage.color;
  return STAGE_TYPE_COLORS[stage.type ?? FALLBACK_STAGE_TYPE] ?? "#94A3B8";
}

export function stageType(stage: PipelineStage): PipelineStageType {
  return stage.type ?? FALLBACK_STAGE_TYPE;
}

/* ---------------------------------------------------------------------------
 * Spec 8 §10 — outcome marks.
 * ------------------------------------------------------------------------ */

/** The optional end-state a status can be marked with. */
export type StageOutcome = "success" | "failure" | "irrelevant";

export const STAGE_OUTCOME_LABELS: Record<StageOutcome, string> = {
  success: "הצלחה",
  failure: "ללא הצלחה",
  irrelevant: "לא רלוונטי",
};

export const STAGE_OUTCOME_ORDER: StageOutcome[] = [
  "success",
  "failure",
  "irrelevant",
];

/** Outcome carried by a raw persisted `type` (also used where only the jsonb
 *  is at hand, e.g. the entitlements count). `null` = open. */
export function stageTypeOutcome(
  type: string | null | undefined,
): StageOutcome | null {
  return type === "success" || type === "failure" || type === "irrelevant"
    ? type
    : null;
}

/** The stage's outcome mark, or `null` for an open status. */
export function stageOutcome(stage: PipelineStage): StageOutcome | null {
  return stageTypeOutcome(stage.type);
}

/** True for every status that isn't marked as an outcome. */
export function isOpenStage(stage: PipelineStage): boolean {
  return stageOutcome(stage) === null;
}

/**
 * The `type` to persist when the user sets a status's outcome. Clearing the
 * mark keeps an old open type (start / pause) untouched so existing data
 * doesn't churn; anything else becomes the plain open value.
 */
export function stageTypeForOutcome(
  outcome: StageOutcome | null,
  current?: PipelineStageType,
): PipelineStageType {
  if (outcome) return outcome;
  return current && stageTypeOutcome(current) === null ? current : "process";
}

/** Project the (possibly more granular) `PipelineStageType` onto the
 *  old 5-value lifecycle. INTERNAL — kept only for the dashboard metrics,
 *  which read start / in_progress / on_hold as "open". Never render it. */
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
 * automatically slice items by the OUTCOME MARK of the item's status
 * ("irrelevant" is its own outcome, distinct from "failure"). These
 * are SYSTEM-OWNED and can't be renamed or deleted by the user.
 * Custom user segments live alongside them.
 *
 * The mapping (Spec 8 §10 — see `stageOutcome`):
 *   פרויקטים פעילים → no outcome mark (open status)
 *   הצלחה            → marked הצלחה
 *   ללא הצלחה        → marked ללא הצלחה
 *   לא רלוונטי       → marked לא רלוונטי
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
  const outcome = stageTypeOutcome(type);
  switch (segment) {
    case "won":
      return outcome === "success";
    case "lost":
      return outcome === "failure";
    case "not_relevant":
      return outcome === "irrelevant";
    case "active":
      return outcome === null;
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

export type PipelineStage = {
  /** Stable id referenced by pipeline_items.stage_key. Kebab/snake-case. */
  key: string;
  label: string;
  type?: PipelineStageType;
  color: string;
};

/** Spec 5.3 — canonical default columns for a freshly-created
 *  pipeline. Match the spec's example list directly. The two closing
 *  columns carry their outcome mark (Spec 8 §10) so the system tabs
 *  and dashboards work out of the box without further configuration. */
export const DEFAULT_PIPELINE_STAGES: PipelineStage[] = [
  { key: "new_lead",       label: "ליד חדש",      type: "start",       color: STAGE_TYPE_COLORS.start },
  { key: "follow_up",      label: "פולו-אפ",      type: "process",     color: STAGE_TYPE_COLORS.process },
  { key: "no_answer",      label: "אין מענה",     type: "pause",       color: STAGE_TYPE_COLORS.pause },
  { key: "proposal",       label: "הצעת מחיר",    type: "process",     color: STAGE_TYPE_COLORS.process },
  { key: "negotiation",    label: "משא ומתן",     type: "process",     color: STAGE_TYPE_COLORS.process },
  { key: "closed_won",     label: "סגירה - הצלחה", type: "success",    color: STAGE_TYPE_COLORS.success },
  { key: "closed_lost",    label: "סגירה - הפסד",  type: "failure",    color: STAGE_TYPE_COLORS.failure },
];

/* =========================================================================
 * Spec 5.3 — Status / Stage Refactor.
 *
 * The legacy `PipelineStatus` system + `DEFAULT_PIPELINE_STATUSES` +
 * `STATUS_COLOR_PALETTE` were removed here. A pipeline item now has
 * ONE classification: `stageKey`, which references a `PipelineStage`.
 * The stage IS the status — the only "status" concept (its optional
 * outcome mark is a property of it, not a second label). The
 * standalone Statuses list was confusing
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
  // Spec 5.2/5.3 — search matches Process ID, Name, Contact and Status
  // (the kanban-column label that the user now sees as "סטטוס"). Spec 8
  // §10 dropped the category name from the match set: users never see
  // it, so a hit on it looked like a false positive.
  const statusObj = pipeline?.stages.find((s) => s.key === item.stageKey);
  const statusLabelStr = statusObj?.label ?? item.stageKey;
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

/**
 * Spec 8 §7 + §23 — "סדר לפי עמודה" on a board is derived from THAT board's
 * columns: the fixed list columns plus the board's own dynamic fields
 * (`dyn:<key>`), classified by the shared rule in `lib/grouping`. It used to
 * be a fixed four-item list (none / stage / follow-up / created) that ignored
 * assignee, priority, source, the other dates and every custom field.
 *
 * A group key is `"none"` or a column key. The old keys ("stage",
 * "followUpAt", "createdAt") ARE column keys, so saved views keep working
 * unchanged; the pre-Spec-5.3 "status" key maps onto the stage.
 */
export type PipelineGroupKey = "none" | PipelineColKey;

type PipelineFixedColKey = Exclude<PipelineColKey, `dyn:${string}`>;

/** Exhaustive on purpose: a new list column must be classified here. */
const PIPELINE_COLUMN_GROUP_KIND: Record<PipelineFixedColKey, GroupColumnKind> = {
  title: "none",
  stage: "category",
  contact: "category",
  value: "none",
  assignee: "category",
  priority: "category",
  source: "category",
  followUpAt: "date",
  deadline: "date",
  reminderAt: "date",
  lastStageChangeAt: "date",
  description: "none",
  createdAt: "date",
};

/** Group kind of a board's dynamic field. `multi` is excluded — an item with
 *  several values would have to sit in several groups at once. */
export function dynamicFieldGroupKind(type: DynamicFieldType): GroupColumnKind {
  switch (type) {
    case "dropdown":
    case "checkbox":
    case "boolean":
      return "category";
    case "date":
      return "date";
    default:
      return "none";
  }
}

/** Group kind of any list column of `pipeline` ("none" for unknown keys). */
export function pipelineGroupKind(
  key: string,
  pipeline?: Pipeline | null,
): GroupColumnKind {
  if (key.startsWith("dyn:")) {
    const def = pipeline?.fieldDefs.find((d) => d.key === key.slice(4));
    return def ? dynamicFieldGroupKind(def.type) : "none";
  }
  return PIPELINE_COLUMN_GROUP_KIND[key as PipelineFixedColKey] ?? "none";
}

/** Group options for a board — its fixed list columns in table order, then its
 *  dynamic fields — labelled like the table header. */
export function pipelineGroupOptions(
  pipeline?: Pipeline | null,
): GroupOption[] {
  const keys: PipelineColKey[] = [
    ...PIPELINE_COLUMNS.map((c) => c.key),
    ...(pipeline?.fieldDefs ?? []).map(
      (d) => `dyn:${d.key}` as PipelineColKey,
    ),
  ];
  return groupOptionsFromColumns(
    keys.map((key) => ({
      key,
      label: pipelineColumnLabel(key, pipeline),
      kind: pipelineGroupKind(key, pipeline),
    })),
  );
}

/** Read a persisted group key (localStorage / saved segment) defensively. */
export function normalizePipelineGroupKey(raw: unknown): PipelineGroupKey {
  if (typeof raw !== "string" || !raw.trim()) return "none";
  const key = raw.trim();
  // Pre-Spec-5.3 views grouped by the separate item status, which was folded
  // into the stage.
  if (key === "status") return "stage";
  if (key === "none" || key.startsWith("dyn:")) return key as PipelineGroupKey;
  return key in PIPELINE_COLUMN_GROUP_KIND ? (key as PipelineGroupKey) : "none";
}

const YES_NO_ORDER = ["כן", "לא"];

/** Configured value order of a category column (unknown → alphabetical). */
function pipelineGroupOrder(
  key: PipelineColKey,
  pipeline: Pipeline,
): string[] | undefined {
  if (key === "stage") return pipeline.stages.map((s) => s.key);
  if (key === "priority") return PIPELINE_PRIORITIES;
  if (key.startsWith("dyn:")) {
    const def = pipeline.fieldDefs.find((d) => d.key === key.slice(4));
    if (def?.type === "dropdown") return def.options;
    if (def?.type === "checkbox" || def?.type === "boolean") return YES_NO_ORDER;
  }
  return undefined;
}

/** Raw date value behind a date column of an item. */
function pipelineDateValue(item: PipelineItem, key: PipelineColKey): unknown {
  if (key.startsWith("dyn:")) return item.customFields?.[key.slice(4)];
  switch (key) {
    case "followUpAt":
      return item.followUpAt;
    case "deadline":
      return item.deadline;
    case "reminderAt":
      return item.reminderAt;
    case "lastStageChangeAt":
      return item.lastStageChangeAt;
    case "createdAt":
      return item.createdAt;
  }
  return null;
}

/** The group an item falls into when the board is grouped by `key`. */
export function pipelineGroupBucket(
  item: PipelineItem,
  key: PipelineColKey,
  pipeline: Pipeline,
  formatDay: (day: string) => string,
): GroupBucket {
  const kind = pipelineGroupKind(key, pipeline);
  if (kind === "date") return dateBucket(pipelineDateValue(item, key), formatDay);
  if (key === "stage") {
    return categoryBucket(
      item.stageKey,
      (k) => pipeline.stages.find((s) => s.key === k)?.label ?? k,
    );
  }
  if (key.startsWith("dyn:")) {
    const def = pipeline.fieldDefs.find((d) => d.key === key.slice(4));
    const v = item.customFields?.[key.slice(4)];
    // An untouched checkbox is simply unchecked; a yes/no field left blank
    // is genuinely unanswered.
    if (def?.type === "checkbox") return categoryBucket(v === true ? "כן" : "לא");
    if (def?.type === "boolean") {
      return categoryBucket(v === true ? "כן" : v === false ? "לא" : "");
    }
  }
  return categoryBucket(pipelineColumnValue(item, key, pipeline));
}

/** Items grouped by `key` for the list view, groups in column order. */
export function groupPipelineItems(
  items: readonly PipelineItem[],
  key: PipelineColKey,
  pipeline: Pipeline,
  formatDay: (day: string) => string,
): RowGroup<PipelineItem>[] {
  return groupRows(
    items,
    (it) => pipelineGroupBucket(it, key, pipeline, formatDay),
    pipelineGroupKind(key, pipeline),
    pipelineGroupOrder(key, pipeline),
  );
}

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
