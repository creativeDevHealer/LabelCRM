"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import {
  DndContext,
  closestCenter,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  arrayMove,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  LayersIcon,
  SearchIcon,
  SpinnerIcon,
} from "@/components/icons";
import { DatePicker } from "@/components/ui/DatePicker";
import { BulkActionBar } from "@/components/ui/BulkActionBar";
import { Toast, Toaster, useToast } from "@/components/ui/Toast";
import {
  SkeletonActivityList,
  SkeletonDrawerBody,
} from "@/components/ui/Skeleton";
import type { Contact as CrmContact } from "@/lib/db/contact-types";
import type {
  Task,
  TaskStatus,
  TaskPriority,
  TaskInput,
  TaskActivity,
  LinkedEntityType,
  CustomFieldValue,
} from "@/lib/db/task-types";
import { TASK_STATUSES } from "@/lib/db/task-types";
import {
  createTaskAction,
  importTasksAction,
  listTasksAction,
  updateTaskAction,
  deleteTasksAction,
  setTasksStatusAction,
  getTaskActivitiesAction,
  createTaskActivityAction,
  updateTaskActivityAction,
  deleteTaskActivityAction,
  restoreTaskActivityAction,
} from "@/app/dashboard/tasks/actions";
import { ActivityComposer } from "@/components/dashboard/ActivityComposer";
import { renderActivityBody } from "@/lib/render-mentions";
import {
  lazyContacts,
  lazyProjectItems,
  lazyTasks,
} from "@/lib/crm-lazy-lists";
import { useLazyList, useStaleOnMount } from "@/lib/lazy-list";
import {
  HE_COLLATOR,
  KANBAN_WINDOW_STEP,
  sortByPrecomputed,
  useIncrementalRows,
  windowGroups,
} from "@/lib/incremental-rows";
import {
  MoreCardsButton,
  MoreRowsRow,
} from "@/components/dashboard/WindowedListMore";
// Aliased because this file has its own (copy-pasted from ContactsView)
// local component called `ContactDrawer` which is actually the TASK
// drawer. The real contact drawer needs a distinct name to avoid clash.
import { ContactDrawer as ContactOverlayDrawer } from "@/components/dashboard/ContactsView";
import { useContactCustomFields } from "@/lib/use-contact-custom-fields";
import {
  updateContactAction,
  deleteContactsAction,
} from "@/app/dashboard/contacts/actions";
import { uploadContactDocumentAction } from "@/app/dashboard/contacts/children-actions";
import type { ContactInput as CrmContactInput } from "@/lib/db/contact-types";
import {
  TaskDrawerEntityLink,
  DRAWER_COMM_BTN_CLS,
  TaskEntityLinkField,
} from "@/components/dashboard/TaskEntityLinkField";
import {
  InlineEditCell,
  type EditKind,
} from "@/components/dashboard/InlineEditCell";
import { ExcelImportExportDialog } from "@/components/dashboard/ExcelImportExportDialog";
import {
  type OpenTool as SharedOpenTool,
  ToolbarPopover,
  PanelHeader,
  SortGlyph,
  HideColumnsGlyph,
  UploadGlyph,
  AdvancedFiltersButton,
  ToolbarCollapseButton,
  useToolbarCollapsed,
  useAdvancedFilters,
} from "@/components/dashboard/Toolbar";
import { FilterChainPanel } from "@/components/dashboard/FilterChainPanel";
import { SortPanel, GroupPanel } from "@/components/dashboard/SortGroupPanels";
import { ActiveFiltersBar } from "@/components/dashboard/ActiveFiltersBar";
import { Th, Td, useDefaultColumnWidth } from "@/components/dashboard/DataTableCells";
import { OpenItemIndicator } from "@/components/dashboard/OpenItemIndicator";
import { evaluateFilterTree } from "@/lib/evaluate-filter-chain";
import {
  categoryBucket,
  compareGroupKeys,
  customFieldGroupKind,
  dateBucket,
  groupOptionsFromColumns,
  groupRows,
  resolveGroupKey,
  type GroupableColumn,
  type GroupBucket,
  type GroupColumnKind,
} from "@/lib/grouping";
import { useCanEdit, usePermissions } from "@/lib/permissions/PermissionsProvider";
import {
  addConditionToGroup,
  addGroupToGroup,
  countConditions,
  computeAutofitWidth,
  emptyTree,
  fmtDate,
  fmtDateTime,
  fmtDateWithTime,
  highlightMatch,
  normalizeFilters as normalizeFiltersShared,
  removeNode,
  updateCondition as updateConditionInTree,
  updateGroupLogic as updateGroupLogicInTree,
  type FilterColumnDef,
  type FilterColumnType,
  type FilterCondition as FilterConditionT,
  type FilterTree,
} from "@/lib/dashboard-utils";
import {
  type CustomFieldDef,
  type CustomFieldType,
} from "@/lib/contacts-view-prefs";
import { loadSegments, saveSegments } from "@/lib/segments-storage";
import {
  buildMentionOptions,
  buildTaskMentionOptions,
  taskMatchesTextSearch,
} from "@/lib/task-mentions";
import type { Pipeline, PipelineItem } from "@/lib/db/pipeline-types";
import { runUndoableDelete, useUndoableDelete } from "@/lib/use-delayed-delete";
import { binRemover, restoreFromBin } from "@/lib/recycle-bin/client";
import {
  MOVED_TO_BIN_UNDO_LABEL,
  movedToBinMessage,
} from "@/lib/recycle-bin/types";
import { isLimitError } from "@/lib/entitlements/limit-signal";
import { AssigneePicker } from "@/components/dashboard/AssigneePicker";
import { LinkedContactPicker } from "@/components/dashboard/LinkedContactPicker";
import { listActiveTeamMembersAction } from "@/app/dashboard/users/actions";
import type { TeamMember } from "@/lib/db/team-types";
import {
  DrawerResizeHandle,
  useDrawerResize,
} from "@/lib/use-drawer-resize";

// Task types are imported from the data layer (@/lib/db/tasks) — single
// source of truth shared with the server actions and Supabase row mapping.

// Legacy aliases so the duplicated-from-contacts skeleton compiles cleanly
// without renaming every `Contact*` symbol that wasn't worth touching.
type Contact = Task;
type ContactStatus = TaskStatus;
type ContactInput = TaskInput;

const STATUS_CONFIG: Record<
  ContactStatus,
  { bg: string; fg: string; dot: string }
> = {
  פתוח: { bg: "#E0EBFF", fg: "#1E40AF", dot: "#3B82F6" },
  בתהליך: { bg: "#D1FADF", fg: "#027A48", dot: "#12B76A" },
  הושלם: { bg: "#E6E6FA", fg: "#5B21B6", dot: "#8B9BFF" },
  בוטל: { bg: "#EAECF0", fg: "#475467", dot: "#98A2B3" },
};

const STATUS_MENU: { value: ContactStatus; label: string }[] = [
  { value: "פתוח", label: "פתוח" },
  { value: "בתהליך", label: "בתהליך" },
  { value: "הושלם", label: "הושלם" },
  { value: "בוטל", label: "בוטל" },
];

const PRIORITY_CONFIG: Record<
  TaskPriority,
  { bg: string; fg: string; dot: string }
> = {
  קריטית: { bg: "#FEE2E2", fg: "#991B1B", dot: "#DC2626" },
  גבוהה: { bg: "#FFE4EC", fg: "#C81E4E", dot: "#F0357E" },
  בינונית: { bg: "#FFF0E0", fg: "#0F1115", dot: "#F59E0B" },
  נמוכה: { bg: "#EEF0FF", fg: "#475467", dot: "#8B9BFF" },
};
const PRIORITIES: TaskPriority[] = [
  "קריטית",
  "גבוהה",
  "בינונית",
  "נמוכה",
];

const TABS = ["הכל", "היום", "מחר", "השבוע", "באיחור"] as const;
type Tab = (typeof TABS)[number];

type ColKey =
  | "title"
  | "description"
  | "dueDate"
  | "reminderAt"
  | "createdAt"
  | "status"
  | "priority"
  | "assignee"
  | "linkedEntity";

const COLUMNS: { key: ColKey; label: string }[] = [
  { key: "title", label: "כותרת משימה" },
  { key: "description", label: "תיאור משימה" },
  { key: "dueDate", label: "תאריך לביצוע" },
  { key: "reminderAt", label: "תזכורת" },
  { key: "createdAt", label: "תאריך יצירה" },
  { key: "status", label: "סטטוס משימה" },
  { key: "priority", label: "דחיפות" },
  { key: "assignee", label: "אחראי משימה" },
  { key: "linkedEntity", label: "יישות מקושרת" },
];

const SEGMENTS_STORAGE_KEY = "labelcrm-task-segments";
const DEFAULT_TASK_SEGMENTS = ["כל המשימות"] as const;

const COLUMN_LABEL = Object.fromEntries(
  COLUMNS.map((c) => [c.key, c.label]),
) as Record<ColKey, string>;

const DEFAULT_COLUMN_ORDER = COLUMNS.map((c) => c.key);

const COLWIDTHS_STORAGE_KEY = "labelcrm-task-colwidths";
const WRAP_STORAGE_KEY = "labelcrm-task-wrap";
const VIEW_STORAGE_KEY = "labelcrm-task-view";
const SEGMENTS_COLLAPSED_STORAGE_KEY = "labelcrm-task-segments-collapsed";
// Custom-column definitions are user-global (not per-segment), cached locally.
const CUSTOM_FIELDS_STORAGE_KEY = "labelcrm-task-custom-fields";

const CUSTOM_FIELD_TYPES = new Set<CustomFieldType>(["text", "date", "number"]);

function isCustomFieldDef(v: unknown): v is CustomFieldDef {
  if (!v || typeof v !== "object") return false;
  const f = v as CustomFieldDef;
  return (
    typeof f.id === "string" &&
    typeof f.label === "string" &&
    CUSTOM_FIELD_TYPES.has(f.type)
  );
}

// Exported so other modules (currently the contact drawer's "New
// Task" quick action) can populate `TaskFormDialog.customFields`
// with the same set the Tasks Board uses — user-defined task fields
// are stored client-side in localStorage and intended to be shared
// across every surface that creates tasks.
export function loadTaskCustomFields(): CustomFieldDef[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_FIELDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isCustomFieldDef) : [];
  } catch {
    return [];
  }
}

function saveTaskCustomFields(fields: CustomFieldDef[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      CUSTOM_FIELDS_STORAGE_KEY,
      JSON.stringify(fields),
    );
  } catch {
    /* quota / private mode */
  }
}

/** Append any custom-field ids not already present, preserving existing order. */
function mergeColumnOrderWithCustomFields(
  order: string[],
  fields: CustomFieldDef[],
): string[] {
  const missing = fields
    .map((f) => f.id)
    .filter((id) => !order.includes(id));
  return missing.length ? [...order, ...missing] : order;
}
const DEFAULT_COL_WIDTH: Record<string, number> = {
  title: 240,
  description: 240,
  dueDate: 150,
  reminderAt: 170,
  createdAt: 150,
  status: 150,
  priority: 130,
  assignee: 170,
  linkedEntity: 180,
};
const FALLBACK_COL_WIDTH = 170;
const MIN_COL_WIDTH = 64;
const MAX_COL_WIDTH = 640;

/** Wrap each case-insensitive occurrence of `query` with a highlight mark. */
// Spec 8 §7 + §23 — "סדר לפי עמודה" options come from the Tasks table's own
// columns (then the user's custom fields), classified by the shared rule in
// lib/grouping: status, priority, assignee, the linked record and every date.
// Never the free-text title / description. Exhaustive so a new column has to
// be classified.
const TASK_GROUP_KIND: Record<ColKey, GroupColumnKind> = {
  title: "none",
  description: "none",
  dueDate: "date",
  reminderAt: "date",
  createdAt: "date",
  status: "category",
  priority: "category",
  assignee: "category",
  linkedEntity: "category",
};

/** Raw value behind a task date column (grouping buckets the day, so two
 *  reminders on the same day share a group whatever their time). */
function taskDateValue(t: Task, key: string): unknown {
  if (key === "dueDate") return t.dueDate;
  if (key === "reminderAt") return t.reminderAt;
  if (key === "createdAt") return t.createdAt;
  return t.customFields?.[key];
}

function isOverdue(t: Task): boolean {
  if (!t.dueDate || t.status === "הושלם") return false;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return new Date(t.dueDate) < today;
}
function dueBucket(
  t: Task,
): "overdue" | "today" | "tomorrow" | "week" | null {
  if (!t.dueDate) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const d = new Date(t.dueDate);
  const due = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((+due - +today) / 86400000);
  if (diff < 0) return t.status === "הושלם" ? null : "overdue";
  if (diff === 0) return "today";
  if (diff === 1) return "tomorrow";
  if (diff <= 7) return "week";
  return null;
}

type SavedSegment = {
  name: string;
  filters: FilterTree<ColKey>;
  hiddenCols: string[];
  groupKey: string | null;
  sortKey: string | null;
  sortDir: "asc" | "desc";
  columnOrder: string[];
};

const TASK_COLUMN_TYPES: Record<ColKey, FilterColumnType> = {
  title: "text",
  description: "text",
  dueDate: "date",
  reminderAt: "date",
  createdAt: "date",
  status: "dropdown",
  priority: "dropdown",
  assignee: "user",
  linkedEntity: "text",
};

const taskColumnType = (
  key: string,
  customFields: CustomFieldDef[] = [],
): FilterColumnType => {
  const cf = customFields.find((f) => f.id === key);
  if (cf) {
    if (cf.type === "date") return "date";
    if (cf.type === "number") return "number";
    return "text";
  }
  return TASK_COLUMN_TYPES[key as ColKey] ?? "text";
};

const normalizeFilters = (
  raw: unknown,
  customFields: CustomFieldDef[] = [],
): FilterTree<ColKey> => {
  const types: Record<string, FilterColumnType> = { ...TASK_COLUMN_TYPES };
  for (const cf of customFields) types[cf.id] = taskColumnType(cf.id, customFields);
  return normalizeFiltersShared<ColKey>(raw, "title", types);
};

function dropConditionsByColumn(
  tree: FilterTree<ColKey>,
  column: string,
): FilterTree<ColKey> {
  type Node = import("@/lib/dashboard-utils").FilterNode<ColKey>;
  const walk = (node: Node): Node | null => {
    if (node.kind === "condition") return node.column === column ? null : node;
    const kids = node.children.map(walk).filter((c): c is Node => c !== null);
    return { ...node, children: kids };
  };
  const result = walk(tree);
  return (result as FilterTree<ColKey>) ?? emptyTree<ColKey>();
}

type OpenTool = SharedOpenTool;

// Table ↔ kanban view toggle — mirrors PipelinesView's ViewMode.
type ViewMode = "kanban" | "list";

// Statuses whose value isn't in TASK_STATUSES (e.g. legacy imports) still
// get a kanban column so no card disappears.
const UNKNOWN_STATUS_STYLE = { bg: "#EAECF0", fg: "#475467", dot: "#98A2B3" };

// Spreadsheet feel: start with enough empty rows to fill the viewport;
// more are appended as the user scrolls toward the bottom (≈ infinite).
const INITIAL_EMPTY_ROWS = 25;
const EMPTY_ROWS_STEP = 20;
// Distance (px) from the bottom at which we append the next batch.
const SCROLL_THRESHOLD = 280;

const NO_CRM_CONTACTS: CrmContact[] = [];
const NO_PROJECT_ITEMS: PipelineItem[] = [];

export function TasksView({
  initialTasks = [],
  linkableContacts = NO_CRM_CONTACTS,
  currentUser = "אני",
  assigneeAvatars = {},
}: {
  initialTasks?: Task[];
  linkableContacts?: CrmContact[];
  // Spec 8 §21 — no `pipelines` / `opportunities` any more: only the task
  // drawer's @-mentions used them, and TaskDrawer now loads the project list
  // itself the first time it opens.
  currentUser?: string;
  /** Team-roster full name → avatar public URL. Drives the small round
   *  avatar next to the assignee name on kanban cards (Lee §5). Tasks
   *  store `assignee` as free text, so the lookup is by exact name. */
  assigneeAvatars?: Record<string, string>;
}) {
  // Local aliases let the rest of this file — copied verbatim from
  // ContactsView — keep using the original variable names.
  const initialContacts = initialTasks;
  const canEdit = useCanEdit("tasks");
  const { isOwner, system } = usePermissions();
  const canExport = isOwner || system.exportImport;
  const [activeTab, setActiveTab] = React.useState<Tab>("הכל");
  const [query, setQuery] = React.useState("");
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [selectionMode, setSelectionMode] = React.useState(false);
  const [contacts, setContacts] = React.useState<Contact[]>(initialContacts);
  // Spec 8 §21 — drawers opened from here (a task's, a mentioned contact's)
  // draw on the shared browser cache (lib/crm-lazy-lists). This screen holds
  // the team's full task and contact lists, so it hands them over; the
  // project list loads the first time a task drawer opens, once per visit.
  useStaleOnMount(lazyProjectItems);
  React.useEffect(() => {
    lazyTasks.prime(contacts);
  }, [contacts]);
  React.useEffect(() => {
    lazyContacts.prime(linkableContacts);
  }, [linkableContacts]);
  const [emptyRows, setEmptyRows] = React.useState(INITIAL_EMPTY_ROWS);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const tableRef = React.useRef<HTMLTableElement>(null);

  // Active system users — drives the assignee picker in the table
  // (and is forwarded to the task drawer's inline assignee popover).
  // Loaded once on mount; refreshed on focus so role/status changes
  // in another tab show up without a hard reload.
  const [activeMembers, setActiveMembers] = React.useState<TeamMember[]>([]);
  React.useEffect(() => {
    let live = true;
    const load = () => {
      void listActiveTeamMembersAction().then((m) => {
        if (live) setActiveMembers(m);
      });
    };
    load();
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => {
      live = false;
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  // Resizable / wrappable columns.
  const [colWidths, setColWidths] = React.useState<Record<string, number>>({});
  const [wrapText, setWrapText] = React.useState(false);
  const [view, setView] = React.useState<ViewMode>("list");
  // Spec 8 §6 — "סינונים מתקדמים": collapsed on every visit, not persisted.
  const advancedFilters = useAdvancedFilters();
  // Toolbar row hidden until opened (client request, 2026-10-01).
  const toolbar = useToolbarCollapsed();
  const [segmentsCollapsed, setSegmentsCollapsed] = React.useState(false);
  // Spec 8 §12 — an unresized column is at least as wide as its header.
  const defaultWidth = useDefaultColumnWidth();
  const widthOf = (key: string) =>
    colWidths[key] ??
    defaultWidth(
      labelOf(key),
      DEFAULT_COL_WIDTH[key] ?? FALLBACK_COL_WIDTH,
      MAX_COL_WIDTH,
    );

  React.useEffect(() => {
    try {
      const w = localStorage.getItem(COLWIDTHS_STORAGE_KEY);
      if (w) setColWidths(JSON.parse(w));
      const v = localStorage.getItem(VIEW_STORAGE_KEY);
      if (v === "list" || v === "kanban") setView(v);
      setWrapText(localStorage.getItem(WRAP_STORAGE_KEY) === "1");
      setSegmentsCollapsed(
        localStorage.getItem(SEGMENTS_COLLAPSED_STORAGE_KEY) === "1",
      );
    } catch {
      /* ignore */
    }
  }, []);

  const toggleSegments = () =>
    setSegmentsCollapsed((on) => {
      const next = !on;
      try {
        localStorage.setItem(SEGMENTS_COLLAPSED_STORAGE_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });

  const persistWidths = (next: Record<string, number>) => {
    try {
      localStorage.setItem(COLWIDTHS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const toggleWrap = () =>
    setWrapText((on) => {
      const next = !on;
      try {
        localStorage.setItem(WRAP_STORAGE_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });

  const startColResize = (key: string, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = widthOf(key);
    const rtl =
      typeof window !== "undefined" &&
      getComputedStyle(e.currentTarget).direction === "rtl";
    const onMove = (ev: PointerEvent) => {
      const delta = rtl ? startX - ev.clientX : ev.clientX - startX;
      const next = Math.max(
        MIN_COL_WIDTH,
        Math.min(MAX_COL_WIDTH, startW + delta),
      );
      setColWidths((prev) => ({ ...prev, [key]: next }));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setColWidths((prev) => {
        persistWidths(prev);
        return prev;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const autoFitColumn = (key: string) => {
    const table = tableRef.current;
    if (!table) return;
    const measured = computeAutofitWidth(table, key);
    if (measured == null) return;
    const next = Math.min(MAX_COL_WIDTH, Math.max(MIN_COL_WIDTH, measured));
    setColWidths((prev) => {
      const out = { ...prev, [key]: next };
      persistWidths(out);
      return out;
    });
  };

  // Toolbar state.
  const [openTool, setOpenTool] = React.useState<OpenTool>(null);

  const switchView = (next: ViewMode) => {
    setView(next);
    setOpenTool(null);
    if (next === "kanban") {
      // Selection mode is table-only.
      setSelectionMode(false);
      setSelected(new Set());
    }
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  };

  const [hiddenCols, setHiddenCols] = React.useState<Set<string>>(new Set());
  const [sortKey, setSortKey] = React.useState<string | null>(null);
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("asc");
  const [groupKey, setGroupKey] = React.useState<string | null>(null);

  // Click a header to cycle: unsorted → asc → desc → unsorted.
  const cycleSort = (key: string) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir("asc");
    } else if (sortDir === "asc") {
      setSortDir("desc");
    } else {
      setSortKey(null);
      setSortDir("asc");
    }
  };
  const [filters, setFilters] = React.useState<FilterTree<ColKey>>(() =>
    emptyTree<ColKey>(),
  );
  const [columnOrder, setColumnOrder] =
    React.useState<string[]>(DEFAULT_COLUMN_ORDER);
  const [customFields, setCustomFields] = React.useState<CustomFieldDef[]>([]);
  const [addFieldOpen, setAddFieldOpen] = React.useState(false);
  const [editField, setEditField] = React.useState<CustomFieldDef | null>(null);
  const labelOf = (key: string) =>
    COLUMN_LABEL[key as ColKey] ??
    customFields.find((f) => f.id === key)?.label ??
    key;

  const [newContactOpen, setNewContactOpen] = React.useState(false);
  // Kanban per-column quick add — holds the column's status while the
  // shared TaskFormDialog is open so the new task lands in that column.
  const [kanbanAddStatus, setKanbanAddStatus] =
    React.useState<ContactStatus | null>(null);
  const [openContact, setOpenContact] = React.useState<Contact | null>(null);
  // Auto-open the task drawer when arriving via an @mention link from
  // another view: the URL carries `?openTask=<id>`. We resolve the id
  // against the current task list and open its drawer once. Subsequent
  // changes to the list don't re-trigger.
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const targetId = params.get("openTask");
    if (!targetId) return;
    const match = contacts.find((t) => t.id === targetId);
    if (match) {
       
      setOpenContact(match);
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("openTask");
    window.history.replaceState({}, "", url.toString());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Which cell is being edited inline: { id: task id, col: column key }.
  const [editingCell, setEditingCell] = React.useState<{
    id: string;
    col: string;
  } | null>(null);

  const [excelOpen, setExcelOpen] = React.useState(false);
  // Bulk-status dropdown state lives inside `BulkActionBar` now —
  // nothing to track at this level anymore.
  // Unified toast plumbing — see src/components/ui/Toast.tsx. The hook
  // manages a single visible toast at a time, auto-dismiss timing, and
  // the undo callback. Spec 5.3 follow-up: same toast component is
  // used across all views (Tasks/Contacts/Documents/Pipelines/etc).
  const { toast, showToast: showToastRaw, dismissToast } = useToast();
  const undoRef = React.useRef<(() => void) | null>(null);

  // Back-compat shim — existing call sites call `showToast(msg, undoable)`.
  // The hook expects a richer options object, so we adapt here.
  const showToast = React.useCallback(
    (message: string, undoable = false) => {
      if (undoable) {
        showToastRaw({
          message,
          variant: "success",
          onUndo: () => {
            undoRef.current?.();
            undoRef.current = null;
          },
        });
      } else {
        // Same green pill, just no undo button — matches the original
        // Contacts/Tasks behavior the client signed off on.
        showToastRaw({ message });
      }
    },
    [showToastRaw],
  );

  // setErrorToast — back-compat shim routing through the unified hook
  // as the "error" variant.
  const setErrorToast = React.useCallback(
    (message: string | null) => {
      if (message) showToastRaw({ message, variant: "error" });
    },
    [showToastRaw],
  );

  // BUG-007 — the delete is sent the moment the user confirms (it used to
  // wait out a 3s undo window in a client timer, which leaving the page
  // cancelled). Recycle Bin — the tasks move to the bin; "ביטול" restores
  // them on the server (same ids, same timeline).
  const onTasksDeleted = React.useCallback(
    (count: number, undoable: boolean) => {
      if (!undoable) {
        showToast(movedToBinMessage(count));
        return;
      }
      showToastRaw({
        message: movedToBinMessage(count),
        variant: "success",
        undoLabel: MOVED_TO_BIN_UNDO_LABEL,
        onUndo: () => {
          undoRef.current?.();
          undoRef.current = null;
        },
      });
    },
    [showToast, showToastRaw],
  );
  const onTasksDeleteError = React.useCallback(
    (message: string) =>
      setErrorToast(
        isLimitError(message) ? message : `מחיקת המשימה נכשלה: ${message}`,
      ),
    [setErrorToast],
  );
  const onTasksRestored = React.useCallback(
    (count: number) =>
      showToast(count === 1 ? "המשימה שוחזרה" : `${count} משימות שוחזרו`),
    [showToast],
  );
  const onTasksRestoreError = React.useCallback(
    (message: string) =>
      setErrorToast(
        isLimitError(message) ? message : `שחזור המשימה נכשל: ${message}`,
      ),
    [setErrorToast],
  );
  const removeTasksToBin = React.useMemo(
    () => binRemover(deleteTasksAction),
    [],
  );
  const commitDelete = useUndoableDelete({
    setItems: setContacts,
    remove: removeTasksToBin,
    restore: restoreFromBin,
    undoRef,
    onDeleted: onTasksDeleted,
    onError: onTasksDeleteError,
    onRestored: onTasksRestored,
    onRestoreError: onTasksRestoreError,
  });

  // Optimistic create: show the row immediately with a temp id, then swap in
  // the persisted row (real id) — or roll it back if the server rejects.
  const addContact = async (input: ContactInput) => {
    const tempId = `tmp_${Date.now()}`;
    const optimistic: Contact = {
      id: tempId,
      title: input.title,
      description: input.description ?? "",
      dueDate: input.dueDate ?? null,
      reminderAt: input.reminderAt ?? null,
      status: input.status ?? "פתוח",
      priority: input.priority ?? "בינונית",
      assignee: input.assignee ?? "",
      linkedEntity: input.linkedEntity ?? "",
      linkedContactId: input.linkedContactId ?? null,
      linkedEntityType: input.linkedEntityType ?? "",
      customFields: input.customFields ?? {},
      createdAt: new Date().toISOString(),
    };
    setContacts((prev) => [optimistic, ...prev]);
    // Awaiting the server call lets the dialog keep its spinner up
    // until the row is actually persisted.
    const res = await createTaskAction(input);
    if (res.error || !res.data) {
      setContacts((prev) => prev.filter((c) => c.id !== tempId));
      setErrorToast(res.error ?? "יצירת משימה נכשלה");
      return;
    }
    const saved = res.data;
    setContacts((prev) => prev.map((c) => (c.id === tempId ? saved : c)));
  };

  // Persist an edit. `silent` skips the success toast (used for drawer edits,
  // which fire field-by-field and shouldn't notify on each change).
  const editContact = (
    id: string,
    patch: Partial<ContactInput>,
    opts?: { silent?: boolean },
  ) => {
    const before = contacts.find((c) => c.id === id);
    setContacts((prev) =>
      prev.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    );
    setOpenContact((cur) =>
      cur && cur.id === id ? { ...cur, ...patch } : cur,
    );
    void updateTaskAction(id, patch).then((res) => {
      if (res.error || !res.data) {
        if (before) {
          setContacts((prev) =>
            prev.map((c) => (c.id === id ? before : c)),
          );
          setOpenContact((cur) =>
            cur && cur.id === id ? before : cur,
          );
        }
        setErrorToast(res.error ?? "עדכון נכשל");
        return;
      }
      const saved = res.data;
      setContacts((prev) => prev.map((c) => (c.id === id ? saved : c)));
      setOpenContact((cur) => (cur && cur.id === id ? saved : cur));
      if (!opts?.silent) showToast("הפעולה בוצעה בהצלחה");
    });
  };

  // Inline cell edit: build the patch for the edited column and persist it
  // (no-ops when the value is unchanged).
  const commitCellEdit = (c: Contact, col: string, raw: string) => {
    setEditingCell(null);
    if (taskColEditValue(c, col, customFields) === raw) return;
    const patch = buildTaskPatch(c, col, raw, customFields);
    if (!patch) return;
    editContact(c.id, patch, { silent: true });
  };

  const cellEdit = {
    editingCell,
    // View-only members never enter cell-edit mode (RLS rejects the write).
    start: (c: Contact, col: string) => {
      if (!canEdit) return;
      setEditingCell({ id: c.id, col });
    },
    commit: commitCellEdit,
    cancel: () => setEditingCell(null),
  };

  const clearSelection = () => setSelected(new Set());

  const deleteContactsById = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const removed = contacts.filter((c) => idSet.has(c.id));
    commitDelete(ids, removed);
  };

  const deleteSelected = () => {
    const ids = [...selected];
    deleteContactsById(ids);
    setSelected(new Set());
  };

  const setStatusForSelected = (status: ContactStatus) => {
    const ids = [...selected];
    const idSet = new Set(ids);
    const before = contacts
      .filter((c) => idSet.has(c.id))
      .map((c) => ({ id: c.id, status: c.status }));
    setContacts((prev) =>
      prev.map((c) => (idSet.has(c.id) ? { ...c, status } : c)),
    );
    void setTasksStatusAction(ids, status).then((res) => {
      if (res.error) {
        setContacts((prev) =>
          prev.map((c) => {
            const p = before.find((x) => x.id === c.id);
            return p ? { ...c, status: p.status } : c;
          }),
        );
        setErrorToast(res.error);
      }
    });
    undoRef.current = () => {
      setContacts((prev) =>
        prev.map((c) => {
          const p = before.find((x) => x.id === c.id);
          return p ? { ...c, status: p.status } : c;
        }),
      );
      const byStatus = new Map<ContactStatus, string[]>();
      before.forEach((b) => {
        const arr = byStatus.get(b.status) ?? [];
        arr.push(b.id);
        byStatus.set(b.status, arr);
      });
      byStatus.forEach((bIds, st) => void setTasksStatusAction(bIds, st));
    };
    showToast("הפעולה בוצעה בהצלחה", true);
  };
  // Segmentation tabs — static defaults for SSR; restored from localStorage after mount.
  const [savedSegments, setSavedSegments] = React.useState<
    Record<string, SavedSegment>
  >({});
  const [segments, setSegments] = React.useState<string[]>([
    ...DEFAULT_TASK_SEGMENTS,
  ]);
  const [activeSegment, setActiveSegment] = React.useState(0);
  const segmentsHydratedRef = React.useRef(false);
  // Index of the tab being renamed inline (double-click), or null.
  const [editingSegment, setEditingSegment] = React.useState<number | null>(
    null,
  );
  const [draftName, setDraftName] = React.useState("");

  const startRenameSegment = (index: number) => {
    setEditingSegment(index);
    setDraftName(segments[index]);
  };

  const commitRenameSegment = () => {
    if (editingSegment === null) return;
    const name = draftName.trim();
    if (!name) {
      setEditingSegment(null);
      return;
    }
    const idx = editingSegment;
    const oldName = segments[idx];
    const nextSegments = segments.map((s, i) => (i === idx ? name : s));
    setSegments(nextSegments);
    let nextSaved = savedSegments;
    if (oldName && oldName !== name) {
      const seg = savedSegments[oldName];
      nextSaved = { ...savedSegments };
      if (seg) {
        delete nextSaved[oldName];
        nextSaved[name] = { ...seg, name };
      }
      setSavedSegments(nextSaved);
    }
    persistSegmentsToStorage(nextSegments, activeSegment, nextSaved);
    setEditingSegment(null);
  };
  // Right-click context menu on a segmentation tab (viewport coords + which
  // tab was clicked).
  const [segMenu, setSegMenu] = React.useState<{
    x: number;
    y: number;
    index: number;
  } | null>(null);

  // Name-input dialog for "add tab" (segmentation).
  const [namePrompt, setNamePrompt] = React.useState<"tab" | "segment" | null>(
    null,
  );
  const [nameValue, setNameValue] = React.useState("");

  const buildSegmentSnapshot = React.useCallback(
    (name: string): SavedSegment => ({
      name,
      filters,
      hiddenCols: [...hiddenCols],
      groupKey,
      sortKey,
      sortDir,
      columnOrder,
    }),
    [filters, hiddenCols, groupKey, sortKey, sortDir, columnOrder],
  );

  const persistSegmentsToStorage = React.useCallback(
    (
      nextSegments: string[],
      nextActive: number,
      nextSaved: Record<string, SavedSegment>,
    ) => {
      saveSegments(SEGMENTS_STORAGE_KEY, {
        segments: nextSegments,
        activeSegment: nextActive,
        saved: nextSaved,
      });
    },
    [],
  );

  const buildEmptySegmentSnapshot = React.useCallback(
    (name: string): SavedSegment => ({
      name,
      filters: emptyTree<ColKey>(),
      hiddenCols: [],
      groupKey: null,
      sortKey: null,
      sortDir: "asc",
      columnOrder: DEFAULT_COLUMN_ORDER,
    }),
    [],
  );

  // Latest custom-field defs, readable from the stable applySegmentState
  // callback without forcing it to re-create on every change.
  const customFieldsRef = React.useRef<CustomFieldDef[]>([]);
  React.useEffect(() => {
    customFieldsRef.current = customFields;
  }, [customFields]);

  const applySegmentState = React.useCallback((seg: SavedSegment | undefined) => {
    if (!seg) {
      setFilters(emptyTree<ColKey>());
      setHiddenCols(new Set());
      setGroupKey(null);
      setSortKey(null);
      setSortDir("asc");
      return;
    }
    setFilters(normalizeFilters(seg.filters, customFieldsRef.current));
    setHiddenCols(new Set(seg.hiddenCols ?? []));
    setGroupKey(seg.groupKey ?? null);
    setSortKey(seg.sortKey ?? null);
    setSortDir(seg.sortDir ?? "asc");
    // Keep user-defined columns even when the saved segment predates them.
    if (seg.columnOrder?.length)
      setColumnOrder(
        mergeColumnOrderWithCustomFields(seg.columnOrder, customFieldsRef.current),
      );
  }, []);

  React.useEffect(() => {
    const stored = loadSegments(SEGMENTS_STORAGE_KEY);
    if (stored) {
      const saved =
        (stored.saved as Record<string, SavedSegment> | undefined) ?? {};
      setSegments(
        stored.segments?.length ? stored.segments : [...DEFAULT_TASK_SEGMENTS],
      );
      setActiveSegment(stored.activeSegment ?? 0);
      setSavedSegments(saved);
      const activeName = stored.segments[stored.activeSegment];
      const activeSeg = activeName ? saved[activeName] : undefined;
      if (activeSeg) applySegmentState(activeSeg);
    }
    // Custom columns are global to the user; make sure every defined field has
    // a slot in the (possibly segment-restored) column order.
    const storedFields = loadTaskCustomFields();
    if (storedFields.length) {
      setCustomFields(storedFields);
      setColumnOrder((prev) =>
        mergeColumnOrderWithCustomFields(prev, storedFields),
      );
    }
    segmentsHydratedRef.current = true;
  }, [applySegmentState]);

  const addSegment = () => {
    setNameValue("");
    setNamePrompt("tab");
  };

  const createSegmentTab = (
    name: string,
    withCurrentFilters: boolean,
  ) => {
    if (segments.includes(name)) {
      setErrorToast("שם הפילוח כבר קיים");
      return false;
    }
    // Explicit-save model: outgoing segment's saved snapshot is left untouched.
    const snapshot = withCurrentFilters
      ? buildSegmentSnapshot(name)
      : buildEmptySegmentSnapshot(name);
    const nextSaved = { ...savedSegments, [name]: snapshot };
    const nextSegments = [...segments, name];
    const nextActive = nextSegments.length - 1;
    setSegments(nextSegments);
    setActiveSegment(nextActive);
    setSavedSegments(nextSaved);
    applySegmentState(snapshot);
    persistSegmentsToStorage(nextSegments, nextActive, nextSaved);
    return true;
  };

  const confirmNamePrompt = () => {
    const name = nameValue.trim();
    if (!name) return;
    if (namePrompt === "tab" || namePrompt === "segment") {
      if (createSegmentTab(name, namePrompt === "segment")) {
        showToast("הפעולה בוצעה בהצלחה");
      }
    }
    setNamePrompt(null);
  };

  const deleteSegment = (index: number) => {
    const removedName = segments[index];
    const nextSegments = segments.filter((_, i) => i !== index);
    if (nextSegments.length === segments.length) return;
    let nextActive = activeSegment;
    if (index < activeSegment) nextActive -= 1;
    else if (index === activeSegment)
      nextActive = Math.min(activeSegment, nextSegments.length - 1);
    const nextSaved = { ...savedSegments };
    if (removedName) delete nextSaved[removedName];
    setSegments(nextSegments);
    setActiveSegment(nextActive);
    setSavedSegments(nextSaved);
    persistSegmentsToStorage(nextSegments, nextActive, nextSaved);
    const seg = nextSaved[nextSegments[nextActive]];
    applySegmentState(seg);
  };

  React.useEffect(() => {
    if (!segMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSegMenu(null);
    };
    const onScroll = () => setSegMenu(null);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [segMenu]);

  const orderedColumns = columnOrder.map((key) => ({
    key,
    label: labelOf(key),
  }));
  const visibleColumns = orderedColumns.filter(
    (c) => !hiddenCols.has(c.key),
  );

  const isCustomColumn = (key: string) =>
    customFields.some((cf) => cf.id === key);
  const coreColumnOrder = columnOrder.filter((k) => !isCustomColumn(k));
  const customColumnOrder = columnOrder.filter(isCustomColumn);

  const handleColumnDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const activeId = active.id as string;
    const overId = over.id as string;
    // Keep custom columns within their own section (and core within core).
    if (isCustomColumn(activeId) !== isCustomColumn(overId)) return;
    setColumnOrder((prev) => {
      const from = prev.indexOf(activeId);
      const to = prev.indexOf(overId);
      if (from === -1 || to === -1) return prev;
      return arrayMove(prev, from, to);
    });
  };

  const toggleColumn = (key: string) => {
    setHiddenCols((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const addCustomField = (label: string, type: CustomFieldType) => {
    const id = `cf_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const nextFields = [...customFields, { id, label, type }];
    setCustomFields(nextFields);
    setColumnOrder((prev) => [...prev, id]);
    saveTaskCustomFields(nextFields);
    setAddFieldOpen(false);
  };

  const updateCustomField = (
    id: string,
    label: string,
    type: CustomFieldType,
  ) => {
    const nextFields = customFields.map((f) =>
      f.id === id ? { ...f, label, type } : f,
    );
    setCustomFields(nextFields);
    saveTaskCustomFields(nextFields);
    setEditField(null);
  };

  const removeCustomField = (id: string) => {
    const nextFields = customFields.filter((f) => f.id !== id);
    setCustomFields(nextFields);
    setColumnOrder((prev) => prev.filter((k) => k !== id));
    setHiddenCols((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setFilters((prev) => dropConditionsByColumn(prev, id));
    if (groupKey === id) setGroupKey(null);
    if (sortKey === id) setSortKey(null);
    saveTaskCustomFields(nextFields);
  };

  const handleAddCondition = (groupId: string, column: ColKey) => {
    setFilters((prev) =>
      addConditionToGroup(prev, groupId, column, taskColumnType(column, customFields)),
    );
  };
  const handleAddGroup = (groupId: string) => {
    setFilters((prev) => addGroupToGroup(prev, groupId));
  };
  const handleUpdateGroupLogic = (groupId: string, logic: "AND" | "OR") => {
    setFilters((prev) => updateGroupLogicInTree(prev, groupId, logic));
  };
  const handleRemoveNode = (nodeId: string) => {
    setFilters((prev) => removeNode(prev, nodeId));
  };

  const [confirmBulkDelete, setConfirmBulkDelete] = React.useState(false);

  // Explicit-save model: edits stay in-memory until the user clicks
  // "Save Current Segment" (overwrites the active segment) or "Save as New
  // Segment" (creates a new tab). Tab switches and reloads discard unsaved
  // changes — by design, so the saved snapshot is the source of truth.
  const saveCurrentSegment = () => {
    const name = segments[activeSegment];
    if (!name) return;
    const snap = buildSegmentSnapshot(name);
    const nextSaved = { ...savedSegments, [name]: snap };
    setSavedSegments(nextSaved);
    persistSegmentsToStorage(segments, activeSegment, nextSaved);
    showToast("הפילוח נשמר");
  };

  const saveAsNewSegment = () => {
    let n = segments.length + 1;
    let suggested = `פילוח ${n}`;
    while (segments.includes(suggested)) {
      n += 1;
      suggested = `פילוח ${n}`;
    }
    setNameValue(suggested);
    setNamePrompt("segment");
  };

  // True when the current view differs from the active segment's saved snapshot.
  const isDirty = React.useMemo(() => {
    const name = segments[activeSegment];
    const saved = name ? savedSegments[name] : undefined;
    const cur = buildSegmentSnapshot(name ?? "");
    if (!saved) {
      // No snapshot yet — dirty if any view state is non-default.
      return (
        countConditions(cur.filters) > 0 ||
        cur.hiddenCols.length > 0 ||
        cur.groupKey !== null ||
        cur.sortKey !== null ||
        cur.sortDir !== "asc" ||
        JSON.stringify(cur.columnOrder) !==
          JSON.stringify(DEFAULT_COLUMN_ORDER)
      );
    }
    return (
      JSON.stringify(cur.filters) !== JSON.stringify(saved.filters) ||
      JSON.stringify(cur.hiddenCols) !== JSON.stringify(saved.hiddenCols) ||
      cur.groupKey !== saved.groupKey ||
      cur.sortKey !== saved.sortKey ||
      cur.sortDir !== saved.sortDir ||
      JSON.stringify(cur.columnOrder) !== JSON.stringify(saved.columnOrder)
    );
  }, [segments, activeSegment, savedSegments, buildSegmentSnapshot]);

  const switchToSegment = (index: number) => {
    if (index === activeSegment) return;
    // Explicit-save model: unsaved edits on the outgoing segment are discarded
    // (the user can click "Save Current Segment" first to keep them).
    const incomingName = segments[index];
    const incomingSeg = incomingName ? savedSegments[incomingName] : undefined;
    setActiveSegment(index);
    applySegmentState(incomingSeg);
    persistSegmentsToStorage(segments, index, savedSegments);
  };

  const handleUpdateCondition = (
    conditionId: string,
    patch: Partial<FilterConditionT<ColKey>>,
  ) => {
    setFilters((prev) => updateConditionInTree(prev, conditionId, patch));
  };

  const setContactStatus = (id: string, status: ContactStatus) => {
    const before = contacts.find((c) => c.id === id)?.status;
    setContacts((prev) =>
      prev.map((c) => (c.id === id ? { ...c, status } : c)),
    );
    setOpenContact((cur) =>
      cur && cur.id === id ? { ...cur, status } : cur,
    );
    void setTasksStatusAction([id], status).then((res) => {
      if (res.error && before) {
        setContacts((prev) =>
          prev.map((c) => (c.id === id ? { ...c, status: before } : c)),
        );
        setOpenContact((cur) =>
          cur && cur.id === id ? { ...cur, status: before } : cur,
        );
        setErrorToast(res.error);
      }
    });
  };

  // Kanban drag & drop — same optimistic flow + server action as the
  // table's status cell (`setContactStatus`), plus an undo toast.
  const moveTaskToStatus = (id: string, status: ContactStatus) => {
    if (!canEdit) return;
    const before = contacts.find((c) => c.id === id)?.status;
    if (before === undefined || before === status) return;
    const apply = (s: ContactStatus) => {
      setContacts((prev) =>
        prev.map((c) => (c.id === id ? { ...c, status: s } : c)),
      );
      setOpenContact((cur) =>
        cur && cur.id === id ? { ...cur, status: s } : cur,
      );
    };
    apply(status);
    void setTasksStatusAction([id], status).then((res) => {
      if (res.error) {
        apply(before);
        setErrorToast(res.error);
        return;
      }
      undoRef.current = () => {
        apply(before);
        void setTasksStatusAction([id], before);
      };
      showToast("המשימה הועברה", true);
    });
  };

  const taskValueOf = React.useCallback(
    (c: Contact, key: string): string => {
      if (key === "dueDate") return fmtDate(c.dueDate);
      if (key === "reminderAt") return fmtDateTime(c.reminderAt);
      if (key === "createdAt") return fmtDate(c.createdAt);
      const cf = customFields.find((f) => f.id === key);
      if (cf) {
        const v = c.customFields?.[cf.id];
        if (v === null || v === undefined || v === "") return "";
        return cf.type === "date" ? fmtDateWithTime(String(v)) : String(v);
      }
      return String((c as Record<string, unknown>)[key] ?? "");
    },
    [customFields],
  );

  const matchesAllFilters = React.useCallback(
    (c: Contact): boolean =>
      evaluateFilterTree(
        filters,
        c,
        (item, col) => taskValueOf(item, col),
        currentUser,
      ),
    [filters, taskValueOf, currentUser],
  );

  // Spec 8 §7 + §23 — grouping options derived from this table's columns
  // (see TASK_GROUP_KIND); a saved key whose column is gone → ungrouped.
  const groupColumns: GroupableColumn[] = [
    ...COLUMNS.map((c) => ({ ...c, kind: TASK_GROUP_KIND[c.key] })),
    ...customFields.map((cf) => ({
      key: cf.id,
      label: cf.label,
      kind: customFieldGroupKind(cf.type),
    })),
  ];
  const groupOptions = groupOptionsFromColumns(groupColumns);
  const activeGroupKey = resolveGroupKey(groupKey, groupOptions);
  const groupKind =
    groupColumns.find((c) => c.key === activeGroupKey)?.kind ?? "none";
  const groupOrder = React.useMemo<string[] | undefined>(
    () =>
      activeGroupKey === "status"
        ? STATUS_MENU.map((s) => s.value)
        : activeGroupKey === "priority"
          ? PRIORITIES
          : undefined,
    [activeGroupKey],
  );
  const groupBucketOf = React.useCallback(
    (c: Contact): GroupBucket =>
      groupKind === "date"
        ? dateBucket(taskDateValue(c, activeGroupKey ?? ""), fmtDate)
        : categoryBucket(taskValueOf(c, activeGroupKey ?? "")),
    [groupKind, activeGroupKey, taskValueOf],
  );

  // Spec 8 §21 — search, filter, group and sort once per change of their
  // inputs instead of on every render. The list follows the search box a
  // beat behind (useDeferredValue) so typing stays responsive on a big list,
  // and each row's sort / group key is read once, not on every comparison.
  const searchQuery = React.useDeferredValue(query);
  const filtered = React.useMemo(() => {
    const rows = contacts.filter((c) => {
      // Date-based tabs: filter tasks by their due-date bucket.
      if (activeTab !== "הכל") {
        const want =
          activeTab === "היום"
            ? "today"
            : activeTab === "מחר"
              ? "tomorrow"
              : activeTab === "השבוע"
                ? "week"
                : "overdue";
        const b = dueBucket(c);
        if (want === "week") {
          if (b !== "week" && b !== "today" && b !== "tomorrow") return false;
        } else if (b !== want) {
          return false;
        }
      }
      if (!taskMatchesTextSearch(c, searchQuery, customFields, fmtDate))
        return false;
      return matchesAllFilters(c);
    });
    const dir = sortDir === "asc" ? 1 : -1;
    return sortByPrecomputed(
      rows,
      (c) => ({
        group: activeGroupKey ? groupBucketOf(c).key : "",
        sort: sortKey ? taskValueOf(c, sortKey) : "",
      }),
      activeGroupKey
        ? (a, b) => compareGroupKeys(a, b, groupKind, groupOrder)
        : null,
      sortKey ? (a, b) => dir * HE_COLLATOR.compare(a, b) : null,
    );
  }, [
    contacts,
    activeTab,
    searchQuery,
    customFields,
    matchesAllFilters,
    activeGroupKey,
    groupBucketOf,
    groupKind,
    groupOrder,
    sortKey,
    sortDir,
    taskValueOf,
  ]);

  // Groups over the full filtered list (header counts are the real ones);
  // the table mounts them a window at a time.
  const tableGroups = React.useMemo(
    () =>
      activeGroupKey
        ? groupRows(filtered, groupBucketOf, groupKind, groupOrder)
        : [{ key: "", label: "", rows: filtered }],
    [filtered, activeGroupKey, groupBucketOf, groupKind, groupOrder],
  );
  const { limit: rowLimit, showMore: showMoreRows } = useIncrementalRows(
    [
      activeTab,
      searchQuery,
      sortKey ?? "",
      sortDir,
      activeGroupKey ?? "",
      JSON.stringify(filters),
    ].join("|"),
  );
  const rowsTruncated = filtered.length > rowLimit;

  // Near the bottom: mount the next window of rows; once every row is on
  // screen, append spreadsheet-style empty rows as before.
  const handleScroll = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom =
      el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < SCROLL_THRESHOLD) {
      if (rowsTruncated) showMoreRows();
      else setEmptyRows((n) => n + EMPTY_ROWS_STEP);
    }
  }, [rowsTruncated, showMoreRows]);

  const allSelected =
    filtered.length > 0 && filtered.every((c) => selected.has(c.id));

  const toggleAll = () => {
    setSelected(() => {
      if (allSelected) return new Set();
      return new Set(filtered.map((c) => c.id));
    });
  };

  const toggleOne = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const emptyRowCount = emptyRows;

  return (
    <div className="flex h-full flex-col">
      {/* Page header */}
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 pb-6 pt-8 sm:gap-4 sm:px-8">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-[var(--color-fg)]">
            ניהול משימות
          </h1>
          <p className="mt-1 text-[14px] text-[var(--color-fg-muted)]">
            מעקב שוטף וניהול כלל המשימות במערכת
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setNewContactOpen(true)}
            className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-medium text-white transition-opacity hover:opacity-90"
          >
            <span>משימה חדשה</span>
            <PlusGlyph />
          </button>
        )}
      </div>

      <div className="border-t border-[var(--color-border-soft)]" />

      {/* Tabs + search */}
      <div className="flex flex-wrap items-center justify-between gap-4 gap-y-2 px-4 py-4 sm:px-8">
        <div
          className="flex max-w-full items-center gap-1 overflow-x-auto rounded-xl bg-[var(--color-bg-soft)] p-1"
          style={{ scrollbarWidth: "none" }}
        >
          {TABS.map((tab) => {
            const active = tab === activeTab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={[
                  "h-9 shrink-0 whitespace-nowrap rounded-lg px-4 text-[14px] font-medium transition-colors",
                  active
                    ? "bg-white text-[var(--color-fg)] shadow-[0_1px_2px_rgba(15,17,21,0.06)]"
                    : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
                ].join(" ")}
              >
                {tab}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Kanban / list toggle pill — lives up here next to the search
              (same position as the Contacts page) so switching views does
              not require expanding the collapsible toolbar. */}
          <div className="inline-flex items-center gap-0.5 rounded-full bg-[var(--color-bg-soft)] p-1">
            <button
              type="button"
              onClick={() => switchView("kanban")}
              aria-pressed={view === "kanban"}
              aria-label="תצוגת כרטיסיה"
              title="תצוגת כרטיסיה"
              className={[
                "grid h-8 w-8 place-items-center rounded-full transition-colors",
                view === "kanban"
                  ? "bg-white text-[var(--color-fg)] shadow-[0_1px_2px_rgba(15,17,21,0.06)]"
                  : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
              ].join(" ")}
            >
              <KanbanGlyph />
            </button>
            <button
              type="button"
              onClick={() => switchView("list")}
              aria-pressed={view === "list"}
              aria-label="תצוגת רשימה"
              title="תצוגת רשימה"
              className={[
                "grid h-8 w-8 place-items-center rounded-full transition-colors",
                view === "list"
                  ? "bg-white text-[var(--color-fg)] shadow-[0_1px_2px_rgba(15,17,21,0.06)]"
                  : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
              ].join(" ")}
            >
              <ListGlyph />
            </button>
          </div>
          <label className="flex h-10 w-full items-center gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-3 sm:w-[280px]">
            <SearchIcon
              size={16}
              className="shrink-0 text-[var(--color-fg-muted)]"
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="חיפוש חופשי..."
              className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--color-fg-muted)]"
            />
          </label>
          <ToolbarCollapseButton
            state={toolbar}
            active={
              countConditions(filters) > 0 || !!activeGroupKey
            }
          />
        </div>
      </div>

      <div className="border-t border-[var(--color-border-soft)]" />

      {/* Toolbar — collapsed by default behind "סינון ומיון" in the search
          row; "סינונים מתקדמים" inside it opens as a popover. */}
      {toolbar.open && (
        <div id={toolbar.rowId} className="flex flex-wrap items-center justify-between gap-4 gap-y-2 px-4 py-4 sm:px-8">
          <div className="flex flex-wrap items-center gap-5 gap-y-2">
            {canEdit && view === "list" && (
            <button
              type="button"
              onClick={() => {
                setSelectionMode((m) => {
                  // Leaving selection mode clears any current selection.
                  if (m) setSelected(new Set());
                  else setOpenContact(null);
                  return !m;
                });
              }}
              aria-pressed={selectionMode}
              className={[
                "inline-flex h-9 items-center gap-2 rounded-full px-4 text-[13px] font-bold transition-colors",
                selectionMode
                  ? "bg-[var(--color-primary)] text-white ring-4 ring-[var(--color-primary-bg)]"
                  : "border border-[var(--color-border)] bg-white font-medium text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]",
              ].join(" ")}
            >
              <CheckCircleGlyph />
              <span>מצב בחירה</span>
            </button>
            )}
            <div className="flex flex-wrap items-center gap-5 gap-y-2">
            {/* Filter — opens as a popover, like sort / group / columns. */}
            <AdvancedFiltersButton
              state={advancedFilters}
              count={countConditions(filters)}
            >
              <FilterChainPanel<ColKey>
                tree={filters}
                currentUserName={currentUser}
                columnDefs={[
                  ...COLUMNS.map<FilterColumnDef<ColKey>>((c) => ({
                    value: c.key,
                    label: c.label,
                    type: taskColumnType(c.key, customFields),
                    options:
                      c.key === "status"
                        ? STATUS_MENU.map((o) => ({
                            value: o.value,
                            label: o.label,
                          }))
                        : c.key === "priority"
                          ? PRIORITIES.map((p) => ({ value: p, label: p }))
                          : undefined,
                  })),
                  ...customFields.map<FilterColumnDef<ColKey>>((cf) => ({
                    value: cf.id as ColKey,
                    label: cf.label,
                    type: taskColumnType(cf.id, customFields),
                  })),
                ]}
                onAddCondition={(gid, col) =>
                  handleAddCondition(gid, col as ColKey)
                }
                onAddGroup={handleAddGroup}
                onUpdateCondition={handleUpdateCondition}
                onUpdateGroupLogic={handleUpdateGroupLogic}
                onRemoveNode={handleRemoveNode}
                onClear={() => setFilters(emptyTree<ColKey>())}
              />
            </AdvancedFiltersButton>

            {/* Sort */}
            <ToolbarPopover
              id="sort"
              openTool={openTool}
              setOpenTool={setOpenTool}
              icon={<SortGlyph />}
              label="מיון לפי"
              width={220}
              scrollable
            >
              <SortPanel
                columns={orderedColumns.map((c) => ({
                  key: c.key,
                  label: c.label,
                }))}
                value={sortKey}
                onChange={(k) => setSortKey(k as typeof sortKey)}
                onClose={() => setOpenTool(null)}
                direction={sortDir}
                onDirectionChange={setSortDir}
              />
            </ToolbarPopover>

            {/* Group + hide-columns are table-only — in kanban the columns
                ARE the statuses (same pattern as PipelinesView). */}
            {view === "list" && (
            <ToolbarPopover
              id="group"
              openTool={openTool}
              setOpenTool={setOpenTool}
              icon={<LayersIcon size={16} />}
              label="סדר לפי עמודה"
              width={220}
              scrollable
              active={!!activeGroupKey}
            >
              <GroupPanel
                options={groupOptions}
                value={activeGroupKey}
                onChange={(k) => setGroupKey(k as typeof groupKey)}
                onClose={() => setOpenTool(null)}
              />
            </ToolbarPopover>
            )}

            {view === "list" && (
            <ToolbarPopover
              id="columns"
              openTool={openTool}
              setOpenTool={setOpenTool}
              icon={<HideColumnsGlyph />}
              label="הסתר עמודות"
              width={260}
              scrollable
            >
              <PanelHeader
                title="עמודות פעילות"
                action="הצג הכל"
                onAction={() => setHiddenCols(new Set())}
              />
              <DndContext
                collisionDetection={closestCenter}
                onDragEnd={handleColumnDragEnd}
              >
                <div className="py-1.5">
                  <SortableContext
                    items={coreColumnOrder}
                    strategy={verticalListSortingStrategy}
                  >
                    {coreColumnOrder.map((key) => (
                      <SortableColumnRow
                        key={key}
                        colKey={key}
                        label={labelOf(key)}
                        visible={!hiddenCols.has(key)}
                        onToggle={() => toggleColumn(key)}
                      />
                    ))}
                  </SortableContext>
                </div>

                <div
                  role="separator"
                  className="border-t border-[var(--color-border-soft)]"
                />

                <PanelHeader
                  title="שדות מותאמים"
                  action="הוסף עמודה חדשה"
                  actionIcon={<PlusGlyph small />}
                  onAction={() => {
                    setOpenTool(null);
                    setAddFieldOpen(true);
                  }}
                />
                <div className="py-1.5">
                  {customColumnOrder.length === 0 && (
                    <p className="px-4 py-2 text-center text-[13px] text-[var(--color-fg-subtle)]">
                      אין שדות מותאמים
                    </p>
                  )}
                  <SortableContext
                    items={customColumnOrder}
                    strategy={verticalListSortingStrategy}
                  >
                    {customColumnOrder.map((key) => {
                      const cf = customFields.find((f) => f.id === key);
                      if (!cf) return null;
                      return (
                        <SortableCustomColumnRow
                          key={key}
                          colKey={key}
                          label={cf.label}
                          visible={!hiddenCols.has(key)}
                          onToggle={() => toggleColumn(key)}
                          onEdit={() => {
                            setOpenTool(null);
                            setEditField(cf);
                          }}
                          onDelete={() => removeCustomField(key)}
                        />
                      );
                    })}
                  </SortableContext>
                </div>
              </DndContext>
            </ToolbarPopover>
            )}
            </div>
          </div>
          <div className="flex items-center gap-1">
          {view === "list" && (
          <button
            type="button"
            onClick={toggleWrap}
            aria-pressed={wrapText}
            aria-label="גלישת טקסט"
            title="גלישת טקסט בעמודות"
            className={[
              "grid h-9 w-9 place-items-center rounded-lg transition-colors",
              wrapText
                ? "bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
                : "text-[var(--color-fg-subtle)] hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]",
            ].join(" ")}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 6h16M4 18h6" />
              <path d="M4 12h13a3 3 0 0 1 0 6h-3" />
              <path d="m13 15-2.5 3 2.5 3" />
            </svg>
          </button>
          )}
          {(canEdit || canExport) && (
            <button
              type="button"
              onClick={() => setExcelOpen(true)}
              aria-label="ייבוא/ייצוא אקסל"
              title="ייבוא/ייצוא אקסל"
              className="grid h-9 w-9 place-items-center rounded-lg text-[var(--color-fg-subtle)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
            >
              <UploadGlyph />
            </button>
          )}
          </div>
        </div>
      )}

      {/* Active filters bar — only when there are filter conditions. */}
      <ActiveFiltersBar<ColKey>
        tree={filters}
        labelOf={(k) => labelOf(k as string)}
        onRemove={handleRemoveNode}
        onClear={() => setFilters(emptyTree<ColKey>())}
        onSave={saveCurrentSegment}
        onSaveAs={saveAsNewSegment}
        saveDisabled={!isDirty}
        saveTitle={
          isDirty ? "שמור שינויים לפילוח הנוכחי" : "אין שינויים לשמור"
        }
      />

      {/* Body — kanban or table. Both consume the same `filtered` rows so
          the tabs / search / filter toolbar applies to either view. */}
      {view === "kanban" ? (
        <TaskKanbanBoard
          tasks={filtered}
          canEdit={canEdit}
          onOpen={(t) => setOpenContact(t)}
          onMove={moveTaskToStatus}
          onAdd={setKanbanAddStatus}
          assigneeAvatars={assigneeAvatars}
        />
      ) : (
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="scrollbar-modern flex-1 overflow-auto border-t border-[var(--color-border-soft)]"
      >
        <table
          ref={tableRef}
          // `translate="no"` opts the data table out of browser auto-
          // translation. Chrome/Edge translate wraps text nodes in
          // <font> tags after render, and when React then unmounts /
          // re-orders rows (sort, filter, group, selection toggle,
          // pagination) the DOM no longer matches what React rendered —
          // resulting in "removeChild: node is not a child of this node".
          // User-facing values are still displayed in their original
          // text; only auto-translate is disabled inside the grid.
          translate="no"
          className={[
            "cv-grid border-collapse text-right",
            wrapText ? "cv-grid--wrap" : "",
          ].join(" ")}
          style={{
            width:
              (selectionMode ? 48 : 0) +
              48 +
              visibleColumns.reduce((sum, c) => sum + widthOf(c.key), 0),
          }}
        >
          <colgroup>
            {selectionMode && <col style={{ width: 48 }} />}
            <col style={{ width: 48 }} />
            {visibleColumns.map((col) => (
              <col key={col.key} style={{ width: widthOf(col.key) }} />
            ))}
          </colgroup>
          <thead className="sticky top-0 z-10 bg-[var(--color-bg-soft)]">
            <tr className="text-[13px] font-semibold text-[var(--color-fg)]">
              {selectionMode && (
                <Th className="w-12 text-center">
                  <ModernCheckbox
                    checked={allSelected}
                    onChange={toggleAll}
                    ariaLabel="בחר הכל"
                  />
                </Th>
              )}
              <Th className="w-12 text-center">#</Th>
              {visibleColumns.map((col) => {
                const sorted = sortKey === col.key;
                return (
                  <Th key={col.key} colKey={col.key} className="relative">
                    <button
                      type="button"
                      onClick={() => cycleSort(col.key)}
                      className="group/th flex w-full items-center justify-between gap-2"
                    >
                      <span className="min-w-0 truncate">{col.label}</span>
                      <span
                        aria-hidden="true"
                        className={[
                          "grid h-5 w-5 shrink-0 place-items-center rounded-full transition-all",
                          sorted
                            ? "bg-[var(--color-primary)] text-white opacity-100"
                            : "text-[var(--color-fg-subtle)] opacity-0 group-hover/th:opacity-100",
                        ].join(" ")}
                      >
                        <SortArrowsGlyph dir={sorted ? sortDir : null} />
                      </span>
                    </button>
                    <span
                      className="cv-col-resizer"
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`שנה רוחב עמודה ${col.label}`}
                      title="גרור לשינוי רוחב · לחיצה כפולה להתאמה אוטומטית"
                      onPointerDown={(e) => startColResize(col.key, e)}
                      onDoubleClick={() => autoFitColumn(col.key)}
                    />
                  </Th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {(() => {
              const colSpan =
                visibleColumns.length + 1 + (selectionMode ? 1 : 0);
              const out: React.ReactNode[] = [];
              const renderRow = (c: Contact, idx: number) => {
                const isSelected = selected.has(c.id);
                return (
                  <tr
                    key={c.id}
                    onClick={(e) => {
                      // Selection mode: clicking the row (outside a control)
                      // toggles selection. Otherwise the row does nothing — the
                      // title opens the drawer and other cells edit inline.
                      if (
                        (e.target as HTMLElement).closest(
                          "button, a, input, select, label, [role='menu']",
                        )
                      ) {
                        return;
                      }
                      if (selectionMode) toggleOne(c.id);
                    }}
                    className={[
                      "text-[14px] transition-colors hover:bg-[var(--color-bg-soft)]/60",
                      selectionMode ? "cursor-pointer" : "",
                      isSelected ? "bg-[var(--color-primary-bg)]/40" : "",
                    ].join(" ")}
                  >
                    {selectionMode && (
                      <Td className="text-center">
                        <ModernCheckbox
                          checked={isSelected}
                          onChange={() => toggleOne(c.id)}
                          ariaLabel={`בחר ${c.title}`}
                        />
                      </Td>
                    )}
                    <Td className="text-center text-[var(--color-fg-subtle)]">
                      {idx + 1}
                    </Td>
                    {visibleColumns.map((col) => (
                      <BodyCell
                        key={col.key}
                        colKey={col.key}
                        contact={c}
                        customFields={customFields}
                        linkableContacts={linkableContacts}
                        activeMembers={activeMembers}
                        selectionMode={selectionMode}
                        editing={
                          editingCell?.id === c.id && editingCell?.col === col.key
                        }
                        onStatusChange={(s) => setContactStatus(c.id, s)}
                        onPriorityChange={(p) =>
                          editContact(c.id, { priority: p }, { silent: true })
                        }
                        onAssigneeChange={(name) =>
                          editContact(c.id, { assignee: name }, { silent: true })
                        }
                        onLinkedEntityChange={(contact) => {
                          if (!contact) {
                            editContact(
                              c.id,
                              {
                                linkedContactId: null,
                                linkedEntity: "",
                                linkedEntityType: "",
                              },
                              { silent: true },
                            );
                            return;
                          }
                          editContact(
                            c.id,
                            {
                              linkedContactId: contact.id,
                              linkedEntity: contact.company
                                ? `${contact.fullName} • ${contact.company}`
                                : contact.fullName,
                              linkedEntityType: "contact",
                            },
                            { silent: true },
                          );
                        }}
                        onOpenDrawer={() => setOpenContact(c)}
                        onEditStart={() => cellEdit.start(c, col.key)}
                        onEditCommit={(raw) => cellEdit.commit(c, col.key, raw)}
                        onEditCancel={cellEdit.cancel}
                        query={searchQuery}
                      />
                    ))}
                  </tr>
                );
              };
              // Spec 8 §21 — only the first `rowLimit` rows are mounted; the
              // next window mounts as the user scrolls near the end (or
              // presses "הצג עוד"). Group headers keep their full counts.
              let i = 0;
              for (const { group, rows } of windowGroups(
                tableGroups,
                rowLimit,
              )) {
                if (activeGroupKey) {
                  out.push(
                    <tr
                      key={`g-${group.key}`}
                      className="bg-[var(--color-bg-soft)] text-[13px]"
                    >
                      <td
                        colSpan={colSpan}
                        className="border border-[var(--color-border)] px-4 py-2 text-right"
                      >
                        <span className="font-bold text-[var(--color-fg)]">
                          {labelOf(activeGroupKey)}: {group.label}
                        </span>
                        <span className="mx-2 text-[var(--color-fg-muted)]">
                          ({group.rows.length})
                        </span>
                      </td>
                    </tr>,
                  );
                }
                for (const c of rows) out.push(renderRow(c, i++));
              }
              if (rowsTruncated) {
                out.push(
                  <MoreRowsRow
                    key="more-rows"
                    colSpan={colSpan}
                    shown={rowLimit}
                    total={filtered.length}
                    onMore={showMoreRows}
                  />,
                );
              }
              return out;
            })()}

            {/* "Add new contact" prompt row — opens the new-contact dialog. */}
            {canEdit && (
              <tr
                onClick={() => setNewContactOpen(true)}
                className="cursor-pointer text-[14px] transition-colors hover:bg-[var(--color-bg-soft)]/60"
              >
                {selectionMode && <Td />}
                <Td className="text-center text-[var(--color-fg-subtle)]">
                  {filtered.length + 1}
                </Td>
                {visibleColumns.map((col, ci) => (
                  <Td
                    key={col.key}
                    className={ci === 0 ? "text-[var(--color-fg-subtle)]" : ""}
                  >
                    {ci === 0 ? "הוסף משימה חדשה..." : null}
                  </Td>
                ))}
              </tr>
            )}

            {/* Empty spreadsheet rows — once every real row is mounted. */}
            {!rowsTruncated &&
              Array.from({ length: emptyRowCount }).map((_, i) => (
              <tr
                key={`empty-${i}`}
                className="text-[14px] transition-colors hover:bg-[var(--color-bg-soft)]/60"
              >
                {selectionMode && <Td />}
                <Td className="text-center text-[var(--color-fg-subtle)]">
                  {filtered.length + 2 + i}
                </Td>
                {visibleColumns.map((col) => (
                  <Td key={col.key} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}

      {/* Bottom segmentation tab strip */}
      <div
        className="flex items-stretch overflow-x-auto border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]"
        style={{ scrollbarWidth: "none" }}
      >
        {/* Collapse/expand the entire segments row. */}
        <button
          type="button"
          onClick={toggleSegments}
          aria-label={segmentsCollapsed ? "הצג פילוחים" : "הסתר פילוחים"}
          aria-expanded={!segmentsCollapsed}
          title={segmentsCollapsed ? "הצג פילוחים" : "הסתר פילוחים"}
          className="grid w-10 shrink-0 place-items-center border-b-[3px] border-transparent text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={[
              "transition-transform",
              segmentsCollapsed ? "-rotate-90" : "",
            ].join(" ")}
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
        {!segmentsCollapsed && (
          <>
            {segments.map((seg, i) => {
              const active = i === activeSegment;
              const editing = editingSegment === i;
              const showDirty = active && isDirty;
              return (
                <div
                  key={i}
                  onClick={() => !editing && switchToSegment(i)}
                  onDoubleClick={() => startRenameSegment(i)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setSegMenu({ x: e.clientX, y: e.clientY, index: i });
                  }}
                  className={[
                    "flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap border-b-[3px] px-10 py-3.5 text-[14px] transition-colors",
                    active
                      ? "border-[var(--color-primary)] bg-white font-bold text-[var(--color-primary-strong)]"
                      : "border-transparent font-medium text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
                  ].join(" ")}
                >
                  {editing ? (
                    <input
                      autoFocus
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      onBlur={commitRenameSegment}
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitRenameSegment();
                        if (e.key === "Escape") setEditingSegment(null);
                      }}
                      className="w-[120px] rounded-md bg-transparent text-center outline-none ring-1 ring-[var(--color-primary)]"
                    />
                  ) : (
                    <>
                      <span>{seg}</span>
                      {showDirty && (
                        <span
                          aria-label="שינויים שלא נשמרו"
                          title="שינויים שלא נשמרו"
                          className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--color-primary)]"
                        />
                      )}
                    </>
                  )}
                </div>
              );
            })}
            {/* Add-segment button. */}
            <button
              type="button"
              onClick={addSegment}
              aria-label="הוסף פילוח"
              className="grid w-14 shrink-0 place-items-center border-b-[3px] border-transparent text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
            >
              <PlusGlyph />
            </button>
          </>
        )}
      </div>

      {/* Segmentation tab right-click context menu. */}
      {segMenu &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[60]"
              onClick={() => setSegMenu(null)}
              onContextMenu={(e) => {
                e.preventDefault();
                setSegMenu(null);
              }}
            />
            <div
              role="menu"
              dir="rtl"
              style={{
                left: segMenu.x,
                // The tab sits at the bottom of the screen, so anchor the
                // menu's bottom at the click point — it opens upward and
                // isn't clipped by the viewport.
                bottom: window.innerHeight - segMenu.y + 6,
              }}
              className="fixed z-[70] w-[160px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => setSegMenu(null)}
                className="block w-full px-5 py-2.5 text-right text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                דרוס פילוח קיים
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  startRenameSegment(segMenu.index);
                  setSegMenu(null);
                }}
                className="block w-full px-5 py-2.5 text-right text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                שנה שם
              </button>
              <div className="mx-3 my-1 h-px bg-[var(--color-border-soft)]" />
              <button
                type="button"
                role="menuitem"
                disabled={segments.length <= 1}
                onClick={() => {
                  deleteSegment(segMenu.index);
                  setSegMenu(null);
                }}
                className="block w-full px-5 py-2.5 text-right text-[14px] font-medium text-[#FF2056] transition-colors hover:bg-[#FF2056]/8 disabled:cursor-not-allowed disabled:opacity-40"
              >
                מחק פילוח
              </button>
            </div>
          </>,
          document.body,
        )}

      {excelOpen && (
        <ExcelImportExportDialog
          // `contacts` is the full task list here; `filtered` is what the
          // user is actually looking at.
          items={filtered}
          totalCount={contacts.length}
          columns={columnOrder.map((key) => ({
            key,
            label: labelOf(key),
          }))}
          getCellValue={taskValueOf}
          fileName="tasks.csv"
          subtitle="ייבוא או ייצוא של רשימת המשימות"
          importHelpText="גרור קובץ CSV / Excel של המשימות לכאן"
          // Omitting onImport hides the import tab (export-only dialog).
          onImport={
            canEdit
              ? async (rows) => {
                  const res = await importTasksAction(
                    rows,
                    customFields.map((f) => ({ id: f.id })),
                  );
                  if (!res.error && res.created > 0) {
                    // Spec 8 §21 — pull the fresh list in place rather than
                    // reloading the page (the dialog stays on its summary).
                    void listTasksAction().then((fresh) => {
                      if (fresh.length > 0) setContacts(fresh);
                    });
                  }
                  return res;
                }
              : undefined
          }
          onClose={() => setExcelOpen(false)}
        />
      )}

      {(newContactOpen || kanbanAddStatus !== null) && (
        <TaskFormDialog
          linkableContacts={linkableContacts}
          linkableTasks={contacts}
          customFields={customFields}
          // Kanban per-column add presets the new task's status to the
          // column the "+" was clicked in; the toolbar entry point keeps
          // the dialog's default status.
          defaults={
            kanbanAddStatus !== null ? { status: kanbanAddStatus } : undefined
          }
          onClose={() => {
            setNewContactOpen(false);
            setKanbanAddStatus(null);
          }}
          onSave={async (c) => {
            await addContact(c);
            setNewContactOpen(false);
            setKanbanAddStatus(null);
          }}
        />
      )}

      {(addFieldOpen || editField) && (
        <AddCustomFieldDialog
          initial={editField ?? undefined}
          onClose={() => {
            setAddFieldOpen(false);
            setEditField(null);
          }}
          onSave={(label, type) =>
            editField
              ? updateCustomField(editField.id, label, type)
              : addCustomField(label, type)
          }
        />
      )}

      {openContact && (
        <TaskDrawer
          contact={openContact}
          linkableContacts={linkableContacts}
          allTasks={contacts}
          currentUser={currentUser}
          undoRef={undoRef}
          onSuccessToast={showToast}
          onErrorToast={setErrorToast}
          onClose={() => setOpenContact(null)}
          onDelete={() => {
            deleteContactsById([openContact.id]);
            setOpenContact(null);
          }}
          onSave={(patch) => editContact(openContact.id, patch, { silent: true })}
        />
      )}

      {confirmBulkDelete && (
        <ConfirmDeleteDialog
          title="מחיקת משימות"
          message={`האם אתה בטוח שברצונך למחוק ${selected.size} ${
            selected.size === 1 ? "משימה" : "משימות"
          }? הן יועברו לסל המחזור ויישמרו בו 30 יום.`}
          onCancel={() => setConfirmBulkDelete(false)}
          onConfirm={() => {
            setConfirmBulkDelete(false);
            deleteSelected();
          }}
        />
      )}

      {namePrompt && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setNamePrompt(null)}
          className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
        >
          <div
            dir="rtl"
            onClick={(e) => e.stopPropagation()}
            className="dialog-anim-card w-full max-w-sm rounded-2xl bg-white p-6 shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
          >
            <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
              פילוח חדש
            </h2>
            <p className="mt-1 text-[13px] text-[var(--color-fg-muted)]">
              הזן שם לפילוח החדש
            </p>
            <input
              autoFocus
              value={nameValue}
              onChange={(e) => setNameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") confirmNamePrompt();
                if (e.key === "Escape") setNamePrompt(null);
              }}
              placeholder="שם הפילוח"
              className="mt-4 h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
            />
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setNamePrompt(null)}
                className="h-10 rounded-xl border border-[var(--color-border)] bg-white px-5 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                ביטול
              </button>
              <button
                type="button"
                onClick={confirmNamePrompt}
                disabled={!nameValue.trim()}
                className="h-10 rounded-xl bg-[var(--color-primary)] px-5 text-[14px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                אישור
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk-actions bar — floats at the bottom when rows are selected. */}
      <BulkActionBar
        count={selected.size}
        noun="פריטים"
        onClearSelection={clearSelection}
        onDelete={() => setConfirmBulkDelete(true)}
        statusOptions={STATUS_MENU.map((opt) => ({
          value: opt.value,
          label: opt.label,
          dot: STATUS_CONFIG[opt.value].dot,
        }))}
        onStatusChange={(v) => setStatusForSelected(v as ContactStatus)}
      />

      {/* Project-wide toast — handles success+undo, info, and error
          variants. See `src/components/ui/Toast.tsx`. */}
      <Toaster>
        {toast && <Toast {...toast} onDismiss={dismissToast} />}
      </Toaster>
    </div>
  );
}

/**
 * The full task creation/edit dialog — same modal used by the Tasks Board,
 * the contact drawer's "New task" quick-action, and (eventually) the Pipeline
 * page, so the create flow stays consistent everywhere a task can be born.
 */
export function TaskFormDialog({
  onClose,
  onSave,
  initial,
  defaults,
  linkableContacts = [],
  linkableTasks = [],
  customFields = [],
  hideLinkedContact = false,
}: {
  onClose: () => void;
  // Returns a Promise so the dialog can await + show its spinner
  // while the parent's optimistic insert + server round-trip resolve.
  onSave: (c: ContactInput) => void | Promise<void>;
  initial?: Contact;
  /**
   * Field pre-fills for a NEW task (does NOT flip the dialog to edit mode).
   * Used when a creation entry-point already knows some context — e.g. opening
   * the dialog from a contact pre-fills the linked-contact fields.
   */
  defaults?: Partial<ContactInput>;
  linkableContacts?: CrmContact[];
  linkableTasks?: Task[];
  customFields?: CustomFieldDef[];
  /** Hide the "Linked Contact / Entity" field. Set by callers that
   *  already know which entity this task belongs to (e.g. the contact
   *  drawer's "New Task" quick action — the link is already implicit
   *  from the surface the dialog opened from). The field still gets
   *  submitted via `defaults`. */
  hideLinkedContact?: boolean;
}) {
  const isEdit = !!initial;
  // Active team members are the source of truth for the assignee
  // picker per spec 4.4 — replaces the legacy hardcoded list.
  const [activeMembers, setActiveMembers] = React.useState<TeamMember[]>([]);
  React.useEffect(() => {
    void listActiveTeamMembersAction().then((m) => setActiveMembers(m));
  }, []);
  const [customValues, setCustomValues] = React.useState<
    Record<string, CustomFieldValue>
  >(initial?.customFields ?? defaults?.customFields ?? {});
  const [title, setTitle] = React.useState(
    initial?.title ?? defaults?.title ?? "",
  );
  const [description, setDescription] = React.useState(
    initial?.description ?? defaults?.description ?? "",
  );
  // Default due-date = today (spec 4.8) when neither `initial` (edit
  // mode) nor `defaults` (caller-supplied prefill) override it. ISO
  // yyyy-mm-dd so the existing date pill formatting still works.
  const todayIso = (() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  })();
  const [dueDate, setDueDate] = React.useState(
    initial?.dueDate ?? defaults?.dueDate ?? todayIso,
  );
  const [assignee, setAssignee] = React.useState(
    initial?.assignee ?? defaults?.assignee ?? "",
  );
  const [entityType, setEntityType] = React.useState<LinkedEntityType>(
    initial?.linkedEntityType ?? defaults?.linkedEntityType ?? "",
  );
  const [linkedContactId, setLinkedContactId] = React.useState(
    initial?.linkedContactId ?? defaults?.linkedContactId ?? "",
  );
  const [linkedEntity, setLinkedEntity] = React.useState(
    initial?.linkedEntity ?? defaults?.linkedEntity ?? "",
  );
  // Default priority = Medium (spec 4.8).
  const [priority, setPriority] = React.useState<TaskPriority>(
    initial?.priority ?? "בינונית",
  );
  // Bug fix (spec 4.3): the destructure was `const [status]` — no
  // setter — so the selector could never update the state. Pull the
  // setter out and wire it through.
  const [status, setStatus] = React.useState<ContactStatus>(
    initial?.status ?? defaults?.status ?? "פתוח",
  );
  const dateTriggerRef = React.useRef<HTMLButtonElement>(null);
  const [datePickerOpen, setDatePickerOpen] = React.useState(false);
  const [dateAnchor, setDateAnchor] = React.useState<DOMRect | null>(null);
  // Reminder is a date+time; held as a local "yyyy-mm-ddThh:mm" string.
  const [reminder, setReminder] = React.useState(
    isoToLocalInput(initial?.reminderAt ?? null),
  );
  const reminderTriggerRef = React.useRef<HTMLButtonElement>(null);
  const [reminderPickerOpen, setReminderPickerOpen] = React.useState(false);
  const [reminderAnchor, setReminderAnchor] = React.useState<DOMRect | null>(
    null,
  );

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const valid = title.trim().length > 0;
  // Local submitting state — drives the spinner-only state on the
  // save button while onSave's server round-trip resolves.
  const [submitting, setSubmitting] = React.useState(false);
  const submit = async () => {
    if (!valid || submitting) return;
    const linked =
      entityType === "contact"
        ? linkableContacts.find((c) => c.id === linkedContactId)
        : null;
    setSubmitting(true);
    try {
      await onSave({
        title: title.trim(),
        description: description.trim(),
        dueDate: dueDate || null,
        reminderAt: reminder ? new Date(reminder).toISOString() : null,
        priority,
        status,
        assignee: assignee.trim(),
        linkedEntity:
          entityType === "contact" && linked
            ? `${linked.fullName} • ${linked.company}`
            : linkedEntity.trim(),
        linkedContactId:
          entityType === "contact" ? linkedContactId || null : null,
        linkedEntityType: entityType,
        customFields: customValues,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const fieldCls =
    "h-11 w-full rounded-xl bg-[var(--color-bg-soft)] px-4 text-[14px] text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)] focus:ring-1 focus:ring-[var(--color-primary)]";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? "עריכת משימה" : "משימה חדשה"}
      onClick={onClose}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex max-h-[92vh] w-full max-w-[840px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--color-border-soft)] px-6 py-5">
          <h2 className="text-[20px] font-bold text-[var(--color-fg)]">
            {isEdit ? "עריכת משימה" : "משימה חדשה"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-8 w-8 place-items-center rounded-full text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="scrollbar-modern flex-1 space-y-5 overflow-y-auto px-6 py-6">
          <NTField label="שם המשימה" required>
            <input
              autoFocus
              className={fieldCls}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="לדוגמה: להתקשר ללקוח..."
            />
          </NTField>

          <NTField label="תיאור משימה">
            <div className="relative rounded-xl bg-[var(--color-bg-soft)] focus-within:ring-1 focus-within:ring-[var(--color-primary)]">
              <textarea
                maxLength={2000}
                className="block h-32 w-full resize-y rounded-xl bg-transparent px-4 py-3 text-[14px] text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)]"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="פרט את המשימה..."
              />
              {/* Counter — bottom-LEFT (LTR within an RTL panel). */}
              <span
                dir="ltr"
                className="pointer-events-none absolute bottom-2 left-3 text-[11px] text-[var(--color-fg-subtle)]"
              >
                {description.length}/2000
              </span>
            </div>
          </NTField>

          <div className="grid grid-cols-2 gap-4">
            <NTField label="אחראי משימה">
              {/* Searchable picker over active system users (spec 4.4).
                  Shows name + email + phone per row; the persisted
                  value is the member's name. */}
              <AssigneePicker
                value={assignee}
                members={activeMembers}
                onChange={setAssignee}
              />
            </NTField>

            <NTField label="תאריך לביצוע">
              <button
                ref={dateTriggerRef}
                type="button"
                onClick={() => {
                  setDateAnchor(
                    dateTriggerRef.current?.getBoundingClientRect() ?? null,
                  );
                  setDatePickerOpen(true);
                }}
                className="flex h-11 w-full items-center justify-between rounded-xl bg-[var(--color-bg-soft)] px-2 text-[14px] transition-colors"
              >
                <span
                  className={[
                    "px-2",
                    dueDate
                      ? "text-[var(--color-fg)]"
                      : "text-[var(--color-fg-subtle)]",
                  ].join(" ")}
                >
                  {dueDate ? fmtDateWithTime(dueDate) : "שנה / חודש / יום"}
                </span>
                <span
                  aria-hidden="true"
                  className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)]"
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="3" y="5" width="18" height="16" rx="2.5" />
                    <path d="M3 10h18M8 3v4M16 3v4" />
                  </svg>
                </span>
              </button>
              {datePickerOpen && (
                <DatePicker
                  value={(dueDate ?? "").split("T")[0] || null}
                  time={((dueDate ?? "").split("T")[1] ?? "09:00").slice(0, 5)}
                  initialWithTime={(dueDate ?? "").includes("T")}
                  anchorRect={dateAnchor}
                  onChange={(d, t) =>
                    setDueDate(d ? (t ? `${d}T${t}` : d) : "")
                  }
                  onClose={() => setDatePickerOpen(false)}
                />
              )}
            </NTField>

            <NTField label="תזכורת">
              <button
                ref={reminderTriggerRef}
                type="button"
                onClick={() => {
                  setReminderAnchor(
                    reminderTriggerRef.current?.getBoundingClientRect() ?? null,
                  );
                  setReminderPickerOpen(true);
                }}
                className="flex h-11 w-full items-center justify-between rounded-xl bg-[var(--color-bg-soft)] px-2 text-[14px] transition-colors"
              >
                <span
                  className={[
                    "px-2",
                    reminder
                      ? "text-[var(--color-fg)]"
                      : "text-[var(--color-fg-subtle)]",
                  ].join(" ")}
                >
                  {reminder ? fmtDateWithTime(reminder) : "ללא תזכורת"}
                </span>
                <span
                  aria-hidden="true"
                  className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)]"
                >
                  <BellGlyph />
                </span>
              </button>
              {reminderPickerOpen && (
                <DatePicker
                  value={(reminder ?? "").split("T")[0] || null}
                  time={((reminder ?? "").split("T")[1] ?? "09:00").slice(0, 5)}
                  initialWithTime={(reminder ?? "").includes("T")}
                  anchorRect={reminderAnchor}
                  onChange={(d, t) =>
                    setReminder(d ? (t ? `${d}T${t}` : d) : "")
                  }
                  onClose={() => setReminderPickerOpen(false)}
                />
              )}
            </NTField>

            <NTField label="רמת דחיפות">
              {/* `flex-wrap` keeps the 4 pills (including the new
                  קריטית option per spec 4.7) on one row at the default
                  dialog width but wraps gracefully on narrow screens. */}
              <div className="flex min-h-11 flex-wrap items-center gap-2">
                {(["קריטית", "גבוהה", "בינונית", "נמוכה"] as TaskPriority[]).map((p) => {
                  const active = p === priority;
                  const c = PRIORITY_CONFIG[p];
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPriority(p)}
                      className={[
                        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-semibold transition-all",
                        active ? "" : "opacity-70 hover:opacity-100",
                      ].join(" ")}
                      style={{
                        backgroundColor: c.bg,
                        color: c.fg,
                        borderColor: active ? c.dot : "transparent",
                      }}
                    >
                      <span
                        className="h-2 w-2 rounded-full ring-1"
                        style={{
                          backgroundColor: active ? c.dot : "transparent",
                          // @ts-expect-error CSS var passthrough
                          "--tw-ring-color": c.dot,
                        }}
                      />
                      {p}
                    </button>
                  );
                })}
              </div>
            </NTField>

            {/* Status selector (spec 4.3). Was missing entirely — the
                `status` value was constant-bound, so the field could
                never be changed from the dialog. Same pill chrome as
                the priority row above. */}
            <NTField label="סטטוס">
              <div className="flex min-h-11 flex-wrap items-center gap-2">
                {STATUS_MENU.map((s) => {
                  const active = s.value === status;
                  const c = STATUS_CONFIG[s.value];
                  return (
                    <button
                      key={s.value}
                      type="button"
                      onClick={() => setStatus(s.value)}
                      className={[
                        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-semibold transition-all",
                        active ? "" : "opacity-70 hover:opacity-100",
                      ].join(" ")}
                      style={{
                        backgroundColor: c.bg,
                        color: c.fg,
                        borderColor: active ? c.dot : "transparent",
                      }}
                    >
                      <span
                        className="h-2 w-2 rounded-full ring-1"
                        style={{
                          backgroundColor: active ? c.dot : "transparent",
                          // @ts-expect-error CSS var passthrough
                          "--tw-ring-color": c.dot,
                        }}
                      />
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </NTField>

            {/* The contact drawer's quick-action passes
                `hideLinkedContact` because the link is implicit — the
                task is being created FROM that contact, so showing the
                search field would just confuse the user. Values still
                flow through `defaults`. */}
            {!hideLinkedContact && (
              <NTField label="איש קשר">
                <TaskEntityLinkField
                  hideLabel
                  contacts={linkableContacts}
                  tasks={linkableTasks}
                  excludeTaskId={initial?.id}
                  // Field is labelled "איש קשר" — the dropdown should
                  // mirror that and return contacts only (no tasks, no
                  // pipelines, no "create pipeline X" CTA).
                  contactsOnly
                  value={{
                    linkedEntityType: entityType,
                    linkedContactId: linkedContactId || null,
                    linkedEntity,
                  }}
                  onChange={(v) => {
                    setEntityType(v.linkedEntityType);
                    setLinkedContactId(v.linkedContactId ?? "");
                    setLinkedEntity(v.linkedEntity);
                  }}
                />
              </NTField>
            )}
          </div>

          {customFields.length > 0 && (
            <div className="space-y-4 border-t border-[var(--color-border-soft)] pt-5">
              <h3 className="text-[13px] font-bold text-[var(--color-fg)]">
                שדות מותאמים
              </h3>
              <div className="grid grid-cols-2 gap-4">
                {customFields.map((cf) => (
                  <NTField key={cf.id} label={cf.label}>
                    <CustomFieldDialogRow
                      field={cf}
                      value={customValues[cf.id] ?? null}
                      fieldCls={fieldCls}
                      onChange={(v) =>
                        setCustomValues((prev) => ({ ...prev, [cf.id]: v }))
                      }
                    />
                  </NTField>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer — both buttons grouped on the LEFT (RTL end); within the
            group, ביטול sits to the right of the primary button. */}
        <div className="flex shrink-0 items-center justify-end gap-8 border-t border-[var(--color-border-soft)] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="text-[14px] font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
          >
            ביטול
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!valid || submitting}
            aria-busy={submitting || undefined}
            className="relative inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#5C4DFF] px-6 text-[14px] font-semibold text-white shadow-[0_8px_20px_rgba(92,77,255,0.35)] transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {/* Children stay in layout (invisible) so the button keeps
                its width while the spinner overlay is centered. */}
            <span
              className={[
                "inline-flex items-center gap-2",
                submitting ? "invisible" : "",
              ].join(" ")}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
              <span>{isEdit ? "שמור שינויים" : "יצירת משימה"}</span>
            </span>
            {submitting && (
              <span
                aria-hidden="true"
                className="absolute inset-0 grid place-items-center"
              >
                <SpinnerIcon size={18} />
              </span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

function NTField({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="mb-2 block text-right text-[13px] font-medium text-[var(--color-fg)]">
        {label}
        {required && <span className="text-[#FF2056]"> *</span>}
      </label>
      {children}
    </div>
  );
}

/** A single custom-column input inside the create/edit task dialog. */
function CustomFieldDialogRow({
  field,
  value,
  fieldCls,
  onChange,
}: {
  field: CustomFieldDef;
  value: CustomFieldValue;
  fieldCls: string;
  onChange: (value: CustomFieldValue) => void;
}) {
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  const [anchor, setAnchor] = React.useState<DOMRect | null>(null);

  if (field.type === "date") {
    const str = value == null ? "" : String(value);
    const [datePart, timePart] = str.split("T");
    return (
      <>
        <button
          ref={triggerRef}
          type="button"
          onClick={() => {
            setAnchor(triggerRef.current?.getBoundingClientRect() ?? null);
            setOpen(true);
          }}
          className="flex h-11 w-full items-center justify-between rounded-xl bg-[var(--color-bg-soft)] px-2 text-[14px] transition-colors"
        >
          <span
            className={[
              "px-2",
              str ? "text-[var(--color-fg)]" : "text-[var(--color-fg-subtle)]",
            ].join(" ")}
          >
            {str ? fmtDateWithTime(str) : "שנה / חודש / יום"}
          </span>
          <span
            aria-hidden="true"
            className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)]"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="5" width="18" height="16" rx="2.5" />
              <path d="M3 10h18M8 3v4M16 3v4" />
            </svg>
          </span>
        </button>
        {open && (
          <DatePicker
            value={datePart || null}
            time={(timePart ?? "09:00").slice(0, 5)}
            initialWithTime={!!timePart}
            anchorRect={anchor}
            onChange={(d, t) => onChange(d ? (t ? `${d}T${t}` : d) : "")}
            onClose={() => setOpen(false)}
          />
        )}
      </>
    );
  }

  const isNumber = field.type === "number";
  return (
    <input
      className={fieldCls}
      type={isNumber ? "number" : "text"}
      inputMode={isNumber ? "decimal" : undefined}
      value={value == null ? "" : String(value)}
      onChange={(e) => {
        const raw = e.target.value;
        onChange(raw === "" ? null : isNumber ? Number(raw) : raw);
      }}
      placeholder={field.label}
    />
  );
}

/**
 * Right-edge slide-in TASK detail drawer. The internal name is
 * `ContactDrawer` (legacy from a copy-paste — the `Contact` type alias
 * in this file is actually `Task`), but it's exported as `TaskDrawer`
 * so other modules can open it as an overlay (e.g. the contact drawer
 * uses it for the "click linked task" flow).
 */
export function TaskDrawer({
  contact: task,
  linkableContacts = [],
  allTasks = [],
  pipelines = [],
  opportunities,
  currentUser = "אני",
  undoRef,
  onSuccessToast,
  onErrorToast,
  onClose,
  onDelete,
  onSave,
}: {
  contact: Contact;
  linkableContacts?: CrmContact[];
  allTasks?: Task[];
  pipelines?: Pipeline[];
  opportunities?: PipelineItem[];
  currentUser?: string;
  undoRef: React.MutableRefObject<(() => void) | null>;
  onSuccessToast: (msg: string, undoable?: boolean) => void;
  onErrorToast: (msg: string) => void;
  onClose: () => void;
  onDelete: () => void;
  onSave: (patch: ContactInput) => void;
}) {
  const canEdit = useCanEdit("tasks");
  // Spec 8 §21 — no project list handed in (the Tasks screen, the dashboard,
  // the assistant): load the team's projects once, shared with every other
  // drawer (lib/crm-lazy-lists), so they're @-mentionable here too.
  const lazyOpportunities = useLazyList(
    lazyProjectItems,
    opportunities === undefined,
  );
  const mentionOpportunities =
    opportunities ?? lazyOpportunities ?? NO_PROJECT_ITEMS;
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [acts, setActs] = React.useState<TaskActivity[] | null>(null);
  const [draft, setDraft] = React.useState("");
  const [actAt, setActAt] = React.useState(() => new Date().toISOString());
  // User-controlled drawer width (resets to default per open).
  const { width: drawerWidth, startResize } = useDrawerResize();
  const [editingActId, setEditingActId] = React.useState<string | null>(null);
  const [confirmDeleteActId, setConfirmDeleteActId] = React.useState<
    string | null
  >(null);
  const [actErr, setActErr] = React.useState<string | null>(null);
  // Ref to the activity list's scroll container. After adding a new
  // entry we reset to top so the newest item (the list is newest-first)
  // is immediately visible.
  const activityListRef = React.useRef<HTMLDivElement | null>(null);
  // Activity & documentation collapsed by default — see spec. Expanding
  // grows the card to 60vh with internal scroll; details remain visible
  // above and reachable via the outer drawer scroll.
  // Activity & history is open by default per the collapsible-sections
  // spec ("Default open: Main Details, Activity & History").
  const [actExpanded, setActExpanded] = React.useState(true);
  // On every fresh drawer open, jump the activity feed to the bottom
  // so the newest entry is visible immediately (feed is rendered
  // oldest → newest). Reset when the task changes so swapping the
  // open task re-runs the scroll.
  const didInitialActScrollRef = React.useRef(false);
  React.useEffect(() => {
    didInitialActScrollRef.current = false;
  }, [task.id]);
  React.useEffect(() => {
    if (didInitialActScrollRef.current) return;
    if (!actExpanded) return;
    if (!acts || acts.length === 0) return;
    didInitialActScrollRef.current = true;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = activityListRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    });
  }, [acts, actExpanded]);
  // Clicked @-mention contact opens here as an overlay so the user stays
  // on the tasks page instead of navigating to /dashboard/contacts.
  const [openLinkedContact, setOpenLinkedContact] =
    React.useState<CrmContact | null>(null);
  // Spec 8 §14 — same custom-field section as the contacts page's drawer.
  const contactCustomFields = useContactCustomFields(openLinkedContact !== null);
  const contactUndoRef = React.useRef<(() => void) | null>(null);
  const handleContactSave = (patch: Partial<CrmContactInput>) => {
    if (!openLinkedContact) return;
    const id = openLinkedContact.id;
    void updateContactAction(id, patch).then((res) => {
      if (res.error) {
        onSuccessToast(res.error);
        return;
      }
      if (res.data) setOpenLinkedContact(res.data);
    });
  };
  const handleContactDelete = () => {
    if (!openLinkedContact) return;
    const id = openLinkedContact.id;
    void deleteContactsAction([id]).then((res) => {
      if (res.error) {
        onSuccessToast(res.error);
        return;
      }
      setOpenLinkedContact(null);
      onSuccessToast("איש הקשר הועבר לסל המחזור");
    });
  };
  const handleContactUpload = async (
    contactId: string,
    files: File[],
  ): Promise<boolean> => {
    let allOk = true;
    for (const f of files) {
      const fd = new FormData();
      fd.set("file", f);
      const r = await uploadContactDocumentAction(contactId, fd);
      if (r.error) {
        onSuccessToast(r.error);
        allOk = false;
      }
    }
    return allOk;
  };
  const [duePickerOpen, setDuePickerOpen] = React.useState(false);
  const [dueAnchor, setDueAnchor] = React.useState<DOMRect | null>(null);
  const dueTriggerRef = React.useRef<HTMLButtonElement>(null);
  const [reminderPickerOpen, setReminderPickerOpen] = React.useState(false);
  const [reminderAnchor, setReminderAnchor] = React.useState<DOMRect | null>(
    null,
  );
  const reminderTriggerRef = React.useRef<HTMLButtonElement>(null);
  const [detailsCollapsed, setDetailsCollapsed] = React.useState(false);
  // Active system users — drives the AssigneePicker shown next to
  // the "מוקצה ל" pill (spec 4.4). Loaded once when the drawer mounts.
  const [drawerActiveMembers, setDrawerActiveMembers] = React.useState<
    TeamMember[]
  >([]);
  React.useEffect(() => {
    void listActiveTeamMembersAction().then((m) => setDrawerActiveMembers(m));
  }, []);

  const save = (patch: Partial<ContactInput>) =>
    onSave({ ...patchOf(task), ...patch });

  // Title / description are free-text. We keep a local draft and only commit
  // on blur (or Enter for the title) so typing doesn't hit the DB per keystroke.
  const [titleDraft, setTitleDraft] = React.useState(task.title);
  const [descDraft, setDescDraft] = React.useState(task.description);
  // Re-seed the draft when a *different* task is opened in the same drawer
  // instance (id change), so we don't show the previous task's text.
  const lastTaskIdRef = React.useRef(task.id);
  if (lastTaskIdRef.current !== task.id) {
    lastTaskIdRef.current = task.id;
    setTitleDraft(task.title);
    setDescDraft(task.description);
  }
  const commitTitle = () => {
    const v = titleDraft.trim();
    if (v && v !== task.title) save({ title: v });
    else if (!v) setTitleDraft(task.title); // empty → revert visually
  };
  const commitDescription = () => {
    if (descDraft !== task.description) save({ description: descDraft });
  };

  const mentionOptions = React.useMemo(
    () => {
      // Prefer real PipelineItem rows when we have them (they carry real
      // ids so the renderer can route clicks to
      // /dashboard/pipeline?openItem=<id>). Fall back to the task-derived
      // synthetic entries when no opportunity list is in scope. Either
      // path includes tasks themselves so a task can @-mention another.
      if (mentionOpportunities.length > 0) {
        return buildMentionOptions({
          contacts: linkableContacts,
          opportunities: mentionOpportunities,
          tasks: allTasks,
        });
      }
      return buildTaskMentionOptions(linkableContacts, allTasks);
    },
    [linkableContacts, allTasks, mentionOpportunities],
  );

  const linkedContact = React.useMemo(
    () =>
      task.linkedContactId
        ? linkableContacts.find((c) => c.id === task.linkedContactId)
        : undefined,
    [task.linkedContactId, linkableContacts],
  );
  const isLinkedContact = task.linkedEntityType === "contact" && !!linkedContact;
  const cleanPhone = isLinkedContact
    ? (linkedContact.phone.replace(/[^0-9+]/g, "") ?? "")
    : "";
  const waPhone = isLinkedContact
    ? (linkedContact.phone.replace(/[^0-9]/g, "") ?? "")
    : "";
  const linkedEmail = isLinkedContact ? linkedContact.email?.trim() : "";

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  React.useEffect(() => {
    let live = true;
    getTaskActivitiesAction(task.id).then((a) => {
      if (live) setActs(a);
    });
    return () => {
      live = false;
    };
  }, [task.id]);

  const addActivity = () => {
    const body = draft.trim();
    if (!body) return;
    if (editingActId) {
      void updateTaskActivityAction(editingActId, {
        body,
        occurredAt: actAt,
      }).then((r) => {
        if (r.error || !r.data) {
          setActErr(r.error ?? "עדכון נכשל");
          return;
        }
        setActs((p) =>
          p ? p.map((a) => (a.id === editingActId ? r.data! : a)) : p,
        );
        setEditingActId(null);
        setDraft("");
        setActAt(new Date().toISOString());
      });
      return;
    }
    setDraft("");
    void createTaskActivityAction(task.id, body, actAt).then((r) => {
      if (r.error || !r.data) {
        setActErr(r.error ?? "הוספה נכשלה");
        return;
      }
      setActs((p) => [r.data!, ...(p ?? [])]);
      setActAt(new Date().toISOString());
      // List renders chronologically (oldest → newest), so scroll to
      // the BOTTOM where the freshly-added entry now lives. Two nested
      // `requestAnimationFrame`s defer the scroll until React has
      // committed the new <li> — otherwise `scrollHeight` is read
      // before the new row exists and we land one row short.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const el = activityListRef.current;
          if (el) el.scrollTop = el.scrollHeight;
        });
      });
    });
  };
  const restoreActivity = React.useCallback((activity: TaskActivity) => {
    setActs((p) => {
      if (!p || p.some((a) => a.id === activity.id)) return p;
      return [...p, activity].sort(
        (a, b) =>
          new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
      );
    });
  }, []);

  // BUG-007 — same rule as task deletion: delete now, undo restores. The
  // old version cleared its pending timer on unmount, so closing the drawer
  // (or leaving the page) within 3s silently kept the entry.
  const removeActivity = React.useCallback(
    (activity: TaskActivity) => {
      setConfirmDeleteActId(null);
      void runUndoableDelete<TaskActivity, Record<string, unknown>>(
        {
          hide: () =>
            setActs((p) => (p ? p.filter((a) => a.id !== activity.id) : p)),
          show: () => restoreActivity(activity),
          remove: () => deleteTaskActivityAction(activity.id),
          restore: restoreTaskActivityAction,
          undoRef,
          onDeleted: (_n, undoable) => onSuccessToast("התיעוד נמחק", undoable),
          onError: (msg) => onErrorToast(`מחיקת התיעוד נכשלה: ${msg}`),
          onRestoreError: (msg) => onErrorToast(msg),
        },
        [activity.id],
        [activity],
      );
    },
    [onSuccessToast, onErrorToast, restoreActivity, undoRef],
  );

  const attachFiles = (files: FileList) => {
    const names = Array.from(files)
      .map((f) => f.name)
      .join(", ");
    setDraft((d) => `${d}${d ? "\n" : ""}📎 ${names}\n`);
  };

  const shortId = task.id.startsWith("tmp_") ? "—" : task.id.slice(0, 4);

  const tomorrowISO = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0, 10);
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`משימה ${task.title}`}
        onClick={onClose}
        className="dialog-anim-backdrop fixed inset-0 z-[80] bg-black/40 backdrop-blur-sm"
      >
        <div
          dir="rtl"
          onClick={(e) => e.stopPropagation()}
          style={{ width: drawerWidth }}
          // Spec 8 §22 — safe-area padding on the edges the drawer touches.
          className="drawer-anim-left absolute left-0 top-0 flex h-full max-w-full flex-col overflow-hidden bg-[var(--color-bg-soft)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pt-[env(safe-area-inset-top)] shadow-[8px_0_40px_rgba(15,17,21,0.25)]"
        >
          <DrawerResizeHandle onPointerDown={startResize} />
          {/* Header */}
          <div className="shrink-0 bg-white px-5 pb-4 pt-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[var(--color-primary)] text-white">
                  <BriefcaseGlyph />
                </span>
                <div className="min-w-0 flex-1 text-right">
                  <input
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={commitTitle}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        e.currentTarget.blur();
                      } else if (e.key === "Escape") {
                        setTitleDraft(task.title);
                        e.currentTarget.blur();
                      }
                    }}
                    className="w-full truncate border-0 bg-transparent p-0 text-[19px] font-bold text-[var(--color-fg)] outline-none focus:ring-0"
                    aria-label="כותרת משימה"
                  />
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--color-fg-muted)]">
                    <StatusCell
                      status={task.status}
                      onChange={(s) => save({ status: s })}
                    />
                    <span className="text-[var(--color-fg-subtle)]">|</span>
                    <span className="text-[11px]">ID-{shortId}</span>
                    <span className="text-[var(--color-fg-subtle)]">|</span>
                    <span className="text-[11px]">
                      נוצר ב-{fmtDate(task.createdAt)}
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {canEdit && confirmDelete && (
                  <div className="inline-flex h-9 items-stretch overflow-hidden whitespace-nowrap rounded-full border border-[#FF2056]">
                    <button
                      type="button"
                      onClick={onDelete}
                      className="inline-flex items-center gap-1.5 bg-[#FF2056] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#e01b4c]"
                    >
                      אישור מחיקה
                      <TrashGlyphSmall />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="border-s border-[#FF2056] bg-white px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
                    >
                      ביטול
                    </button>
                  </div>
                )}
                {canEdit && (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      aria-label="מחק משימה"
                      className="grid h-9 w-9 place-items-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] transition-colors hover:text-[#FF2056]"
                    >
                      <TrashGlyphSmall />
                    </button>
                    <span className="h-6 w-px bg-[var(--color-border)]" />
                  </>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="סגור"
                  className="grid h-9 w-9 place-items-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>
          </div>

          {/* Body — single outer scroll. Details flow naturally; the
              activity card at the bottom is collapsible (default closed),
              so when it's open it caps at 60vh and scrolls internally
              without shoving the task details off-screen. */}
          {/* `@container` makes the form grids inside respond to the
              drawer's own width (drag-resize), not the viewport.
              Whole-body skeleton while activities fetch — quick
              actions, details card, activity log all appear as
              placeholders together. */}
          <div className="scrollbar-modern @container flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
            {acts === null && (
              <SkeletonDrawerBody
                sections={1}
                quickActions={3}
                withHeader={false}
              />
            )}
            <div className={acts === null ? "hidden" : "space-y-4"}>
            {/* Quick actions — RTL order: סמן כבוצע (right) → תאום
                (mid) → דחה (left). Moved out of the header into the
                body so they're covered by the skeleton during the
                open-time fetch (consistent with the Contact /
                Pipeline / Document drawers). */}
            <div className="grid grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => onSave({ ...patchOf(task), status: "הושלם" })}
                className="flex flex-col items-center gap-2 rounded-2xl border border-[var(--color-border-soft)] bg-white py-4 transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span className="grid h-9 w-9 place-items-center rounded-full bg-[#E6FBF0] text-[#12B76A]">
                  <CheckCircleSmallGlyph />
                </span>
                <span className="text-[12px] font-medium text-[var(--color-fg)]">
                  סמן כבוצע
                </span>
              </button>
              {/* Spec 4.5 — was a dead button with no onClick. Schedules
                  a follow-up by writing tomorrow at 09:00 into the
                  task's `reminderAt`, then surfaces a confirmation
                  toast. Lightweight in-task action (no calendar event
                  navigation) so the user stays in the task drawer. */}
              <button
                type="button"
                onClick={() => {
                  const t = new Date();
                  t.setDate(t.getDate() + 1);
                  t.setHours(9, 0, 0, 0);
                  onSave({
                    ...patchOf(task),
                    reminderAt: t.toISOString(),
                  });
                  onSuccessToast("פולואו-אפ נקבע למחר ב-09:00", false);
                }}
                className="flex flex-col items-center gap-2 rounded-2xl border border-[var(--color-border-soft)] bg-white py-4 transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span className="grid h-9 w-9 place-items-center rounded-full bg-[var(--color-primary-bg)] text-[var(--color-primary)]">
                  <PlusBigGlyph />
                </span>
                <span className="text-[12px] font-medium text-[var(--color-fg)]">
                  תאום פגישה/פולואו-אפ
                </span>
              </button>
              {/* Spec 4.6 — postpone-to-tomorrow now surfaces a
                  success toast so the user gets explicit feedback the
                  action landed. */}
              <button
                type="button"
                onClick={() => {
                  onSave({ ...patchOf(task), dueDate: tomorrowISO() });
                  onSuccessToast("המשימה נדחתה למחר", false);
                }}
                className="flex flex-col items-center gap-2 rounded-2xl border border-[var(--color-border-soft)] bg-white py-4 transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span className="grid h-9 w-9 place-items-center rounded-full bg-[var(--color-primary-bg)] text-[var(--color-primary)]">
                  <CalGlyph />
                </span>
                <span className="text-[12px] font-medium text-[var(--color-fg)]">
                  דחה למחר
                </span>
              </button>
            </div>
            <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_1px_2px_rgba(15,17,21,0.04)]">
              {/* Whole header row toggles the section — same chrome as
                  the Contact / Document / Pipeline drawers: lavender
                  icon tile on the visual right (RTL start), bold title
                  in the middle, simple chevron on the visual left. */}
              <div
                role="button"
                tabIndex={0}
                aria-expanded={!detailsCollapsed}
                aria-label={detailsCollapsed ? "הרחב פרטים" : "צמצם פרטים"}
                onClick={() => setDetailsCollapsed((c) => !c)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setDetailsCollapsed((c) => !c);
                  }
                }}
                className="flex w-full cursor-pointer select-none items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <div className="flex min-w-0 items-center gap-2.5 text-right">
                  <span
                    aria-hidden="true"
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
                  >
                    <TagGlyph />
                  </span>
                  <h3 className="truncate text-[15px] font-bold text-[var(--color-fg)]">
                    פרטים
                  </h3>
                </div>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className={[
                    "shrink-0 text-[var(--color-fg-muted)] transition-transform",
                    detailsCollapsed ? "rotate-180" : "",
                  ].join(" ")}
                >
                  <path d="m6 15 6-6 6 6" />
                </svg>
              </div>
              {!detailsCollapsed && (
              <div className="border-t border-[var(--color-border-soft)] p-4">
              <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold text-[#8E9AAF]">
                <span className="text-[#B8C4D4]">
                  <TagGlyph />
                </span>
                תיאור
              </span>
              <textarea
                value={descDraft}
                onChange={(e) => setDescDraft(e.target.value)}
                onBlur={commitDescription}
                rows={3}
                placeholder="הוסף תיאור…"
                className="mt-1.5 w-full resize-none border-0 bg-transparent p-0 text-right text-[14px] leading-[1.65] text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)] focus:ring-0"
              />

              {/* Single column at narrow drawer widths, two columns
                  once the drawer is dragged past ~560px (container query
                  on the parent `@container`). */}
              <div className="mt-5 grid grid-cols-1 gap-x-10 gap-y-7 border-t border-[var(--color-border-soft)] pt-5 @[560px]:grid-cols-2">
                <TaskDrawerMeta
                  icon={<ClockGlyph />}
                  label="תאריך לביצוע"
                  value={
                    <button
                      ref={dueTriggerRef}
                      type="button"
                      onClick={() => {
                        setDueAnchor(
                          dueTriggerRef.current?.getBoundingClientRect() ??
                            null,
                        );
                        setDuePickerOpen(true);
                      }}
                      className="font-bold text-[var(--color-fg)] hover:underline"
                    >
                      {task.dueDate ? fmtDateWithTime(task.dueDate) : "—"}
                    </button>
                  }
                />
                <TaskDrawerMeta
                  icon={<PersonGlyph />}
                  label="מוקצה ל"
                  value={
                    <AssigneePicker
                      value={task.assignee}
                      members={drawerActiveMembers}
                      menuWidth={280}
                      onChange={(name) => save({ assignee: name })}
                      renderTrigger={({ value, triggerRef, toggle }) => (
                        <button
                          ref={triggerRef}
                          type="button"
                          onClick={toggle}
                          className="inline-flex items-center gap-1.5 font-bold text-[var(--color-fg)]"
                        >
                          {value ? (
                            <>
                              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#E8F0FE] text-[11px] font-bold text-[var(--color-primary-strong)]">
                                {value.trim().slice(0, 2)}
                              </span>
                              <span className="font-bold">{value}</span>
                            </>
                          ) : (
                            <span className="text-[var(--color-fg-subtle)]">
                              בחר אחראי
                            </span>
                          )}
                        </button>
                      )}
                    />
                  }
                />
                <TaskDrawerMeta
                  icon={<BellGlyph />}
                  label="תזכורת"
                  value={
                    <button
                      ref={reminderTriggerRef}
                      type="button"
                      onClick={() => {
                        setReminderAnchor(
                          reminderTriggerRef.current?.getBoundingClientRect() ??
                            null,
                        );
                        setReminderPickerOpen(true);
                      }}
                      dir="ltr"
                      className={
                        task.reminderAt
                          ? "font-bold text-[var(--color-fg)] hover:underline"
                          : "font-medium text-[var(--color-fg-subtle)] hover:underline"
                      }
                    >
                      {task.reminderAt ? fmtDateTime(task.reminderAt) : "—"}
                    </button>
                  }
                />
                <TaskDrawerMeta
                  icon={<InfoGlyph />}
                  label="דחיפות"
                  value={
                    <PriorityCell
                      priority={task.priority}
                      onChange={(p) => save({ priority: p })}
                    />
                  }
                />
              </div>
              {duePickerOpen && (
                <DatePicker
                  value={(task.dueDate ?? "").split("T")[0] || null}
                  time={((task.dueDate ?? "").split("T")[1] ?? "09:00").slice(
                    0,
                    5,
                  )}
                  initialWithTime={(task.dueDate ?? "").includes("T")}
                  anchorRect={dueAnchor}
                  onChange={(d, t) => {
                    if (d !== null) save({ dueDate: t ? `${d}T${t}` : d });
                  }}
                  onClose={() => setDuePickerOpen(false)}
                />
              )}
              {reminderPickerOpen && (() => {
                // task.reminderAt is a full ISO; convert to local "yyyy-mm-ddThh:mm"
                // so the picker's expected date/time slots line up.
                const local = isoToLocalInput(task.reminderAt);
                return (
                  <DatePicker
                    value={local.split("T")[0] || null}
                    time={(local.split("T")[1] ?? "09:00").slice(0, 5)}
                    initialWithTime={!!task.reminderAt}
                    anchorRect={reminderAnchor}
                    onChange={(d, t) => {
                      if (d === null) return;
                      const next = t ? `${d}T${t}` : d;
                      save({ reminderAt: new Date(next).toISOString() });
                    }}
                    onClose={() => setReminderPickerOpen(false)}
                  />
                );
              })()}

              <div className="mt-7">
                <TaskDrawerEntityLink
                  contacts={linkableContacts}
                  tasks={allTasks}
                  excludeTaskId={task.id}
                  // Footer pill is labelled "איש קשר" — restrict the
                  // autocomplete to contacts only, matching the
                  // new-task dialog's behavior.
                  contactsOnly
                  value={{
                    linkedEntityType: task.linkedEntityType,
                    linkedContactId: task.linkedContactId,
                    linkedEntity: task.linkedEntity,
                  }}
                  onChange={(v) => save(v)}
                  communicationActions={
                    <>
                      <a
                        href={cleanPhone ? `tel:${cleanPhone}` : "#"}
                        aria-disabled={!isLinkedContact || !cleanPhone}
                        onClick={(e) => {
                          if (!isLinkedContact || !cleanPhone) e.preventDefault();
                        }}
                        className={[
                          DRAWER_COMM_BTN_CLS,
                          "text-[#6B8CFF]",
                          (!isLinkedContact || !cleanPhone) &&
                            "pointer-events-none opacity-40",
                        ].join(" ")}
                      >
                        <PhoneGlyph />
                      </a>
                      <a
                        href={linkedEmail ? `mailto:${linkedEmail}` : "#"}
                        aria-disabled={!isLinkedContact || !linkedEmail}
                        onClick={(e) => {
                          if (!isLinkedContact || !linkedEmail) e.preventDefault();
                        }}
                        className={[
                          DRAWER_COMM_BTN_CLS,
                          (!isLinkedContact || !linkedEmail) &&
                            "pointer-events-none opacity-40",
                        ].join(" ")}
                      >
                        <MailGlyph />
                      </a>
                      <a
                        href={waPhone ? `https://wa.me/${waPhone}` : "#"}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-disabled={!isLinkedContact || !waPhone}
                        onClick={(e) => {
                          if (!isLinkedContact || !waPhone) e.preventDefault();
                        }}
                        className={[
                          DRAWER_COMM_BTN_CLS,
                          (!isLinkedContact || !waPhone) &&
                            "pointer-events-none opacity-40",
                        ].join(" ")}
                      >
                        <WhatsappGlyph />
                      </a>
                    </>
                  }
                />
              </div>
              </div>
              )}
            </div>

            </div>

            {/* Collapsible activity & documentation. Default closed. */}
            <div
              className={[
                "shrink-0 rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_1px_2px_rgba(15,17,21,0.04)]",
                actExpanded ? "flex h-[60vh] min-h-[300px] flex-col" : "",
              ].join(" ")}
            >
              <button
                type="button"
                onClick={() => setActExpanded((v) => !v)}
                aria-expanded={actExpanded}
                className="flex w-full shrink-0 items-center justify-between gap-2.5 px-4 py-3 text-right transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span className="flex items-center gap-2.5">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#E8E8FF] text-[var(--color-primary-strong)]">
                    <ChatBubbleGlyph />
                  </span>
                  <span className="flex items-center gap-2">
                    <h3 className="text-[15px] font-bold text-[var(--color-fg)]">
                      תיעוד ופעילויות
                    </h3>
                    {(acts?.length ?? 0) > 0 && (
                      <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[var(--color-bg-soft)] px-1.5 text-[11px] font-bold text-[var(--color-fg-muted)]">
                        {acts?.length}
                      </span>
                    )}
                  </span>
                </span>
                <ActivityChevronGlyph open={actExpanded} />
              </button>

              {actExpanded && (
              <>
              <div
                ref={activityListRef}
                className="scrollbar-modern min-h-0 flex-1 overflow-y-auto px-4 pb-2"
              >
              {actErr && (
                <p className="mb-3 rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px] font-medium text-[var(--color-fg)]">
                  {actErr}
                </p>
              )}

              {/* Replaces the older "טוען…" text — skeleton rows give
                  the user the shape of the upcoming content. */}
              {acts === null && <SkeletonActivityList rows={3} className="py-2" />}
              {acts?.length === 0 && acts !== null && (
                <p className="pb-4 text-center text-[13px] text-[var(--color-fg-subtle)]">
                  אין תיעוד עדיין
                </p>
              )}

              {(acts?.length ?? 0) > 0 && (
                <div className="relative space-y-4">
                  <div
                    aria-hidden
                    className="absolute bottom-3 right-[15px] top-3 w-px bg-[var(--color-border-soft)]"
                  />
                  {/* Render chronologically (oldest first, newest last)
                      so the timeline reads as a natural chat-style
                      feed. The DB returns activities newest-first. */}
                  {[...(acts ?? [])].reverse().map((a) => {
                    const isSystem =
                      a.author === "מערכת" ||
                      a.role === "מערכת" ||
                      a.author === "אוטומציה";
                    return (
                      <div key={a.id} className="relative pr-10">
                        <span className="absolute right-0 top-4 z-[1] grid h-8 w-8 place-items-center rounded-full border border-[var(--color-border-soft)] bg-white text-[var(--color-primary-strong)] shadow-[0_2px_6px_rgba(15,17,21,0.08)]">
                          {isSystem ? <GearGlyph /> : <ChatGlyphSmall />}
                        </span>
                        <div className="rounded-xl border border-[var(--color-border-soft)] bg-white px-4 py-3">
                          <div className="flex items-center justify-between gap-3">
                            <span className="flex min-w-0 items-center gap-2">
                              <span className="truncate text-[14px] font-bold text-[var(--color-fg)]">
                                {a.author || "—"}
                              </span>
                              {a.role ? (
                                <span className="shrink-0 rounded-full bg-[#E8F0FF] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--color-primary-strong)]">
                                  {a.role}
                                </span>
                              ) : null}
                            </span>
                            <span
                              dir="ltr"
                              className="inline-flex shrink-0 items-center gap-1 text-[12px] tabular-nums text-[var(--color-fg-subtle)]"
                            >
                              {fmtDateTime(a.occurredAt)}
                              <ClockTinyGlyph />
                            </span>
                          </div>
                          <p className="mt-2.5 whitespace-pre-wrap text-right text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
                            {renderActivityBody(a.body, mentionOptions, {
                              onContactClick: (id) => {
                                const found = linkableContacts.find(
                                  (c) => c.id === id,
                                );
                                if (!found) return false;
                                setOpenLinkedContact(found);
                                return true;
                              },
                            })}
                          </p>
                          <div
                            dir="ltr"
                            className="mt-3 flex items-center justify-start gap-2"
                          >
                            <button
                              type="button"
                              aria-label="מחיקה"
                              onClick={() => {
                                setConfirmDeleteActId(a.id);
                                setEditingActId(null);
                              }}
                              className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[var(--color-border-soft)] bg-[#EEF4FF] text-[var(--color-fg-muted)] transition-colors hover:border-[var(--color-border)] hover:text-[var(--color-fg)]"
                            >
                              <TrashTinyGlyph />
                            </button>
                            {confirmDeleteActId === a.id && (
                              <TaskActivityDeleteConfirm
                                onCancel={() => setConfirmDeleteActId(null)}
                                onConfirm={() => removeActivity(a)}
                              />
                            )}
                            <button
                              type="button"
                              aria-label="עריכה"
                              onClick={() => {
                                setConfirmDeleteActId(null);
                                setEditingActId(a.id);
                                setDraft(a.body);
                                setActAt(a.occurredAt);
                              }}
                              className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[var(--color-border-soft)] bg-[#EEF4FF] text-[var(--color-fg-muted)] transition-colors hover:border-[var(--color-border)] hover:text-[var(--color-fg)]"
                            >
                              <PencilTinyGlyph />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              </div>

              <div className="shrink-0 border-t border-[var(--color-border-soft)] px-4 py-3">
                <ActivityComposer
                  draft={draft}
                  onDraftChange={setDraft}
                  occurredAt={actAt}
                  onOccurredAtChange={setActAt}
                  mentionOptions={mentionOptions}
                  mentionHandlers={{
                    onContactClick: (id) => {
                      const found = linkableContacts.find((c) => c.id === id);
                      if (!found) return false;
                      setOpenLinkedContact(found);
                      return true;
                    },
                  }}
                  onAttach={attachFiles}
                  onSubmit={addActivity}
                  submitLabel={editingActId ? "שמירת עריכה" : "הוספת תיעוד"}
                />
              </div>
              </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Linked-contact overlay opened when a contact @-mention in the
          activity feed is clicked. Stays mounted on top of the task
          drawer so the user keeps their place. */}
      {openLinkedContact && (
        <ContactOverlayDrawer
          contact={openLinkedContact}
          allContacts={linkableContacts}
          customFields={contactCustomFields}
          onClose={() => setOpenLinkedContact(null)}
          onDelete={handleContactDelete}
          onSave={handleContactSave}
          onUploadFiles={handleContactUpload}
          undoRef={contactUndoRef}
          onSuccessToast={(msg: string) => onSuccessToast(msg)}
          // Bug fix: errors used to be misrouted through
          // onSuccessToast, which rendered failure messages as GREEN
          // success cards. Now they go through onErrorToast which is
          // wired to the error variant.
          onErrorToast={(msg: string) => onErrorToast(msg)}
          childrenRefreshKey={0}
        />
      )}
    </>
  );
}

function TaskActivityDeleteConfirm({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="inline-flex h-8 shrink-0 items-stretch overflow-hidden whitespace-nowrap rounded-full border border-[#FF2056]/35">
      <button
        type="button"
        onClick={onCancel}
        className="bg-white px-3.5 text-[12px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
      >
        ביטול
      </button>
      <button
        type="button"
        onClick={onConfirm}
        className="inline-flex items-center gap-1.5 bg-[#FF2056] px-3 text-[12px] font-semibold text-white transition-colors hover:bg-[#e01b4c]"
      >
        אישור מחיקה
      </button>
    </div>
  );
}

function PencilTinyGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function TrashTinyGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}

function TaskDrawerMeta({
  icon,
  label,
  value,
}: {
  icon?: React.ReactNode;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold text-[#8E9AAF]">
        <span className="text-[#B8C4D4]">{icon}</span>
        {label}
      </span>
      <span className="min-w-0 text-[13px] text-[var(--color-fg)]">{value}</span>
    </div>
  );
}

function patchOf(t: Task): ContactInput {
  return {
    title: t.title,
    description: t.description,
    dueDate: t.dueDate,
    reminderAt: t.reminderAt,
    status: t.status,
    priority: t.priority,
    assignee: t.assignee,
    linkedEntity: t.linkedEntity,
    linkedContactId: t.linkedContactId,
    linkedEntityType: t.linkedEntityType,
  };
}

function BriefcaseGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18" />
    </svg>
  );
}
function CalGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  );
}
function PlusBigGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
function CheckCircleSmallGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12 2.5 2.5 4.5-5" />
    </svg>
  );
}
function TrashGlyphSmall() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}

function TagGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 12 12 20l-9-9V3h8z" />
      <circle cx="7.5" cy="7.5" r="1.2" />
    </svg>
  );
}
function ClockGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}
function PersonGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  );
}
function BellGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" />
    </svg>
  );
}
function InfoGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v4M12 16h.01" />
    </svg>
  );
}
function MailGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </svg>
  );
}
function ChatBubbleGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}
function ChatGlyphSmall() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}
function ClockTinyGlyph() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}
function GearGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
    </svg>
  );
}

function ActivityChevronGlyph({ open }: { open: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={[
        "shrink-0 text-[var(--color-fg-muted)] transition-transform",
        open ? "rotate-180" : "",
      ].join(" ")}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function ChatGlyph({ small = false }: { small?: boolean }) {
  const s = small ? 12 : 16;
  return (
    <svg
      width={s}
      height={s}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.7a8.5 8.5 0 0 1-.9-3.8 8.38 8.38 0 0 1 8.5-8.5 8.5 8.5 0 0 1 8.5 8.5z" />
    </svg>
  );
}

// ISO timestamp -> value for <input type="datetime-local"> (local time, no tz).
function isoToLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

function taskColKind(colKey: string, customFields: CustomFieldDef[]): EditKind {
  if (colKey === "dueDate") return "date";
  if (colKey === "reminderAt") return "datetime";
  const cf = customFields.find((f) => f.id === colKey);
  if (cf)
    return cf.type === "number"
      ? "number"
      : cf.type === "date"
        ? "date"
        : "text";
  return "text";
}

function taskColEditValue(
  c: Contact,
  colKey: string,
  customFields: CustomFieldDef[],
): string {
  switch (colKey) {
    case "description":
      return c.description;
    case "dueDate":
      return c.dueDate ?? "";
    case "reminderAt":
      return isoToLocalInput(c.reminderAt);
    case "priority":
      return c.priority;
    case "assignee":
      return c.assignee;
    case "linkedEntity":
      return c.linkedEntity;
    default: {
      const cf = customFields.find((f) => f.id === colKey);
      if (cf) {
        const v = c.customFields?.[cf.id];
        return v === null || v === undefined ? "" : String(v);
      }
      return "";
    }
  }
}

function buildTaskPatch(
  c: Contact,
  colKey: string,
  raw: string,
  customFields: CustomFieldDef[],
): Partial<ContactInput> | null {
  switch (colKey) {
    case "description":
      return { description: raw };
    case "dueDate":
      return { dueDate: raw || null };
    case "reminderAt":
      return { reminderAt: raw ? new Date(raw).toISOString() : null };
    case "priority":
      return { priority: raw as TaskPriority };
    case "assignee":
      return { assignee: raw };
    case "linkedEntity":
      return { linkedEntity: raw };
    default: {
      const cf = customFields.find((f) => f.id === colKey);
      if (cf) {
        const val =
          raw === "" ? null : cf.type === "number" ? Number(raw) : raw;
        return { customFields: { ...c.customFields, [colKey]: val } };
      }
      return null;
    }
  }
}

function BodyCell({
  colKey,
  contact: c,
  customFields,
  linkableContacts,
  activeMembers,
  selectionMode,
  editing,
  onStatusChange,
  onPriorityChange,
  onAssigneeChange,
  onLinkedEntityChange,
  onOpenDrawer,
  onEditStart,
  onEditCommit,
  onEditCancel,
  query,
}: {
  colKey: string;
  contact: Contact;
  customFields: CustomFieldDef[];
  linkableContacts: CrmContact[];
  /** Active system users — drives the assignee cell's searchable
   *  picker (spec 4.4). */
  activeMembers: TeamMember[];
  selectionMode: boolean;
  editing: boolean;
  onStatusChange: (status: ContactStatus) => void;
  onPriorityChange: (priority: TaskPriority) => void;
  onAssigneeChange: (name: string) => void;
  /** Persist a new linked-contact selection (or clear it via `null`).
   *  Wired to the LinkedContactPicker in the linkedEntity cell. */
  onLinkedEntityChange: (contact: CrmContact | null) => void;
  onOpenDrawer: () => void;
  onEditStart: () => void;
  onEditCommit: (raw: string) => void;
  onEditCancel: () => void;
  query: string;
}) {
  const hl = (t: string) => highlightMatch(t, query);
  // Title opens the drawer; created date is read-only; status and priority keep
  // their own dropdowns. Everything else is editable inline (not while
  // selecting).
  const editable =
    !selectionMode &&
    colKey !== "title" &&
    colKey !== "createdAt" &&
    colKey !== "status" &&
    colKey !== "priority" &&
    // Assignee uses its own AssigneePicker portal (spec 4.4) — the
    // inline text editor would defeat the purpose.
    colKey !== "assignee" &&
    // linkedEntity uses LinkedContactPicker portal — same reason.
    colKey !== "linkedEntity";

  const wrap = (display: React.ReactNode, dir?: "ltr" | "rtl") => (
    <InlineEditCell
      editing={editing}
      editable={editable}
      display={display}
      value={taskColEditValue(c, colKey, customFields)}
      kind={taskColKind(colKey, customFields)}
      dir={dir}
      onStart={onEditStart}
      onCommit={onEditCommit}
      onCancel={onEditCancel}
    />
  );

  switch (colKey) {
    case "title":
      // Keep the title text in flow (so the column keeps its width), then put a
      // full-cell transparent button on top so a click anywhere in the cell
      // opens the drawer. In selection mode the row handles the click instead.
      // The OpenItemIndicator sits at the visual left of the cell as an
      // explicit "open item" affordance, mirroring Monday.com's pattern.
      return (
        <Td className="group font-bold text-[var(--color-fg)]">
          <span className="flex items-center justify-between gap-2">
            <span
              className={[
                "min-w-0 truncate",
                selectionMode ? "" : "group-hover:underline",
              ].join(" ")}
            >
              {hl(c.title)}
            </span>
            {!selectionMode && (
              <OpenItemIndicator
                className="relative z-10"
                onOpen={onOpenDrawer}
              />
            )}
          </span>
          {!selectionMode && (
            <button
              type="button"
              aria-label={`פתח ${c.title}`}
              onClick={onOpenDrawer}
              className="absolute inset-0 cursor-pointer"
            />
          )}
        </Td>
      );
    case "description":
      return (
        <Td className="text-[var(--color-fg-muted)]">
          {wrap(
            <span className="line-clamp-1">
              {c.description ? hl(c.description) : "—"}
            </span>,
          )}
        </Td>
      );
    case "dueDate":
      return (
        <Td
          className={[
            "text-center",
            isOverdue(c)
              ? "font-semibold text-[#FF2056]"
              : "text-[var(--color-fg-muted)]",
          ].join(" ")}
          dir="ltr"
        >
          {wrap(hl(fmtDateWithTime(c.dueDate)), "ltr")}
        </Td>
      );
    case "createdAt":
      return (
        <Td className="text-center text-[var(--color-fg-muted)]" dir="ltr">
          {hl(fmtDate(c.createdAt))}
        </Td>
      );
    case "status":
      return (
        <Td className="text-center">
          <StatusCell status={c.status} onChange={onStatusChange} />
        </Td>
      );
    case "priority":
      return (
        <Td className="text-center">
          <PriorityCell priority={c.priority} onChange={onPriorityChange} />
        </Td>
      );
    case "reminderAt":
      return (
        <Td className="text-center text-[var(--color-fg-muted)]" dir="ltr">
          {wrap(hl(fmtDateTime(c.reminderAt)), "ltr")}
        </Td>
      );
    case "assignee":
      // Spec 4.4 — cell click opens the searchable AssigneePicker
      // menu over active system users. Display chrome (avatar + name)
      // is preserved by overriding the picker's default trigger.
      //
      // Click handling notes:
      //  - `stopPropagation` keeps the click from bubbling to any
      //    row-level handler (which could clobber it before the
      //    picker opens).
      //  - `relative z-10` lifts the trigger above sibling overlays
      //    such as the title cell's full-cell click button.
      //  - `onMouseDown.stopPropagation` mirrors the click guard for
      //    any handler that listens on mousedown instead of click.
      return (
        <Td className="text-[var(--color-fg)]">
          <AssigneePicker
            value={c.assignee}
            members={activeMembers}
            onChange={onAssigneeChange}
            menuWidth={280}
            renderTrigger={({ value, triggerRef, toggle }) => (
              <button
                ref={triggerRef}
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  toggle();
                }}
                className="relative z-10 -m-1 flex w-full items-center gap-2 rounded-md p-1 text-right transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                {value ? (
                  <>
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--color-fg)] text-[11px] font-bold text-white">
                      {value.trim().charAt(0)}
                    </span>
                    <span className="line-clamp-1">{hl(value)}</span>
                  </>
                ) : (
                  // Make the empty state obviously interactive so the
                  // user can tell the cell opens a picker even before
                  // an assignee is set.
                  <span className="inline-flex items-center gap-1 text-[var(--color-fg-subtle)]">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-dashed border-[var(--color-border)] text-[11px]">
                      +
                    </span>
                    <span>בחר</span>
                  </span>
                )}
              </button>
            )}
          />
        </Td>
      );
    case "linkedEntity": {
      const linked = c.linkedContactId
        ? linkableContacts.find((lc) => lc.id === c.linkedContactId)
        : null;
      const isContactLink = c.linkedEntityType === "contact" && !!linked;
      // Spec — inline-edit the linked contact via a searchable picker
      // (mirrors the assignee cell pattern). Click the chip → portal
      // menu opens with name/email/phone search; click a row →
      // `onLinkedEntityChange(contact)` writes the FK + denormalised
      // display copy. The "ללא" row inside the menu clears the link.
      return (
        <Td className="text-[var(--color-fg-muted)]">
          <LinkedContactPicker
            value={c.linkedContactId ?? ""}
            contacts={linkableContacts}
            onChange={onLinkedEntityChange}
            renderTrigger={({ triggerRef, toggle }) => (
              <button
                ref={triggerRef}
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  toggle();
                }}
                className="relative z-10 -m-1 inline-flex w-full items-center gap-1 rounded-md p-1 text-right transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                {isContactLink && linked ? (
                  <LinkedContactChip
                    name={linked.fullName}
                    company={linked.company}
                    phone={linked.phone}
                    email={linked.email}
                  />
                ) : c.linkedEntity ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border-soft)] bg-white px-2.5 py-1 text-[12px]">
                    <LayersIcon size={13} className="shrink-0 text-[#8B9BFF]" />
                    {hl(c.linkedEntity)}
                  </span>
                ) : (
                  // Empty-state placeholder that reads as clickable.
                  <span className="inline-flex items-center gap-1 text-[var(--color-fg-subtle)]">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-dashed border-[var(--color-border)] text-[11px]">
                      +
                    </span>
                    <span>בחר</span>
                  </span>
                )}
              </button>
            )}
          />
        </Td>
      );
    }
    default: {
      const cf = customFields.find((f) => f.id === colKey);
      if (cf) {
        const raw = c.customFields?.[cf.id];
        const empty = raw === null || raw === undefined || raw === "";
        const text = empty
          ? "—"
          : cf.type === "date"
            ? fmtDateWithTime(String(raw))
            : String(raw);
        return (
          <Td
            className={
              empty
                ? "text-[var(--color-fg-subtle)]"
                : "text-[var(--color-fg-muted)]"
            }
          >
            {wrap(empty ? "—" : hl(text))}
          </Td>
        );
      }
      return <Td />;
    }
  }
}

function SortableColumnRow({
  colKey,
  label,
  visible,
  onToggle,
}: {
  colKey: string;
  label: string;
  visible: boolean;
  onToggle: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: colKey });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-3 bg-white px-4 py-2.5 text-[14px]"
    >
      {/* Drag handle — rightmost (RTL start); only this starts a drag. */}
      <span
        {...attributes}
        {...listeners}
        aria-label="גרור לסידור עמודות"
        className="grid shrink-0 cursor-grab touch-none place-items-center text-[var(--color-fg-subtle)] active:cursor-grabbing"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="9" cy="6" r="1.5" />
          <circle cx="9" cy="12" r="1.5" />
          <circle cx="9" cy="18" r="1.5" />
          <circle cx="15" cy="6" r="1.5" />
          <circle cx="15" cy="12" r="1.5" />
          <circle cx="15" cy="18" r="1.5" />
        </svg>
      </span>

      {/* Check toggle — to the left of the drag handle. */}
      <button
        type="button"
        onClick={onToggle}
        aria-label={visible ? "הסתר עמודה" : "הצג עמודה"}
        aria-pressed={visible}
        className="shrink-0"
      >
        <span
          aria-hidden="true"
          className={[
            "grid h-[18px] w-[18px] place-items-center rounded-full transition-colors",
            visible
              ? "bg-[var(--color-primary)] text-white"
              : "border border-[var(--color-border)] bg-white",
          ].join(" ")}
        >
          {visible && (
            <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
              <path
                d="M2.5 6.3 4.8 8.6 9.5 3.4"
                stroke="white"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </span>
      </button>

      {/* Label — fills the rest on the left. */}
      <button
        type="button"
        onClick={onToggle}
        className="flex-1 text-right text-[var(--color-fg)]"
      >
        {label}
      </button>
    </div>
  );
}

function PencilGlyphSmall() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
    </svg>
  );
}

/** Custom-column row with edit/delete actions (the user-defined columns). */
function SortableCustomColumnRow({
  colKey,
  label,
  visible,
  onToggle,
  onEdit,
  onDelete,
}: {
  colKey: string;
  label: string;
  visible: boolean;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: colKey });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-2.5 bg-white px-4 py-2.5 text-[14px]"
    >
      <span
        {...attributes}
        {...listeners}
        aria-label="גרור לסידור עמודות"
        className="grid shrink-0 cursor-grab touch-none place-items-center text-[var(--color-fg-subtle)] active:cursor-grabbing"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="9" cy="6" r="1.5" />
          <circle cx="9" cy="12" r="1.5" />
          <circle cx="9" cy="18" r="1.5" />
          <circle cx="15" cy="6" r="1.5" />
          <circle cx="15" cy="12" r="1.5" />
          <circle cx="15" cy="18" r="1.5" />
        </svg>
      </span>

      <button
        type="button"
        onClick={onToggle}
        aria-label={visible ? "הסתר עמודה" : "הצג עמודה"}
        aria-pressed={visible}
        className="shrink-0"
      >
        <span
          aria-hidden="true"
          className={[
            "grid h-[18px] w-[18px] place-items-center rounded-full transition-colors",
            visible
              ? "bg-[var(--color-primary)] text-white"
              : "border border-[var(--color-border)] bg-white",
          ].join(" ")}
        >
          {visible && (
            <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
              <path
                d="M2.5 6.3 4.8 8.6 9.5 3.4"
                stroke="white"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </span>
      </button>

      <button
        type="button"
        onClick={onToggle}
        className="min-w-0 flex-1 truncate text-right text-[var(--color-fg)]"
      >
        {label}
      </button>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onEdit}
          aria-label="ערוך שדה"
          className="grid h-7 w-7 place-items-center rounded-full border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
        >
          <PencilGlyphSmall />
        </button>
        <button
          type="button"
          onClick={onDelete}
          aria-label="מחק שדה"
          className="grid h-7 w-7 place-items-center rounded-full border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
        >
          <TrashGlyphSmall />
        </button>
      </div>
    </div>
  );
}

function AddCustomFieldDialog({
  initial,
  onClose,
  onSave,
}: {
  initial?: CustomFieldDef;
  onClose: () => void;
  onSave: (label: string, type: CustomFieldType) => void;
}) {
  const [name, setName] = React.useState(initial?.label ?? "");
  const [type, setType] = React.useState<CustomFieldType | null>(
    initial?.type ?? null,
  );
  const [typeOpen, setTypeOpen] = React.useState(!initial);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed || !type) return;
    onSave(trimmed, type);
  };

  const TYPES: { value: CustomFieldType; label: string }[] = [
    { value: "text", label: "טקסט" },
    { value: "date", label: "תאריך" },
    { value: "number", label: "מספר" },
  ];

  const selectedTypeLabel = TYPES.find((t) => t.value === type)?.label;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card w-full max-w-[340px] rounded-2xl bg-white p-5 shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[16px] font-bold text-[var(--color-fg)]">
            {initial ? "עריכת עמודה" : "הוספת עמודה חדשה"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-7 w-7 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="שם העמודה"
          className="mt-5 h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-right text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
        />

        <div className="mt-3 overflow-hidden rounded-xl border border-[var(--color-border)] bg-white">
          <button
            type="button"
            aria-expanded={typeOpen}
            onClick={() => setTypeOpen((open) => !open)}
            className="flex h-11 w-full items-center justify-between px-4 text-right"
          >
            <span
              className={
                selectedTypeLabel
                  ? "text-[14px] text-[var(--color-fg)]"
                  : "text-[14px] text-[var(--color-fg-subtle)]"
              }
            >
              {selectedTypeLabel ?? "סוג עמודה"}
            </span>
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className={[
                "shrink-0 text-[var(--color-fg-muted)] transition-transform",
                typeOpen ? "rotate-180" : "",
              ].join(" ")}
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>

          {typeOpen && (
            <div className="border-t border-[var(--color-border-soft)] py-1">
              {TYPES.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => {
                    setType(t.value);
                    setTypeOpen(false);
                  }}
                  className={[
                    "block w-full px-4 py-2.5 text-right text-[14px] transition-colors hover:bg-[var(--color-bg-soft)]",
                    type === t.value
                      ? "font-semibold text-[var(--color-primary-strong)]"
                      : "text-[var(--color-fg)]",
                  ].join(" ")}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={submit}
          disabled={!name.trim() || !type}
          className="mt-5 h-11 w-full rounded-full border border-[var(--color-primary-soft)] bg-[var(--color-primary-bg)] text-[14px] font-semibold text-[var(--color-primary-strong)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {initial ? "שמירה" : "שמירה והוספה לטבלה"}
        </button>
      </div>
    </div>
  );
}


function ModernCheckbox({
  checked,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
}) {
  return (
    <label className="inline-flex cursor-pointer items-center align-middle">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-label={ariaLabel}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className={[
          "grid h-[18px] w-[18px] place-items-center rounded-[6px] border transition-all duration-150",
          checked
            ? "scale-100 border-[var(--color-primary)] bg-[var(--color-primary)]"
            : "border-[var(--color-border)] bg-white peer-hover:border-[var(--color-primary)]",
          "peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--color-primary)]/30",
        ].join(" ")}
      >
        <svg
          width="11"
          height="11"
          viewBox="0 0 12 12"
          fill="none"
          className={[
            "transition-opacity duration-150",
            checked ? "opacity-100" : "opacity-0",
          ].join(" ")}
        >
          <path
            d="M2.5 6.3 4.8 8.6 9.5 3.4"
            stroke="white"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    </label>
  );
}

function StatusBadge({ status }: { status: ContactStatus }) {
  const s = STATUS_CONFIG[status];
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold"
      style={{ backgroundColor: s.bg, color: s.fg }}
    >
      {status}
      <svg
        width="10"
        height="10"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    </span>
  );
}

/* -------------------------------------------------------------------------
 * LinkedContactChip — chip for the linked-contact case of the linkedEntity
 * column. Hovering opens a portaled card with the contact's full details
 * (avatar + name + company + phone + email), mirroring the design pattern
 * used in DocumentsView. The card is anchored to the chip's right edge so
 * it floats below the cell in RTL layout.
 * ----------------------------------------------------------------------- */
function LinkedContactChip({
  name,
  company,
  phone,
  email,
}: {
  name: string;
  company: string;
  phone: string;
  email: string;
}) {
  const [hover, setHover] = React.useState(false);
  const wrapRef = React.useRef<HTMLSpanElement>(null);
  const [coords, setCoords] = React.useState<{
    top: number;
    right: number;
  } | null>(null);

  const openCard = () => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (rect) {
      setCoords({
        top: rect.bottom + 8,
        right: window.innerWidth - rect.right,
      });
    }
    setHover(true);
  };

  const initials = name.trim().split(/\s+/);
  const avatar =
    initials.length >= 2
      ? initials[0][0] + initials[1][0]
      : name.trim().slice(0, 2) || "?";

  return (
    <>
      <span
        ref={wrapRef}
        onMouseEnter={openCard}
        onMouseLeave={() => setHover(false)}
        className="inline-flex cursor-default items-center gap-1.5 rounded-full border border-[var(--color-border-soft)] bg-white py-1 pl-2 pr-1 text-[12px] font-medium text-[var(--color-fg)]"
      >
        <span className="line-clamp-1">{name}</span>
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#7AB7E3] text-[10px] font-bold text-white">
          {avatar}
        </span>
      </span>

      {hover && coords &&
        createPortal(
          <div
            dir="rtl"
            onMouseEnter={() => setHover(true)}
            onMouseLeave={() => setHover(false)}
            style={{ top: coords.top, right: coords.right }}
            className="pointer-events-auto fixed z-[80] w-[280px] max-w-[calc(100vw-2rem)] rounded-2xl bg-white p-4 shadow-[0_12px_32px_rgba(15,17,21,0.18)] ring-1 ring-[var(--color-border-soft)]"
          >
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#7AB7E3] text-[13px] font-bold text-white">
                {avatar}
              </span>
              <div className="min-w-0 flex-1 text-right">
                <p className="truncate text-[14px] font-bold text-[var(--color-fg)]">
                  {name}
                </p>
                {company && (
                  <p className="truncate text-[12px] text-[var(--color-fg-muted)]">
                    לקוח בחברה: {company}
                  </p>
                )}
              </div>
            </div>

            {(phone || email) && (
              <div className="mt-3 border-t border-[var(--color-border-soft)] pt-3">
                {phone && (
                  <div className="flex items-center justify-between gap-2 py-1 text-[13px]">
                    <span
                      aria-hidden="true"
                      className="text-[var(--color-fg-muted)]"
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                      </svg>
                    </span>
                    <span dir="ltr" className="font-medium text-[var(--color-fg)]">
                      {phone}
                    </span>
                  </div>
                )}
                {email && (
                  <div className="flex items-center justify-between gap-2 py-1 text-[13px]">
                    <span
                      aria-hidden="true"
                      className="text-[var(--color-fg-muted)]"
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <rect x="2" y="4" width="20" height="16" rx="2" />
                        <path d="m2 7 10 6 10-6" />
                      </svg>
                    </span>
                    <span
                      dir="ltr"
                      className="truncate font-medium text-[var(--color-fg)]"
                    >
                      {email}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

function StatusCell({
  status,
  onChange,
}: {
  status: ContactStatus;
  onChange: (status: ContactStatus) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState({ top: 0, left: 0 });

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setCoords({ top: rect.bottom + 6, left: rect.left });
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        !triggerRef.current?.contains(t) &&
        !menuRef.current?.contains(t)
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    // The menu is fixed-positioned, so close it if the page/table scrolls
    // (re-anchoring would be more work than it's worth here).
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? setOpen(false) : openMenu())}
        className="cursor-pointer"
      >
        <StatusBadge status={status} />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            dir="rtl"
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-[120] w-[200px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            {STATUS_MENU.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="menuitem"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span>{opt.label}</span>
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: STATUS_CONFIG[opt.value].dot }}
                />
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

function PriorityBadge({ priority }: { priority: TaskPriority }) {
  const pc = PRIORITY_CONFIG[priority];
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold"
      style={{ backgroundColor: pc.bg, color: pc.fg }}
    >
      {priority}
      <svg
        width="10"
        height="10"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    </span>
  );
}

// Mirrors StatusCell: the priority pill is the trigger and opens a dotted menu.
function PriorityCell({
  priority,
  onChange,
}: {
  priority: TaskPriority;
  onChange: (priority: TaskPriority) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState({ top: 0, left: 0 });

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setCoords({ top: rect.bottom + 6, left: rect.left });
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !menuRef.current?.contains(t)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? setOpen(false) : openMenu())}
        className="cursor-pointer"
      >
        <PriorityBadge priority={priority} />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            dir="rtl"
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-[120] w-[200px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            {PRIORITIES.map((value) => (
              <button
                key={value}
                type="button"
                role="menuitem"
                onClick={() => {
                  onChange(value);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span>{value}</span>
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: PRIORITY_CONFIG[value].dot }}
                />
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

/* -------------------------------------------------------------------------
 * Kanban view — status columns built from TASK_STATUSES (plus an extra
 * column per unknown status so no card disappears). Cards drag between
 * columns via the same native-DnD pattern as PipelinesView's KanbanBoard.
 * ----------------------------------------------------------------------- */

function TaskKanbanBoard({
  tasks,
  canEdit,
  onOpen,
  onMove,
  onAdd,
  assigneeAvatars = {},
}: {
  tasks: Task[];
  canEdit: boolean;
  onOpen: (task: Task) => void;
  onMove: (id: string, status: ContactStatus) => void;
  onAdd: (status: ContactStatus) => void;
  assigneeAvatars?: Record<string, string>;
}) {
  const columns = React.useMemo(() => {
    const keys: string[] = [...TASK_STATUSES];
    for (const t of tasks) {
      const s = String(t.status);
      if (!keys.includes(s)) keys.push(s);
    }
    return keys;
  }, [tasks]);

  const byStatus = React.useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const k of columns) map.set(k, []);
    for (const t of tasks) map.get(String(t.status))?.push(t);
    return map;
  }, [columns, tasks]);

  return (
    <div className="scrollbar-modern flex-1 overflow-x-auto overflow-y-hidden border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/40">
      <div className="flex h-full gap-4 px-4 py-6 sm:px-8">
        {columns.map((status) => (
          <TaskKanbanColumn
            key={status}
            status={status}
            tasks={byStatus.get(status) ?? []}
            canEdit={canEdit}
            onOpen={onOpen}
            onDrop={(id) => onMove(id, status as ContactStatus)}
            onAdd={() => onAdd(status as ContactStatus)}
            assigneeAvatars={assigneeAvatars}
          />
        ))}
      </div>
    </div>
  );
}

function TaskKanbanColumn({
  status,
  tasks,
  canEdit,
  onOpen,
  onDrop,
  onAdd,
  assigneeAvatars = {},
}: {
  status: string;
  tasks: Task[];
  canEdit: boolean;
  onOpen: (task: Task) => void;
  onDrop: (id: string) => void;
  onAdd: () => void;
  assigneeAvatars?: Record<string, string>;
}) {
  const [over, setOver] = React.useState(false);
  // Per-column collapse — same affordance as the projects board.
  const [collapsed, setCollapsed] = React.useState(false);
  // Spec 8 §21 — a big column mounts its cards a step at a time.
  const { limit: cardLimit, showMore: showMoreCards } = useIncrementalRows(
    status,
    KANBAN_WINDOW_STEP,
  );
  const cfg = STATUS_CONFIG[status as ContactStatus] ?? UNKNOWN_STATUS_STYLE;

  return (
    <div
      onDragOver={(e) => {
        if (!canEdit) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (!canEdit) return;
        e.preventDefault();
        setOver(false);
        const id = e.dataTransfer.getData("text/task-card");
        if (id) onDrop(id);
      }}
      className={[
        "flex shrink-0 flex-col rounded-2xl bg-white p-3 ring-1 transition-[width,box-shadow]",
        collapsed ? "w-[64px] gap-4" : "w-[280px] gap-3",
        over
          ? "ring-2 ring-[var(--color-primary)]"
          : "ring-[var(--color-border-soft)]",
      ].join(" ")}
    >
      {collapsed ? (
        /* Collapsed — expand-arrows on top, count above a vertical label,
           exactly like PipelinesView's KanbanColumn. */
        <div className="flex flex-col items-center gap-1">
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            aria-label="הרחב עמודה"
            title="הרחב עמודה"
            className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-[var(--color-fg-subtle)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
          >
            <DiagonalOutGlyph />
          </button>
          <div className="flex w-7 flex-col items-stretch">
            <span
              className="grid h-7 place-items-center rounded-full text-[12px] font-bold"
              style={{ backgroundColor: cfg.bg, color: cfg.fg }}
            >
              {tasks.length}
            </span>
            <span
              className="inline-flex items-center justify-center rounded-full px-1 py-2.5 text-[12px] font-semibold"
              style={{
                backgroundColor: cfg.bg,
                color: cfg.fg,
                writingMode: "vertical-rl",
                textOrientation: "mixed",
              }}
            >
              {status}
            </span>
          </div>
        </div>
      ) : (
      <>
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="inline-flex items-center gap-2">
          <span
            className="inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold"
            style={{ backgroundColor: cfg.bg, color: cfg.fg }}
          >
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: cfg.dot }}
            />
            {status}
          </span>
          <span className="grid h-7 min-w-7 place-items-center rounded-full bg-[var(--color-bg-soft)] px-2 text-[12px] font-bold text-[var(--color-fg-muted)]">
            {tasks.length}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          aria-label="כווץ עמודה"
          title="כווץ עמודה"
          className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-[var(--color-fg-subtle)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
        >
          <DiagonalInGlyph />
        </button>
      </div>

      <div className="scrollbar-modern flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-1 pb-1">
        {tasks.slice(0, cardLimit).map((t) => (
          <TaskKanbanCard
            key={t.id}
            task={t}
            canEdit={canEdit}
            onOpen={() => onOpen(t)}
            avatarUrl={assigneeAvatars[t.assignee]}
          />
        ))}
        {tasks.length > cardLimit && (
          <MoreCardsButton
            hidden={tasks.length - cardLimit}
            onMore={showMoreCards}
          />
        )}
        {tasks.length === 0 && !canEdit && (
          <p className="rounded-xl border border-dashed border-[var(--color-border)] py-6 text-center text-[12px] text-[var(--color-fg-subtle)]">
            אין משימות
          </p>
        )}
        {/* Add-task affordance — mirrors PipelinesView's KanbanColumn:
            a dashed pill below the last card (or a taller empty-state
            block when the column is empty) that opens the shared
            TaskFormDialog preset to this column's status. */}
        {canEdit && (
          <button
            type="button"
            onClick={onAdd}
            className={[
              "group/empty flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--color-border)] text-[12px] text-[var(--color-fg-subtle)] transition-colors hover:border-[var(--color-primary)] hover:bg-[var(--color-primary-bg)] hover:text-[var(--color-primary-strong)]",
              tasks.length === 0 ? "flex-col py-6" : "py-2.5",
            ].join(" ")}
          >
            <span
              aria-hidden="true"
              className="grid h-6 w-6 place-items-center rounded-full bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] transition-colors group-hover/empty:bg-[var(--color-primary)] group-hover/empty:text-white"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
            </span>
            <span className="font-medium">הוסף משימה</span>
          </button>
        )}
      </div>
      </>
      )}
    </div>
  );
}

/* Collapse/expand glyphs — same marks the projects board uses. */
function DiagonalOutGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="15 3 21 3 21 9" />
      <line x1="14" y1="10" x2="21" y2="3" />
      <polyline points="9 21 3 21 3 15" />
      <line x1="3" y1="21" x2="10" y2="14" />
    </svg>
  );
}

function DiagonalInGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="4 14 10 14 10 20" />
      <line x1="3" y1="21" x2="10" y2="14" />
      <polyline points="20 10 14 10 14 4" />
      <line x1="14" y1="10" x2="21" y2="3" />
    </svg>
  );
}

function TaskKanbanCard({
  task,
  canEdit,
  onOpen,
  avatarUrl,
}: {
  task: Task;
  canEdit: boolean;
  onOpen: () => void;
  /** Assignee's avatar public URL from the team roster (by exact name
   *  match); undefined → initials circle fallback. */
  avatarUrl?: string;
}) {
  // Suppress the click that follows a drop so the drawer doesn't open
  // after dragging — same trick as PipelinesView's KanbanCard.
  const draggedRef = React.useRef(false);
  const overdue = isOverdue(task);
  const pc = PRIORITY_CONFIG[task.priority] ?? UNKNOWN_STATUS_STYLE;

  return (
    <article
      draggable={canEdit}
      onDragStart={(e) => {
        draggedRef.current = true;
        e.dataTransfer.setData("text/task-card", task.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onDragEnd={() => {
        window.setTimeout(() => {
          draggedRef.current = false;
        }, 0);
      }}
      onClick={() => {
        if (draggedRef.current) return;
        onOpen();
      }}
      className={[
        "rounded-2xl border border-[var(--color-border-soft)] bg-white p-3 text-right shadow-[0_1px_2px_rgba(15,17,21,0.04)] transition-shadow hover:shadow-[0_4px_12px_rgba(15,17,21,0.08)]",
        canEdit ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
      ].join(" ")}
    >
      <h4 className="line-clamp-2 text-[14px] font-bold text-[var(--color-fg)]">
        {task.title || "—"}
      </h4>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span
          className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
          style={{ backgroundColor: pc.bg, color: pc.fg }}
        >
          {task.priority}
        </span>
        {task.dueDate && (
          <span
            dir="ltr"
            className={[
              "text-[11px]",
              overdue
                ? "font-semibold text-[#FF2056]"
                : "font-medium text-[var(--color-fg-muted)]",
            ].join(" ")}
          >
            {fmtDateWithTime(task.dueDate)}
          </span>
        )}
      </div>
      {task.assignee && (
        <div className="mt-2 flex items-center gap-1.5">
          <AssigneeAvatar name={task.assignee} url={avatarUrl} />
          <p className="min-w-0 truncate text-[12px] text-[var(--color-fg-muted)]">
            {task.assignee}
          </p>
        </div>
      )}
    </article>
  );
}

/** 20px round avatar next to the assignee name on kanban cards. Roster
 *  avatar URLs are already full public URLs (uploadTeamMemberAvatar
 *  resolves the storage path via getPublicUrl before persisting — same
 *  contract UsersView's Avatar relies on), so the <img> consumes the
 *  value directly. No roster match → initials circle fallback. */
function AssigneeAvatar({ name, url }: { name: string; url?: string }) {
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={name}
        width={20}
        height={20}
        className="h-5 w-5 shrink-0 rounded-full object-cover"
      />
    );
  }
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] ?? "")
    .join("")
    .toUpperCase();
  return (
    <span
      aria-hidden="true"
      className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[var(--color-primary-bg)] text-[9px] font-bold text-[var(--color-primary-strong)]"
    >
      {initials || "?"}
    </span>
  );
}

/* ---------- Inline glyphs ---------- */

function KanbanGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="4" width="6" height="16" rx="1.5" />
      <rect x="11" y="4" width="6" height="10" rx="1.5" />
      <rect x="19" y="4" width="2" height="6" rx="0.5" />
    </svg>
  );
}

function ListGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}

function PlusGlyph({ small = false }: { small?: boolean }) {
  const s = small ? 14 : 16;
  return (
    <svg
      width={s}
      height={s}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function SortArrowsGlyph({ dir }: { dir: "asc" | "desc" | null }) {
  // Active: single arrow showing direction. Inactive/hover: double arrow.
  if (dir === "asc") {
    return (
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 19V5M5 12l7-7 7 7" />
      </svg>
    );
  }
  if (dir === "desc") {
    return (
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 5v14M19 12l-7 7-7-7" />
      </svg>
    );
  }
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 4v16M3 8l4-4 4 4M17 20V4M21 16l-4 4-4-4" />
    </svg>
  );
}

function CheckCircleGlyph() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 3 3 5-6" />
    </svg>
  );
}

function PhoneGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />
    </svg>
  );
}

function WhatsappGlyph({ circle = false }: { circle?: boolean }) {
  // WhatsApp brand mark (green chat bubble + white handset). `circle` wraps
  // it in the pale-green pill used in table cells; default is the bare mark.
  return (
    <span
      aria-hidden="true"
      className={
        circle
          ? "grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[rgba(37,211,102,0.12)]"
          : "grid shrink-0 place-items-center"
      }
    >
      <svg width="17" height="17" viewBox="0 0 32 32" aria-hidden="true">
        <path
          fill="#25D366"
          d="M16.04 4C9.42 4 4.04 9.38 4.04 16c0 2.11.55 4.1 1.52 5.83L4 28l6.33-1.52A11.93 11.93 0 0 0 16.04 28c6.62 0 12-5.38 12-12s-5.38-12-12-12z"
        />
        <path
          fill="#fff"
          d="M22.2 19.13c-.3-.15-1.77-.87-2.04-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51l-.57-.01c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.22 3.08.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.7.63.71.23 1.36.2 1.87.12.57-.08 1.77-.72 2.02-1.42.25-.7.25-1.3.17-1.42-.07-.12-.27-.2-.57-.35z"
        />
      </svg>
    </span>
  );
}

export function ConfirmDeleteDialog({
  title,
  message,
  onCancel,
  onConfirm,
}: {
  title: string;
  message: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onCancel}
      className="dialog-anim-backdrop fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card w-full max-w-sm rounded-2xl bg-white p-6 shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#FFE0E2] text-[#FF2056]">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
            </svg>
          </span>
          <div className="min-w-0">
            <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
              {title}
            </h2>
            <p className="mt-1 text-[13px] text-[var(--color-fg-muted)]">
              {message}
            </p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="h-10 rounded-xl border border-[var(--color-border)] bg-white px-5 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            ביטול
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="h-10 rounded-xl bg-[#FF2056] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90"
          >
            מחק
          </button>
        </div>
      </div>
    </div>
  );
}
