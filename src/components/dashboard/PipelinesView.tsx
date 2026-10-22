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
import { LayersIcon, SearchIcon } from "@/components/icons";
import { Toast, Toaster, useToast } from "@/components/ui/Toast";
import { useUndoableDelete } from "@/lib/use-delayed-delete";
import { binRemover, restoreFromBin } from "@/lib/recycle-bin/client";
import {
  MOVED_TO_BIN_UNDO_LABEL,
  deletedMessage,
  restoredMessage,
} from "@/lib/recycle-bin/types";
import type { Contact } from "@/lib/db/contact-types";
import type { TeamMember } from "@/lib/db/team-types";
import type { Task } from "@/lib/db/task-types";
import {
  type DynamicFieldDef,
  type DynamicFieldType,
  type Pipeline,
  type PipelineColKey,
  type PipelineGroupKey,
  type PipelineInput,
  type PipelineItem,
  type PipelineItemInput,
  type PipelineItemPriority,
  type PipelineSortKey,
  type PipelineStage,
  DEFAULT_PIPELINE_STAGES,
  DYNAMIC_FIELD_TYPE_LABEL,
  PIPELINE_COLUMNS,
  PIPELINE_PRIORITIES,
  groupPipelineItems,
  normalizePipelineGroupKey,
  pipelineGroupOptions,
  PIPELINE_SORT_KEYS,
  PRIORITY_CONFIG,
  dynamicColLabel,
  followUpBucket,
  pipelineColumnLabel,
  pipelineColumnValue,
  pipelineItemMatchesTextSearch,
  matchesSystemSegment,
  systemSegmentForLabel,
  SYSTEM_SEGMENT_LABELS,
  LEGACY_SYSTEM_SEGMENT_LABELS,
  SYSTEM_SEGMENT_ORDER,
  type SystemSegmentKey,
  stageColor,
  stageMatchesSystemSegment,
} from "@/lib/db/pipeline-types";
import { evaluateFilterTree } from "@/lib/evaluate-filter-chain";
import { resolveGroupKey } from "@/lib/grouping";
import { GroupPanel } from "@/components/dashboard/SortGroupPanels";
import { FilterChainPanel } from "@/components/dashboard/FilterChainPanel";
import { ActiveFiltersBar } from "@/components/dashboard/ActiveFiltersBar";
import {
  InlineEditCell,
  type EditKind,
  type EditOption,
} from "@/components/dashboard/InlineEditCell";
import { ExcelImportExportDialog } from "@/components/dashboard/ExcelImportExportDialog";
import {
  AdvancedFiltersButton,
  ToolbarCollapseButton,
  useToolbarCollapsed,
  HideColumnsGlyph,
  SortGlyph,
  useAdvancedFilters,
  type AdvancedFiltersState,
} from "@/components/dashboard/Toolbar";
import {
  addConditionToGroup,
  addGroupToGroup,
  countConditions,
  computeAutofitWidth,
  emptyTree,
  fmtDate,
  fmtDateWithTime,
  normalizeFilters as normalizeFiltersShared,
  removeNode,
  updateCondition as updateConditionInTree,
  updateGroupLogic as updateGroupLogicInTree,
  type FilterColumnDef,
  type FilterColumnType,
  type FilterCondition as FilterConditionT,
  type FilterTree,
} from "@/lib/dashboard-utils";
import { Th, Td, useDefaultColumnWidth } from "@/components/dashboard/DataTableCells";
import { OpenItemIndicator } from "@/components/dashboard/OpenItemIndicator";

const PIPELINE_COLUMN_TYPES: Record<string, FilterColumnType> = {
  title: "text",
  stage: "dropdown",
  status: "dropdown",
  contact: "text",
  assignee: "user",
  value: "number",
  priority: "dropdown",
  source: "text",
  deadline: "date",
  followUpAt: "date",
  reminderAt: "date",
  lastStageChangeAt: "date",
  description: "text",
  createdAt: "date",
};

const pipelineColumnType = (
  key: string,
  pipeline: Pipeline | null,
): FilterColumnType => {
  if (key.startsWith("dyn:")) {
    const dk = key.slice(4);
    const def = pipeline?.fieldDefs.find((f) => f.key === dk);
    if (!def) return "text";
    if (def.type === "date") return "date";
    if (def.type === "number" || def.type === "currency") return "number";
    if (def.type === "dropdown" || def.type === "multi") return "dropdown";
    return "text";
  }
  return PIPELINE_COLUMN_TYPES[key] ?? "text";
};
const DEFAULT_COLUMN_ORDER: PipelineColKey[] = PIPELINE_COLUMNS.map(
  (c) => c.key,
);
import {
  createPipelineAction,
  createPipelineItemAction,
  deletePipelineAction,
  deletePipelineItemsAction,
  duplicatePipelineAction,
  moveItemsToStageAction,
  ensureDefaultPipelineAction,
  updatePipelineAction,
  updatePipelineItemAction,
} from "@/app/dashboard/pipeline/actions";
import { PipelineItemDrawer } from "@/components/dashboard/PipelineItemDrawer";
import { buildMentionOptions } from "@/lib/task-mentions";
import {
  lazyContacts,
  lazyProjectItems,
  lazyTasks,
} from "@/lib/crm-lazy-lists";
import { useLazyList, useStaleOnMount } from "@/lib/lazy-list";
import {
  KANBAN_WINDOW_STEP,
  useIncrementalRows,
  windowGroups,
} from "@/lib/incremental-rows";
import {
  MoreCardsButton,
  MoreRowsRow,
} from "@/components/dashboard/WindowedListMore";
import { NewPipelineItemDialog } from "@/components/dashboard/NewPipelineItemDialog";
import { PipelineConfigDialog } from "@/components/dashboard/PipelineConfigDialog";
import { useCanEdit, usePermissions } from "@/lib/permissions/PermissionsProvider";

type FastTab = "all" | "today" | "tomorrow" | "week" | "late";
const FAST_TABS: { value: FastTab; label: string }[] = [
  { value: "all", label: "הכל" },
  { value: "today", label: "היום" },
  { value: "tomorrow", label: "מחר" },
  { value: "week", label: "השבוע" },
  { value: "late", label: "באיחור" },
];

type ViewMode = "kanban" | "list";

const VIEW_STORAGE_KEY = "labelcrm-pipeline-view";
const SEGMENTS_STORAGE_KEY = "labelcrm-pipeline-segments";
const SEGMENTS_COLLAPSED_STORAGE_KEY = "labelcrm-pipeline-segments-collapsed";
const HIDDEN_COLS_STORAGE_KEY = "labelcrm-pipeline-hidden-cols";
const COLUMN_ORDER_STORAGE_KEY = "labelcrm-pipeline-column-order";
const FILTERS_STORAGE_KEY = "labelcrm-pipeline-filters";
const SORT_STORAGE_KEY = "labelcrm-pipeline-sort";
const GROUP_STORAGE_KEY = "labelcrm-pipeline-group";
const HIDDEN_STAGES_STORAGE_KEY = "labelcrm-pipeline-hidden-stages";
const SEGMENT_STATES_STORAGE_KEY = "labelcrm-pipeline-segment-states";
const COLWIDTHS_STORAGE_KEY = "labelcrm-pipeline-col-widths";
const WRAP_STORAGE_KEY = "labelcrm-pipeline-wrap-text";

const MIN_COL_WIDTH = 80;
const MAX_COL_WIDTH = 720;

type SortDirection = "asc" | "desc";

/* ===========================================================================
 * Inline-edit helpers — per-column kind / current value / patch builder.
 * Title + system fields stay non-editable; stage and status are NOT inline-
 * editable via InlineEditCell because the cell already renders its own
 * portal-menu pill (`StageCell` / `InlineStatusPill`).
 * ========================================================================= */

const BOOLEAN_EDIT_OPTIONS: EditOption[] = [
  { value: "true", label: "כן" },
  { value: "false", label: "לא" },
];

function dynFieldForCol(
  col: string,
  pipeline: Pipeline | null,
): DynamicFieldDef | null {
  if (!col.startsWith("dyn:") || !pipeline) return null;
  const k = col.slice(4);
  return pipeline.fieldDefs.find((f) => f.key === k) ?? null;
}

function pipelineColEditKind(
  col: PipelineColKey,
  pipeline: Pipeline | null,
): EditKind | null {
  const dyn = dynFieldForCol(col, pipeline);
  if (dyn) {
    switch (dyn.type) {
      case "number":
      case "currency":
        return "number";
      case "date":
        return "date";
      case "dropdown":
        return "select";
      case "checkbox":
      case "boolean":
        return "select";
      case "multi":
        return "text";
      default:
        return "text";
    }
  }
  switch (col) {
    case "title":
    case "stage":
    case "lastStageChangeAt":
    case "createdAt":
      return null;
    case "value":
      return "number";
    case "priority":
      // Inline priority gets its own portal-menu pill (see InlinePriorityPill).
      return null;
    case "deadline":
    case "followUpAt":
    case "reminderAt":
      return "datetime";
    case "contact":
      // Contact gets its own portal-anchored picker (see InlineContactCell);
      // skip the plain-text InlineEditCell editor.
      return null;
    case "assignee":
    case "source":
    case "description":
      return "text";
  }
  return "text";
}

function pipelineColEditOptions(
  col: PipelineColKey,
  pipeline: Pipeline | null,
): EditOption[] | undefined {
  const dyn = dynFieldForCol(col, pipeline);
  if (dyn) {
    if (dyn.type === "dropdown")
      return (dyn.options ?? []).map((o) => ({ value: o, label: o }));
    if (dyn.type === "checkbox" || dyn.type === "boolean")
      return BOOLEAN_EDIT_OPTIONS;
    return undefined;
  }
  if (col === "priority")
    return PIPELINE_PRIORITIES.map((p) => ({ value: p, label: p }));
  return undefined;
}

function pipelineColEditValue(item: PipelineItem, col: PipelineColKey): string {
  if (col.startsWith("dyn:")) {
    const k = col.slice(4);
    const v = item.customFields?.[k];
    if (v == null) return "";
    if (Array.isArray(v)) return v.join(", ");
    if (typeof v === "boolean") return v ? "true" : "false";
    return String(v);
  }
  switch (col) {
    case "value":
      return item.valueAmount != null ? String(item.valueAmount) : "";
    case "assignee":
      return item.assignee;
    case "source":
      return item.source;
    case "priority":
      return item.priority;
    case "deadline":
      return item.deadline ?? "";
    case "followUpAt":
      return item.followUpAt ?? "";
    case "reminderAt":
      return item.reminderAt ?? "";
    case "contact":
      return item.contactName;
    case "description":
      return item.description;
  }
  return "";
}

function buildPipelineItemPatch(
  item: PipelineItem,
  col: PipelineColKey,
  raw: string,
  pipeline: Pipeline | null,
  /** Contacts the typed name can be resolved against — see the "contact"
   *  case below for why a name alone is not enough. */
  linkableContacts: Contact[] = [],
): Partial<PipelineItemInput> | null {
  const dyn = dynFieldForCol(col, pipeline);
  if (dyn) {
    let v: PipelineItem["customFields"][string];
    switch (dyn.type) {
      case "number":
      case "currency": {
        const trimmed = raw.trim();
        if (!trimmed) v = null;
        else {
          const n = Number(trimmed);
          if (Number.isNaN(n)) return null;
          v = n;
        }
        break;
      }
      case "checkbox":
      case "boolean":
        v = raw === "true";
        break;
      case "multi":
        v = raw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if ((v as string[]).length === 0) v = null;
        break;
      default:
        v = raw.trim() || null;
    }
    return { customFields: { ...(item.customFields ?? {}), [dyn.key]: v } };
  }
  switch (col) {
    case "value": {
      const trimmed = raw.trim();
      if (!trimmed) return { valueAmount: null };
      const n = Number(trimmed);
      if (Number.isNaN(n)) return null;
      return { valueAmount: n };
    }
    case "assignee":
      // Free-text inline-edit cannot pick a real contact — when the user
      // types into this column, also drop any previously linked assigneeId
      // so the row doesn't keep a stale FK that disagrees with the visible
      // name. To re-link, open the drawer / new-opportunity dialog and use
      // the contact picker there.
      return { assigneeId: null, assignee: raw.trim() };
    case "source":
      return { source: raw.trim() };
    case "priority":
      return { priority: raw as PipelineItemPriority };
    case "deadline":
      return { deadline: raw || null };
    case "followUpAt":
      return { followUpAt: raw || null };
    case "reminderAt":
      return { reminderAt: raw || null };
    case "contact": {
      // Typing a name here used to set `contactName` and nothing else, leaving
      // `contactId` untouched. The project card renders the NAME, so the row
      // looked linked while the real relationship was still null — which is
      // why such projects never appeared in the contact's "פרויקטים מקושרים".
      //
      // Resolve the name to a real contact when it identifies exactly one, so
      // the link is genuine. Otherwise clear the id, so the visible name and
      // the FK can never disagree (same rule as `assignee` above).
      const name = raw.trim();
      if (!name) return { contactId: null, contactName: "" };
      const matches = linkableContacts.filter(
        (c) => c.fullName.trim() === name,
      );
      const match = matches.length === 1 ? matches[0] : null;
      return {
        contactId: match?.id ?? null,
        contactName: name,
        // Keep the denormalised copies in step with the resolved contact.
        ...(match
          ? { contactPhone: match.phone, contactEmail: match.email }
          : {}),
      };
    }
    case "description":
      return { description: raw };
  }
  return null;
}

/** Per-segment view state: what "Save" persists and "switch" restores. */
type SegmentState = {
  filters: FilterTree<PipelineColKey>;
  // sortKey is widened to string so header-cycle selections (any
  // PipelineColKey) round-trip through segment save / restore.
  sortKey: string;
  sortDir: SortDirection;
  groupKey: PipelineGroupKey;
  hiddenCols: string[];
  columnOrder: PipelineColKey[];
};
/**
 * System Default Filters (spec "System Default Filters") — these
 * tabs auto-filter by stage outcome type. They're SYSTEM-OWNED and
 * appear at the start of the segment row before any user-added
 * segments. They can't be renamed or deleted. See `matchesSystemSegment`
 * in pipeline-types for the actual predicates.
 */
const DEFAULT_PIPELINE_SEGMENTS = SYSTEM_SEGMENT_ORDER.map(
  (k) => SYSTEM_SEGMENT_LABELS[k],
) as readonly string[];

/** Persisted segment names may predate terminology renames (e.g.
 *  "הזדמנויות פעילות" → "פרויקטים פעילים"). Map any legacy system-segment
 *  label restored from localStorage to its current display label. */
function normalizeSegmentLabel(name: string): string {
  const key = LEGACY_SYSTEM_SEGMENT_LABELS[name];
  return key ? SYSTEM_SEGMENT_LABELS[key] : name;
}

function fmtMoney(n: number | null): string {
  if (n == null) return "—";
  return `₪${n.toLocaleString("he-IL")}`;
}

/** Stable per-name avatar color (same hash Documents uses). */
const AVATAR_PALETTE = [
  "bg-[#9DD9B8] text-[#053B22]",
  "bg-[#F8A4A4] text-[#5E1D1D]",
  "bg-[#1F2937] text-white",
  "bg-[#F2C879] text-[#4B330B]",
  "bg-[#A89BFB] text-white",
  "bg-[#7AB7E3] text-[#0B2D45]",
];
function avatarTheme(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++)
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}
function avatarInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return parts[0][0] + parts[1][0];
  return name.trim().slice(0, 2) || "?";
}

const NO_CONTACTS: Contact[] = [];
const NO_TASKS: Task[] = [];

export function PipelinesView({
  initialPipelines = [],
  initialItems = [],
  linkableContacts: linkableContactsProp,
  teamMembers = [],
  tasks: tasksProp,
  currentUser = "אני",
}: {
  initialPipelines?: Pipeline[];
  initialItems?: PipelineItem[];
  /** Spec 8 §21 — when not given (the page no longer loads them), the
   *  team's contacts load in the browser the first time a picker, dialog or
   *  drawer needs them. */
  linkableContacts?: Contact[];
  /** Roster for the "מטפל" (responsible) picker. Kept distinct from
   *  `linkableContacts`: a customer is never who works the project. */
  teamMembers?: TeamMember[];
  /** Real Task rows surfaced as @-mention candidates. Spec 8 §21 — loaded
   *  lazily, when the drawer first opens, when not given. */
  tasks?: Task[];
  currentUser?: string;
}) {
  const canEdit = useCanEdit("pipeline");
  const { isOwner, system } = usePermissions();
  const canExport = isOwner || system.exportImport;
  // Pipeline structure changes (stages, fields) also need the
  // architecture-changes system permission.
  const canConfigure = canEdit && (isOwner || system.architectureChanges);
  const [pipelines, setPipelines] =
    React.useState<Pipeline[]>(initialPipelines);
  const [items, setItems] = React.useState<PipelineItem[]>(initialItems);
  const [activePipelineId, setActivePipelineId] = React.useState<string>(
    initialPipelines[0]?.id ?? "",
  );
  const [activeTab, setActiveTab] = React.useState<FastTab>("all");
  const [view, setView] = React.useState<ViewMode>("kanban");
  const [query, setQuery] = React.useState("");
  // Spec 8 §6 — "סינונים מתקדמים": collapsed on every visit, not persisted.
  const advancedFilters = useAdvancedFilters();
  // Tools hidden until opened (client request, 2026-10-01).
  const toolbar = useToolbarCollapsed();
  const [openItem, setOpenItem] = React.useState<PipelineItem | null>(null);
  // Auto-open the item drawer when arriving via an `@mention` link from
  // another view (URL carries `?openItem=<id>`). Strip the param after
  // applying so a refresh doesn't keep re-opening.
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const targetId = params.get("openItem");
    if (!targetId) return;
    const match = items.find((i) => i.id === targetId);
    if (match) {
       
      setOpenItem(match);
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("openItem");
    window.history.replaceState({}, "", url.toString());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [newItemOpen, setNewItemOpen] = React.useState(false);
  /** Guards the on-demand default-board creation in `openNewItem`. */
  const [ensuringPipeline, setEnsuringPipeline] = React.useState(false);
  const [newItemStage, setNewItemStage] = React.useState<string | undefined>();
  // Pre-selected contact for the new-opportunity dialog. Set by the
  // `?new=1&contactId=<id>` URL param coming from a Contact drawer's
  // "Add Opportunity" quick action.
  const [newItemContactId, setNewItemContactId] = React.useState<string | undefined>();
  // Held in a ref because this mount-once effect is declared above
  // `openNewItem` and must not re-run when that closure changes.
  const openNewItemRef = React.useRef<
    ((stageKey?: string) => Promise<void>) | null
  >(null);

  // Auto-open the new-opportunity dialog when arriving from a Contact
  // drawer's quick action. Reads ?new=1 (+ optional contactId) once and
  // strips the params so refreshes don't keep re-opening the dialog.
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("new") !== "1") return;
    const cid = params.get("contactId") ?? undefined;
     
    if (cid) setNewItemContactId(cid);
    // Same opener as the header button, so arriving here from a contact's
    // quick action also works on a workspace with no board yet.
    void openNewItemRef.current?.(undefined);
    const url = new URL(window.location.href);
    url.searchParams.delete("new");
    url.searchParams.delete("contactId");
    window.history.replaceState({}, "", url.toString());
  }, []);
  const [pipelinePickerOpen, setPipelinePickerOpen] = React.useState(false);
  const [pipelineConfigPipeline, setPipelineConfigPipeline] =
    React.useState<Pipeline | null>(null);
  // Unified toast — see src/components/ui/Toast.tsx. The single hook
  // covers plain info, success+undo, and error variants in one place.
  const { toast, showToast: showToastRaw, dismissToast } = useToast();

  // List-view column visibility + drag-order — toggled from "הסתר עמודות".
  const [hiddenCols, setHiddenCols] = React.useState<Set<string>>(new Set());
  const [columnOrder, setColumnOrder] =
    React.useState<PipelineColKey[]>(DEFAULT_COLUMN_ORDER);
  // Multi-condition filter chain — opened via "סינון נתונים".
  const [filters, setFilters] = React.useState<FilterTree<PipelineColKey>>(() =>
    emptyTree<PipelineColKey>(),
  );
  // `sortKey` accepts any PipelineColKey *or* one of the typed PipelineSortKey
  // values *or* "none". The toolbar "sort by" menu only emits the typed keys
  // (PIPELINE_SORT_KEYS); the table header cycle below can pick any column.
  // The comparator handles both paths — typed comparators for the known six,
  // generic text comparison via pipelineColumnValue for everything else.
  const [sortKey, setSortKey] = React.useState<string>("none");
  const [sortDir, setSortDir] = React.useState<SortDirection>("desc");
  const [groupKey, setGroupKey] = React.useState<PipelineGroupKey>("none");
  // Per-pipeline set of stage keys the user has hidden in kanban view.
  // Persisted to localStorage so the column visibility sticks across
  // reloads. Empty set = all stages visible (default).
  const [hiddenStages, setHiddenStages] = React.useState<Set<string>>(
    new Set(),
  );
  // Which toolbar popover is open (mutually-exclusive).
  const [openTool, setOpenTool] = React.useState<
    "filter" | "columns" | "sort" | "group" | "stages" | null
  >(null);

  // Bottom segment tabs (mirror of Tasks/Contacts/Documents). Each segment is
  // currently a named visual partition; later we can persist per-segment
  // filters/sort here just like the other modules.
  const [segments, setSegments] = React.useState<string[]>([
    ...DEFAULT_PIPELINE_SEGMENTS,
  ]);
  const [activeSegment, setActiveSegment] = React.useState(0);
  // Which system segment the active tab is, or null for a custom (saved
  // filter) segment. Used both to filter rows and to scope the kanban board's
  // columns, so the two can't disagree about what the tab means.
  const activeSystemSegment = React.useMemo<SystemSegmentKey | null>(() => {
    const name = segments[activeSegment];
    return name ? systemSegmentForLabel(name) : null;
  }, [segments, activeSegment]);
  const [editingSegment, setEditingSegment] = React.useState<number | null>(
    null,
  );
  const [draftName, setDraftName] = React.useState("");
  const [segMenu, setSegMenu] = React.useState<{
    x: number;
    y: number;
    index: number;
  } | null>(null);
  const [namePrompt, setNamePrompt] = React.useState(false);
  const [nameValue, setNameValue] = React.useState("");
  const [segmentsCollapsed, setSegmentsCollapsed] = React.useState(false);
  // Map of segment name → its saved view state (filters/sort/group/cols).
  const [segmentStates, setSegmentStates] = React.useState<
    Record<string, SegmentState>
  >({});
  const [saveAsPrompt, setSaveAsPrompt] = React.useState(false);
  const [saveAsValue, setSaveAsValue] = React.useState("");
  // Quick-add / edit dialog for dynamic fields, surfaced from the
  // hide-columns popover. The richer config (drag-reorder, options) still
  // lives in PipelineConfigDialog.
  const [addFieldOpen, setAddFieldOpen] = React.useState(false);
  const [editingField, setEditingField] = React.useState<DynamicFieldDef | null>(
    null,
  );
  // Drag-to-resize column widths (list view). Per-key override; defaults
  // back to `colWidth(key)`.
  const [colWidths, setColWidths] = React.useState<Record<string, number>>({});
  // Ref to the rendered list-view <table> — kept for future use; the
  // double-click-to-autofit affordance was removed because manually
  // shrinking a column and then double-clicking surprised users by
  // snapping the column back to its widest-content width.
  const listTableRef = React.useRef<HTMLTableElement | null>(null);
  // Which cell is currently in edit mode. Mirrors Contacts/Tasks: title +
  // system fields stay non-editable; everything else commits via InlineEditCell.
  const [editingCell, setEditingCell] = React.useState<{
    id: string;
    col: string;
  } | null>(null);
  // Wrap-text toggle (list view) and Excel import/export dialog visibility —
  // both mirror the affordances already on Tasks/Contacts.
  const [wrapText, setWrapText] = React.useState(false);
  const [excelOpen, setExcelOpen] = React.useState(false);

  // Back-compat shims for the legacy showToast / showUndoToast API.
  // showToast → info pill; showUndoToast → success+undo green pill.
  const showToast = React.useCallback(
    // Same green pill — no undo for plain confirmations.
    (m: string) => showToastRaw({ message: m }),
    [showToastRaw],
  );

  const showUndoToast = React.useCallback(
    (message: string, onUndo: () => void) => {
      showToastRaw({ message, variant: "success", onUndo });
    },
    [showToastRaw],
  );

  // Recycle Bin — the project leaves the board at once, the server moves it
  // to the bin immediately, and "ביטול" restores it (same id, timeline and
  // attachments).
  const undoRef = React.useRef<(() => void) | null>(null);
  const setErrorToast = React.useCallback(
    (msg: string) => showToastRaw({ message: msg, variant: "error" }),
    [showToastRaw],
  );
  const removeItemsToBin = React.useMemo(
    () => binRemover(deletePipelineItemsAction),
    [],
  );
  const onItemsDeleted = React.useCallback(
    (count: number, undoable: boolean) => {
      showToastRaw(
        undoable
          ? {
              message: deletedMessage("pipeline_item", count),
              variant: "success",
              undoLabel: MOVED_TO_BIN_UNDO_LABEL,
              onUndo: () => {
                undoRef.current?.();
                undoRef.current = null;
              },
            }
          : { message: deletedMessage("pipeline_item", count) },
      );
    },
    [showToastRaw],
  );
  const onItemsRestored = React.useCallback(
    (count: number) =>
      showToastRaw({ message: restoredMessage("pipeline_item", count) }),
    [showToastRaw],
  );
  const commitItemDelete = useUndoableDelete<PipelineItem, string[]>({
    setItems,
    remove: removeItemsToBin,
    restore: restoreFromBin,
    undoRef,
    onDeleted: onItemsDeleted,
    onError: setErrorToast,
    onRestored: onItemsRestored,
  });

  // Hydrate user prefs after mount.
  React.useEffect(() => {
    try {
      const v = localStorage.getItem(VIEW_STORAGE_KEY);
       
      if (v === "list" || v === "kanban") setView(v);
      setSegmentsCollapsed(
        localStorage.getItem(SEGMENTS_COLLAPSED_STORAGE_KEY) === "1",
      );
      const hiddenRaw = localStorage.getItem(HIDDEN_COLS_STORAGE_KEY);
      if (hiddenRaw) {
        const parsed = JSON.parse(hiddenRaw);
        if (Array.isArray(parsed)) setHiddenCols(new Set(parsed));
      }
      const orderRaw = localStorage.getItem(COLUMN_ORDER_STORAGE_KEY);
      if (orderRaw) {
        const parsed = JSON.parse(orderRaw);
        if (Array.isArray(parsed)) {
          // Drop any unknown keys, append any new keys missing from storage.
          const knownKeys = new Set(PIPELINE_COLUMNS.map((c) => c.key));
          const kept: PipelineColKey[] = parsed.filter((k: unknown) =>
            typeof k === "string" && knownKeys.has(k as PipelineColKey),
          ) as PipelineColKey[];
          const missing = DEFAULT_COLUMN_ORDER.filter((k) => !kept.includes(k));
          setColumnOrder([...kept, ...missing]);
        }
      }
      const filtersRaw = localStorage.getItem(FILTERS_STORAGE_KEY);
      if (filtersRaw) {
        try {
          const parsed = JSON.parse(filtersRaw);
          setFilters(
            normalizeFiltersShared<PipelineColKey>(
              parsed,
              "title",
              PIPELINE_COLUMN_TYPES,
            ),
          );
        } catch {
          /* corrupt persisted filters — ignore */
        }
      }
      const sortRaw = localStorage.getItem(SORT_STORAGE_KEY);
      if (sortRaw) {
        try {
          const parsed = JSON.parse(sortRaw) as {
            key?: string;
            dir?: string;
          };
          if (parsed.key) setSortKey(parsed.key);
          if (parsed.dir === "asc" || parsed.dir === "desc")
            setSortDir(parsed.dir);
        } catch {
          /* ignore */
        }
      }
      const groupRaw = localStorage.getItem(GROUP_STORAGE_KEY);
      if (groupRaw) setGroupKey(normalizePipelineGroupKey(groupRaw));
      const hiddenStagesRaw = localStorage.getItem(HIDDEN_STAGES_STORAGE_KEY);
      if (hiddenStagesRaw) {
        try {
          const parsed = JSON.parse(hiddenStagesRaw) as string[];
          if (Array.isArray(parsed)) setHiddenStages(new Set(parsed));
        } catch {
          /* ignore */
        }
      }
      const segRaw = localStorage.getItem(SEGMENTS_STORAGE_KEY);
      if (segRaw) {
        const parsed = JSON.parse(segRaw) as {
          segments?: string[];
          active?: number;
        };
        if (parsed.segments?.length)
          setSegments(parsed.segments.map(normalizeSegmentLabel));
        if (typeof parsed.active === "number")
          setActiveSegment(parsed.active);
      }
      const segStatesRaw = localStorage.getItem(SEGMENT_STATES_STORAGE_KEY);
      if (segStatesRaw) {
        const parsed = JSON.parse(segStatesRaw);
        if (parsed && typeof parsed === "object")
          setSegmentStates(
            Object.fromEntries(
              Object.entries(parsed as Record<string, SegmentState>).map(
                ([name, state]) => [normalizeSegmentLabel(name), state],
              ),
            ),
          );
      }
      const widthsRaw = localStorage.getItem(COLWIDTHS_STORAGE_KEY);
      if (widthsRaw) {
        const parsed = JSON.parse(widthsRaw);
        if (parsed && typeof parsed === "object")
          setColWidths(parsed as Record<string, number>);
      }
      setWrapText(localStorage.getItem(WRAP_STORAGE_KEY) === "1");
    } catch {
      /* ignore */
    }
  }, []);

  const persistSegments = (
    nextSegments: string[],
    nextActive: number,
  ) => {
    try {
      localStorage.setItem(
        SEGMENTS_STORAGE_KEY,
        JSON.stringify({ segments: nextSegments, active: nextActive }),
      );
    } catch {
      /* ignore */
    }
  };

  const labelOf = (key: string) =>
    PIPELINE_COLUMNS.find((c) => c.key === key)?.label ?? key;

  const persistHiddenCols = (next: Set<string>) => {
    try {
      localStorage.setItem(
        HIDDEN_COLS_STORAGE_KEY,
        JSON.stringify(Array.from(next)),
      );
    } catch {
      /* ignore */
    }
  };

  const persistColumnOrder = (next: PipelineColKey[]) => {
    try {
      localStorage.setItem(COLUMN_ORDER_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const persistFilters = (next: FilterTree<PipelineColKey>) => {
    try {
      localStorage.setItem(FILTERS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const persistSort = (nextKey: string, nextDir: SortDirection) => {
    try {
      localStorage.setItem(
        SORT_STORAGE_KEY,
        JSON.stringify({ key: nextKey, dir: nextDir }),
      );
    } catch {
      /* ignore */
    }
  };

  const persistColWidths = (next: Record<string, number>) => {
    try {
      localStorage.setItem(COLWIDTHS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  // Spec 8 §12 — an unresized column is at least as wide as its header
  // (custom board fields included — they used to get a flat 160px).
  const defaultWidth = useDefaultColumnWidth();
  const widthOf = (key: PipelineColKey): number =>
    colWidths[key] ??
    defaultWidth(
      pipelineColumnLabel(key, activePipeline),
      colWidth(key),
      MAX_COL_WIDTH,
    );

  // Drag-to-resize a column from its header's inline-end edge. Mirrors the
  // Contacts/Tasks implementation: RTL-aware delta, clamp, optimistic local
  // update, persist on pointer-up.
  const startColResize = (key: PipelineColKey, e: React.PointerEvent) => {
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
      // Persist whatever the latest state is (functional setter for a
      // read-then-write to avoid stale-closure issues).
      setColWidths((prev) => {
        persistColWidths(prev);
        return prev;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  /** Double-click the resizer → snap the column to its widest content.
   *  Uses an offscreen clone of each cell (see `measureNaturalCellWidth`)
   *  so it can SHRINK columns when the content is narrower than the
   *  current width — the old `scrollWidth` approach could only grow. */
  const autoFitColumn = (key: PipelineColKey) => {
    const table = listTableRef.current;
    if (!table) return;
    const measured = computeAutofitWidth(table, key);
    if (measured == null) return;
    const next = Math.min(MAX_COL_WIDTH, Math.max(MIN_COL_WIDTH, measured));
    setColWidths((prev) => {
      const out = { ...prev, [key]: next };
      persistColWidths(out);
      return out;
    });
  };

  const persistGroup = (next: PipelineGroupKey) => {
    try {
      localStorage.setItem(GROUP_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  };

  const setSort = (key: string, dir?: SortDirection) => {
    const nextDir = dir ?? sortDir;
    setSortKey(key);
    if (dir) setSortDir(dir);
    persistSort(key, nextDir);
  };

  // Header click cycle: unsorted → asc on the new column → desc → unsorted.
  // Matches the contacts/tasks/documents behaviour so the four modules feel
  // identical when a user clicks a column header.
  const cycleSortByCol = (key: string) => {
    if (sortKey !== key) {
      setSort(key, "asc");
    } else if (sortDir === "asc") {
      setSort(key, "desc");
    } else {
      setSort("none", "asc");
    }
  };

  const setGroup = (key: PipelineGroupKey) => {
    setGroupKey(key);
    persistGroup(key);
  };

  /* ---------------- Kanban stage visibility ---------------- */
  const persistHiddenStages = (next: Set<string>) => {
    try {
      localStorage.setItem(
        HIDDEN_STAGES_STORAGE_KEY,
        JSON.stringify(Array.from(next)),
      );
    } catch {
      /* ignore quota / private mode */
    }
  };

  const toggleStageHidden = (stageKey: string) => {
    setHiddenStages((prev) => {
      const next = new Set(prev);
      if (next.has(stageKey)) next.delete(stageKey);
      else next.add(stageKey);
      persistHiddenStages(next);
      return next;
    });
  };

  const showAllStages = () => {
    const empty = new Set<string>();
    setHiddenStages(empty);
    persistHiddenStages(empty);
  };

  const handleAddCondition = (groupId: string, column: PipelineColKey) =>
    setFilters((prev) => {
      const next = addConditionToGroup(
        prev,
        groupId,
        column,
        pipelineColumnType(column, activePipeline),
      );
      persistFilters(next);
      return next;
    });
  const handleAddGroup = (groupId: string) =>
    setFilters((prev) => {
      const next = addGroupToGroup(prev, groupId);
      persistFilters(next);
      return next;
    });
  const handleUpdateCondition = (
    conditionId: string,
    patch: Partial<FilterConditionT<PipelineColKey>>,
  ) =>
    setFilters((prev) => {
      const next = updateConditionInTree(prev, conditionId, patch);
      persistFilters(next);
      return next;
    });
  const handleUpdateGroupLogic = (groupId: string, logic: "AND" | "OR") =>
    setFilters((prev) => {
      const next = updateGroupLogicInTree(prev, groupId, logic);
      persistFilters(next);
      return next;
    });
  const handleRemoveNode = (nodeId: string) =>
    setFilters((prev) => {
      const next = removeNode(prev, nodeId);
      persistFilters(next);
      return next;
    });
  const clearFilters = () => {
    const next = emptyTree<PipelineColKey>();
    setFilters(next);
    persistFilters(next);
  };

  const toggleColumn = (key: string) =>
    setHiddenCols((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      persistHiddenCols(next);
      return next;
    });

  const showAllColumns = () => {
    const empty = new Set<string>();
    setHiddenCols(empty);
    persistHiddenCols(empty);
  };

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

  const startRenameSegment = (i: number) => {
    // System Default Filters are locked — they're tied to stage
    // outcome types by name; renaming would break the predicate.
    if (systemSegmentForLabel(segments[i])) return;
    setEditingSegment(i);
    setDraftName(segments[i]);
  };

  const commitRenameSegment = () => {
    if (editingSegment === null) return;
    const name = draftName.trim();
    if (!name) {
      setEditingSegment(null);
      return;
    }
    const next = segments.map((s, i) => (i === editingSegment ? name : s));
    setSegments(next);
    persistSegments(next, activeSegment);
    setEditingSegment(null);
  };

  const persistSegmentStates = (next: Record<string, SegmentState>) => {
    try {
      localStorage.setItem(SEGMENT_STATES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const applySegmentState = (state: SegmentState) => {
    const normalised = normalizeFiltersShared<PipelineColKey>(
      state.filters,
      "title",
      PIPELINE_COLUMN_TYPES,
    );
    setFilters(normalised);
    persistFilters(normalised);
    setSortKey(state.sortKey);
    setSortDir(state.sortDir);
    persistSort(state.sortKey, state.sortDir);
    // Saved views predate Spec 8 §23's per-board options — normalise their
    // key (old keys are column keys; the legacy "status" means the stage).
    const group = normalizePipelineGroupKey(state.groupKey);
    setGroupKey(group);
    persistGroup(group);
    const hidden = new Set(state.hiddenCols);
    setHiddenCols(hidden);
    persistHiddenCols(hidden);
    setColumnOrder(state.columnOrder);
    persistColumnOrder(state.columnOrder);
  };

  const switchSegment = (i: number) => {
    if (i === activeSegment) return;
    setActiveSegment(i);
    persistSegments(segments, i);
    const targetName = segments[i];
    const saved = targetName ? segmentStates[targetName] : null;
    if (saved) applySegmentState(saved);
  };

  const currentSegmentState = (): SegmentState => ({
    filters,
    sortKey,
    sortDir,
    groupKey,
    hiddenCols: Array.from(hiddenCols),
    columnOrder,
  });

  const saveCurrentSegment = () => {
    const name = segments[activeSegment];
    if (!name) return;
    const next = { ...segmentStates, [name]: currentSegmentState() };
    setSegmentStates(next);
    persistSegmentStates(next);
    showToast(`הפילוח "${name}" נשמר`);
  };

  /* ---------------- dynamic field quick-add / edit / delete --------------- */

  const upsertDynamicField = async (
    label: string,
    type: DynamicFieldType,
    options: string[] | undefined,
    editingKey: string | null,
  ) => {
    if (!canConfigure) return;
    if (!activePipeline) return;
    const trimmed = label.trim();
    if (!trimmed) return;
    const existing = activePipeline.fieldDefs ?? [];

    let nextDefs: DynamicFieldDef[];
    if (editingKey) {
      nextDefs = existing.map((f) =>
        f.key === editingKey
          ? { ...f, label: trimmed, type, options }
          : f,
      );
    } else {
      const usedKeys = new Set(existing.map((f) => f.key));
      let i = existing.length + 1;
      let key = `field_${i}`;
      while (usedKeys.has(key)) key = `field_${++i}`;
      nextDefs = [...existing, { key, label: trimmed, type, options }];
    }
    const res = await updatePipelineAction(activePipeline.id, {
      fieldDefs: nextDefs,
    });
    if (res.error || !res.data) {
      showToast(res.error ?? "שמירה נכשלה");
      return;
    }
    setPipelines((prev) =>
      prev.map((p) => (p.id === activePipeline.id ? res.data! : p)),
    );
    setAddFieldOpen(false);
    setEditingField(null);
  };

  const reorderDynamicFields = async (nextKeys: string[]) => {
    if (!activePipeline) return;
    const map = new Map(
      (activePipeline.fieldDefs ?? []).map((f) => [f.key, f]),
    );
    const nextDefs: DynamicFieldDef[] = [];
    for (const k of nextKeys) {
      const f = map.get(k);
      if (f) nextDefs.push(f);
    }
    // Append any defs missing from the reorder payload (defensive).
    for (const f of activePipeline.fieldDefs ?? []) {
      if (!nextKeys.includes(f.key)) nextDefs.push(f);
    }
    // Optimistic local update; server can confirm later.
    setPipelines((prev) =>
      prev.map((p) =>
        p.id === activePipeline.id ? { ...p, fieldDefs: nextDefs } : p,
      ),
    );
    const res = await updatePipelineAction(activePipeline.id, {
      fieldDefs: nextDefs,
    });
    if (res.error || !res.data) {
      showToast(res.error ?? "שמירה נכשלה");
      return;
    }
    setPipelines((prev) =>
      prev.map((p) => (p.id === activePipeline.id ? res.data! : p)),
    );
  };

  const deleteDynamicField = async (key: string) => {
    if (!canConfigure) return;
    if (!activePipeline) return;
    const nextDefs = (activePipeline.fieldDefs ?? []).filter(
      (f) => f.key !== key,
    );
    const res = await updatePipelineAction(activePipeline.id, {
      fieldDefs: nextDefs,
    });
    if (res.error || !res.data) {
      showToast(res.error ?? "שמירה נכשלה");
      return;
    }
    setPipelines((prev) =>
      prev.map((p) => (p.id === activePipeline.id ? res.data! : p)),
    );
    // If the deleted column was hidden, drop that flag too — keeps the set
    // tidy.
    if (hiddenCols.has(`dyn:${key}`)) {
      const next = new Set(hiddenCols);
      next.delete(`dyn:${key}`);
      setHiddenCols(next);
      persistHiddenCols(next);
    }
  };

  const saveSegmentAs = (newName: string) => {
    const name = newName.trim();
    if (!name) return;
    if (segments.includes(name)) {
      showToast("שם הפילוח כבר קיים");
      return;
    }
    const nextSegments = [...segments, name];
    const nextActive = nextSegments.length - 1;
    const nextStates = { ...segmentStates, [name]: currentSegmentState() };
    setSegments(nextSegments);
    setActiveSegment(nextActive);
    setSegmentStates(nextStates);
    persistSegments(nextSegments, nextActive);
    persistSegmentStates(nextStates);
    showToast(`נשמר פילוח חדש: "${name}"`);
  };

  const addSegment = () => {
    setNameValue("");
    setNamePrompt(true);
  };

  const confirmAddSegment = () => {
    const name = nameValue.trim();
    if (!name) return;
    if (segments.includes(name)) {
      showToast("שם הפילוח כבר קיים");
      return;
    }
    const next = [...segments, name];
    const nextActive = next.length - 1;
    setSegments(next);
    setActiveSegment(nextActive);
    persistSegments(next, nextActive);
    setNamePrompt(false);
  };

  const deleteSegment = (i: number) => {
    if (segments.length <= 1) return;
    // System Default Filters are locked — deleting one would break
    // the spec's "built-in filters" guarantee. Users can add their
    // own custom segments with the + button instead.
    if (systemSegmentForLabel(segments[i])) return;
    const removedName = segments[i];
    const next = segments.filter((_, idx) => idx !== i);
    let nextActive = activeSegment;
    if (i < activeSegment) nextActive -= 1;
    else if (i === activeSegment)
      nextActive = Math.min(activeSegment, next.length - 1);
    setSegments(next);
    setActiveSegment(nextActive);
    persistSegments(next, nextActive);
    if (removedName && segmentStates[removedName]) {
      const nextStates = { ...segmentStates };
      delete nextStates[removedName];
      setSegmentStates(nextStates);
      persistSegmentStates(nextStates);
    }
  };

  // Close segment context menu on scroll / resize / Esc.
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

  const switchView = (next: ViewMode) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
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

  const activePipeline =
    pipelines.find((p) => p.id === activePipelineId) ?? pipelines[0] ?? null;

  // Keep drawer fresh against latest item state without an effect.
  const openItemLive = openItem
    ? items.find((i) => i.id === openItem.id) ?? openItem
    : null;

  // Spec 8 §21 — contacts and tasks only feed pickers, dialogs and the
  // drawer's @-mentions, so they load in the browser when one of those first
  // opens (lib/crm-lazy-lists) instead of with the page. The board itself
  // shows each project's stored contact name. Refetched once per visit.
  useStaleOnMount(lazyContacts, lazyTasks);
  const lazyContactList = useLazyList(
    lazyContacts,
    linkableContactsProp === undefined && (!!openItemLive || newItemOpen),
  );
  const linkableContacts =
    linkableContactsProp ?? lazyContactList ?? NO_CONTACTS;
  const lazyTaskList = useLazyList(
    lazyTasks,
    tasksProp === undefined && !!openItemLive,
  );
  const tasks = tasksProp ?? lazyTaskList ?? NO_TASKS;
  // The board holds every project — share it with drawers opened from here.
  React.useEffect(() => {
    lazyProjectItems.prime(items);
  }, [items]);
  // Every PipelineItem from every Pipeline is an @-mentionable opportunity
  // in the drawer — `items` (the full set), not the filtered list, so
  // mentions aren't constrained by the active tab / filters.
  const drawerMentionOptions = React.useMemo(
    () =>
      buildMentionOptions({
        contacts: linkableContacts,
        opportunities: items,
        tasks,
      }),
    [linkableContacts, items, tasks],
  );

  // Spec 8 §21 — the list follows the search box a beat behind, so typing
  // stays responsive on a big board.
  const searchQuery = React.useDeferredValue(query);

  const filtered = React.useMemo(() => {
    if (!activePipeline) return [] as PipelineItem[];
    let rows = items.filter((it) => it.pipelineId === activePipeline.id);
    if (searchQuery.trim()) {
      rows = rows.filter((it) =>
        pipelineItemMatchesTextSearch(it, searchQuery, activePipeline),
      );
    }
    if (activeTab !== "all") {
      rows = rows.filter((it) => followUpBucket(it) === activeTab);
    }
    // Spec "System Default Filters" — when the active segment is one
    // of the system-owned tabs (Won / Lost / Not Relevant / Active),
    // apply the corresponding stage-outcome-type predicate. The
    // predicate reads `stage.type` directly from PipelineStageType
    // (NOT the projected LifecycleCategory — "irrelevant" is a
    // distinct outcome from "failure" per spec). Custom user segments
    // skip this branch and only apply the user's saved filter chain.
    if (activeSystemSegment) {
      rows = rows.filter((it) =>
        matchesSystemSegment(activeSystemSegment, it, activePipeline),
      );
    }
    if (countConditions(filters) > 0) {
      rows = rows.filter((it) =>
        evaluateFilterTree(
          filters,
          it,
          (item, col) =>
            pipelineColumnValue(item, col, activePipeline, fmtDate),
          currentUser,
        ),
      );
    }
    if (sortKey !== "none") {
      const dir = sortDir === "asc" ? 1 : -1;
      const cmp = (a: PipelineItem, b: PipelineItem): number => {
        switch (sortKey) {
          case "title":
            return a.title.localeCompare(b.title, "he") * dir;
          case "value": {
            const av = a.valueAmount ?? -Infinity;
            const bv = b.valueAmount ?? -Infinity;
            return (av - bv) * dir;
          }
          case "createdAt":
            return (
              (new Date(a.createdAt).getTime() -
                new Date(b.createdAt).getTime()) *
              dir
            );
          case "updatedAt":
          case "lastStageChangeAt":
            return (
              (new Date(a.lastStageChangeAt).getTime() -
                new Date(b.lastStageChangeAt).getTime()) *
              dir
            );
          case "followUpAt": {
            const at = a.followUpAt ? Date.parse(a.followUpAt) : Infinity;
            const bt = b.followUpAt ? Date.parse(b.followUpAt) : Infinity;
            return (at - bt) * dir;
          }
          case "deadline": {
            const at = a.deadline ? Date.parse(a.deadline) : Infinity;
            const bt = b.deadline ? Date.parse(b.deadline) : Infinity;
            return (at - bt) * dir;
          }
        }
        // Generic fallback: any PipelineColKey not handled above (stage,
        // status, contact, assignee, source, priority, reminderAt,
        // description, dyn:*) goes through pipelineColumnValue → text and
        // a locale-aware Hebrew compare. Empty values are pushed to the end
        // regardless of direction so blanks don't dominate one extreme.
        const av = pipelineColumnValue(
          a,
          sortKey as PipelineColKey,
          activePipeline,
          fmtDate,
        );
        const bv = pipelineColumnValue(
          b,
          sortKey as PipelineColKey,
          activePipeline,
          fmtDate,
        );
        const ae = !av.trim();
        const be = !bv.trim();
        if (ae && be) return 0;
        if (ae) return 1;
        if (be) return -1;
        return av.localeCompare(bv, "he", { numeric: true }) * dir;
      };
      rows = [...rows].sort(cmp);
    }
    return rows;
  }, [
    items,
    activePipeline,
    searchQuery,
    currentUser,
    activeTab,
    filters,
    sortKey,
    sortDir,
    // Derived from `segments` + `activeSegment`; the memo reads it directly,
    // so it — not its inputs — is what's listed (Spec 8 §21: exact deps).
    activeSystemSegment,
  ]);

  // Spec 8 §7 + §23 — list-view grouping. The options are the ACTIVE board's
  // own columns + custom fields (pipelineGroupOptions), grouped by the shared
  // rule in lib/grouping. A key saved on another board (a `dyn:` field this
  // board lacks) just shows this board ungrouped; the stored key is kept so
  // switching back restores it.
  const groupOptions = React.useMemo(
    () => pipelineGroupOptions(activePipeline),
    [activePipeline],
  );
  const activeGroupKey = resolveGroupKey(
    groupKey === "none" ? null : groupKey,
    groupOptions,
  );
  const grouped = React.useMemo(() => {
    if (!activeGroupKey || !activePipeline) {
      return [{ key: "", label: "", rows: filtered }];
    }
    const columnLabel = pipelineColumnLabel(activeGroupKey, activePipeline);
    return groupPipelineItems(
      filtered,
      activeGroupKey,
      activePipeline,
      fmtDate,
    ).map((g) => ({ ...g, label: `${columnLabel}: ${g.label}` }));
  }, [filtered, activeGroupKey, activePipeline]);
  // Spec 8 §21 — the list view's row window starts over when any of these
  // change (see ListBoard).
  const listWindowKey = [
    activePipeline?.id ?? "",
    activeTab,
    searchQuery,
    sortKey,
    sortDir,
    activeGroupKey ?? "",
    String(activeSegment),
    JSON.stringify(filters),
  ].join("|");

  // CRUD handlers ----------------------------------------------------------

  const handleCreateItem = async (input: PipelineItemInput) => {
    if (!activePipeline) return;
    const res = await createPipelineItemAction({
      ...input,
      pipelineId: activePipeline.id,
    });
    if (res.error || !res.data) {
      showToast(res.error ?? "יצירה נכשלה");
      return;
    }
    setItems((prev) => [res.data!, ...prev]);
    setNewItemOpen(false);
    showToast("פרויקט חדש נוצר");
  };

  // Inline cell-edit lifecycle: track which (id, col) is editing and commit
  // a patch on blur/Enter via the existing item-update server action.
  const applyCellEdit = (
    item: PipelineItem,
    col: PipelineColKey,
    raw: string,
    contactsForMatch: Contact[],
  ) => {
    const patch = buildPipelineItemPatch(
      item,
      col,
      raw,
      activePipeline,
      contactsForMatch,
    );
    if (!patch) return;
    // Skip server round-trip when the value didn't change.
    const currentValue = pipelineColEditValue(item, col);
    if (currentValue === raw) return;
    void handleUpdateItem(item.id, patch);
  };
  const commitCellEdit = (
    item: PipelineItem,
    col: PipelineColKey,
    raw: string,
  ) => {
    setEditingCell(null);
    // A typed contact name is resolved against the contact list, which on
    // this screen loads on demand (Spec 8 §21) — wait for it rather than
    // clear a link the name would have matched.
    if (
      col === "contact" &&
      linkableContactsProp === undefined &&
      lazyContacts.get() === null
    ) {
      void lazyContacts
        .load()
        .then((list) => applyCellEdit(item, col, raw, list));
      return;
    }
    applyCellEdit(item, col, raw, linkableContacts);
  };
  const cellEdit = {
    editingCell,
    // View-only members never enter cell-edit mode (RLS rejects the write).
    start: (item: PipelineItem, col: PipelineColKey) => {
      if (!canEdit) return;
      setEditingCell({ id: item.id, col });
    },
    commit: commitCellEdit,
    cancel: () => setEditingCell(null),
  };

  const handleUpdateItem = async (
    id: string,
    patch: Partial<PipelineItemInput>,
  ): Promise<PipelineItem | null> => {
    // Spec: status / stage change are undoable; rename/description/text edits
    // are not. Capture previous values for the undoable cases BEFORE we hit
    // the server.
    const prev = items.find((i) => i.id === id);
    if (!prev) return null;
    // Spec 5.3 — only stageKey changes are tracked now; statusKey
    // doesn't exist anymore.
    const isStageChange =
      patch.stageKey !== undefined && patch.stageKey !== prev.stageKey;

    // Optimistic update — apply the patch locally first so the UI reflects
    // the change immediately. Server round-trip can be 200ms-2s; without
    // this, chip pickers, drag results, and field edits would visually lag.
    setItems((p) =>
      p.map((i) => (i.id === id ? ({ ...i, ...patch } as PipelineItem) : i)),
    );

    const res = await updatePipelineItemAction(id, patch);
    if (res.error || !res.data) {
      setItems((p) => p.map((i) => (i.id === id ? prev : i)));
      showToast(res.error ?? "שמירה נכשלה");
      return null;
    }
    setItems((p) => p.map((i) => (i.id === id ? res.data! : i)));

    if (isStageChange) {
      const oldKey = prev.stageKey;
      showUndoToast("הסטטוס עודכן", async () => {
        const r = await updatePipelineItemAction(id, { stageKey: oldKey });
        if (r.data) setItems((p) => p.map((i) => (i.id === id ? r.data! : i)));
      });
    }
    return res.data;
  };

  const handleDeleteItem = (id: string) => {
    if (!canEdit) return;
    // Recycle Bin: removed from the board now, moved to the bin on the
    // server now; the toast (shown once the server confirms) offers
    // "ביטול". Drawer closes immediately so the user can keep working.
    const removed = items.find((i) => i.id === id);
    if (!removed) return;
    void commitItemDelete([id], [removed]);
    if (openItem?.id === id) setOpenItem(null);
  };

  // Drag-and-drop (kanban): bulk-move via server, optimistic local update.
  const handleMoveItem = async (itemId: string, stageKey: string) => {
    if (!canEdit) return;
    const before = items.find((i) => i.id === itemId);
    if (!before || before.stageKey === stageKey) return;
    setItems((prev) =>
      prev.map((i) =>
        i.id === itemId
          ? {
              ...i,
              stageKey,
              lastStageChangeAt: new Date().toISOString(),
            }
          : i,
      ),
    );
    const res = await moveItemsToStageAction([itemId], stageKey);
    if (res.error) {
      // Rollback on failure.
      setItems((prev) =>
        prev.map((i) =>
          i.id === itemId
            ? {
                ...i,
                stageKey: before.stageKey,
                lastStageChangeAt: before.lastStageChangeAt,
              }
            : i,
        ),
      );
      showToast(res.error);
      return;
    }
    // Spec: moving across stages is undoable. Offer revert via toast.
    const oldKey = before.stageKey;
    const oldStamp = before.lastStageChangeAt;
    showUndoToast("הכרטיס הועבר", async () => {
      const r = await moveItemsToStageAction([itemId], oldKey);
      if (!r.error) {
        setItems((prev) =>
          prev.map((i) =>
            i.id === itemId
              ? { ...i, stageKey: oldKey, lastStageChangeAt: oldStamp }
              : i,
          ),
        );
      }
    });
  };

  /**
   * Open the "new project" dialog, creating the default board first if the
   * client has none.
   *
   * The dialog only renders when `activePipeline` is set
   * (`newItemOpen && activePipeline` below). Before this, a workspace whose
   * pipeline list arrived empty — a fresh account, or a stale prefetched RSC
   * payload captured before the default board was created — got a button that
   * set state and rendered nothing. To the user that is a dead button, and a
   * page refresh was the only way out.
   *
   * The server action is idempotent (list-then-create), so a client that is
   * merely out of date adopts the existing board instead of making a second.
   */
  const openNewItem = async (stageKey?: string) => {
    setNewItemStage(stageKey);
    if (activePipeline) {
      setNewItemOpen(true);
      return;
    }
    if (ensuringPipeline) return;
    setEnsuringPipeline(true);
    const res = await ensureDefaultPipelineAction();
    setEnsuringPipeline(false);
    if (res.error || !res.data) {
      showToast(res.error ?? "לא הצלחנו ליצור פרויקט. נסו שוב.");
      return;
    }
    setPipelines((prev) =>
      prev.some((p) => p.id === res.data!.id) ? prev : [...prev, res.data!],
    );
    setActivePipelineId(res.data.id);
    setNewItemOpen(true);
  };
  openNewItemRef.current = openNewItem;

  // Pipeline management ----------------------------------------------------

  const handleAddPipeline = async () => {
    const res = await createPipelineAction({
      name: `פרויקט חדש`,
      stages: DEFAULT_PIPELINE_STAGES,
      position: pipelines.length,
    });
    if (res.error || !res.data) {
      showToast(res.error ?? "יצירה נכשלה");
      return;
    }
    setPipelines((prev) => [...prev, res.data!]);
    setActivePipelineId(res.data.id);
    setPipelinePickerOpen(false);
    setPipelineConfigPipeline(res.data);
  };

  const handleUpdatePipeline = async (
    id: string,
    patch: Partial<PipelineInput>,
  ) => {
    const res = await updatePipelineAction(id, patch);
    if (res.error || !res.data) {
      showToast(res.error ?? "שמירה נכשלה");
      return;
    }
    setPipelines((prev) => prev.map((p) => (p.id === id ? res.data! : p)));
    setPipelineConfigPipeline(res.data);
    showToast("נשמר בהצלחה");
  };

  const handleDuplicatePipeline = async (id: string) => {
    const res = await duplicatePipelineAction(id);
    if (res.error || !res.data) {
      showToast(res.error ?? "שכפול נכשל");
      return;
    }
    setPipelines((prev) => [...prev, res.data!]);
    setActivePipelineId(res.data.id);
    showToast("הפרויקט שוכפל");
  };

  const handleDeletePipeline = async (id: string) => {
    if (pipelines.length <= 1) {
      showToast("חייב להישאר לפחות פרויקט אחד");
      return;
    }
    // Recycle Bin — the pipeline (and every project in it) leaves the page
    // at once; the server moves it to the bin as one entry, and "ביטול"
    // restores the whole thing.
    const removedPipeline = pipelines.find((p) => p.id === id);
    if (!removedPipeline) return;
    const removedItems = items.filter((i) => i.pipelineId === id);
    const wasActive = activePipelineId === id;
    const remaining = pipelines.filter((p) => p.id !== id);
    const putBack = () => {
      setPipelines((prev) =>
        prev.some((p) => p.id === id)
          ? prev
          : [...prev, removedPipeline].sort((a, b) => a.position - b.position),
      );
      setItems((prev) => {
        const have = new Set(prev.map((i) => i.id));
        return [...prev, ...removedItems.filter((i) => !have.has(i.id))];
      });
    };
    const takeOut = () => {
      setPipelines((prev) => prev.filter((p) => p.id !== id));
      setItems((prev) => prev.filter((i) => i.pipelineId !== id));
    };
    takeOut();
    if (wasActive) setActivePipelineId(remaining[0]?.id ?? "");
    setPipelineConfigPipeline(null);

    const res = await deletePipelineAction(id);
    if (res.error) {
      putBack();
      if (wasActive) setActivePipelineId(id);
      setErrorToast(res.error);
      return;
    }
    const binIds = res.binIds ?? [];
    showToastRaw({
      message: deletedMessage("pipeline"),
      variant: "success",
      ...(binIds.length > 0
        ? {
            undoLabel: MOVED_TO_BIN_UNDO_LABEL,
            onUndo: () => {
              putBack();
              setActivePipelineId(id);
              void restoreFromBin(binIds).then((r) => {
                if (r.error) {
                  takeOut();
                  setActivePipelineId(remaining[0]?.id ?? "");
                  setErrorToast(r.error);
                  return;
                }
                showToastRaw({ message: restoredMessage("pipeline") });
              });
            },
          }
        : {}),
    });
  };

  // Render ----------------------------------------------------------------

  return (
    <div className="flex h-full flex-col">
      {/* Page header */}
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 pb-6 pt-8 sm:gap-4 sm:px-8">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-[var(--color-fg)]">
            פרויקטים
          </h1>
          <p className="mt-1 text-[14px] text-[var(--color-fg-muted)]">
            ניהול ומעקב אחר הפרויקטים העסקיים בסטטוסים שונים
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => void openNewItem(undefined)}
            disabled={ensuringPipeline}
            className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            <span>{ensuringPipeline ? "רגע…" : "פרויקט חדש"}</span>
            <span className="text-[16px] leading-none">+</span>
          </button>
        )}
      </div>

      <div className="border-t border-[var(--color-border-soft)]" />

      {/* Fast tabs + search row */}
      <div className="flex flex-wrap items-center justify-between gap-4 gap-y-2 px-4 py-4 sm:px-8">
        <div
          className="flex max-w-full items-center gap-1 overflow-x-auto rounded-xl bg-[var(--color-bg-soft)] p-1"
          style={{ scrollbarWidth: "none" }}
        >
          {FAST_TABS.map((tab) => {
            const active = activeTab === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                onClick={() => setActiveTab(tab.value)}
                className={[
                  "h-9 shrink-0 whitespace-nowrap rounded-lg px-4 text-[14px] font-medium transition-colors",
                  active
                    ? "bg-white text-[var(--color-fg)] shadow-[0_1px_2px_rgba(15,17,21,0.06)]"
                    : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
                ].join(" ")}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex h-10 w-full items-center gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-3 sm:w-[260px]">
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
        </div>
      </div>

      <div className="border-t border-[var(--color-border-soft)]" />

      {/* Toolbar: pipeline picker pill, "סינון ומיון" (filters / sort / group /
          columns, collapsed by default), view-toggle pill — one wrapping row,
          right-aligned (RTL-start). */}
      <div className="flex flex-wrap items-center justify-start gap-3 gap-y-2 px-4 py-3 sm:px-8">
        {/* Pipeline picker on the RTL-start (right) side. */}
        <PipelinePicker
          pipelines={pipelines}
          activeId={activePipelineId}
          open={pipelinePickerOpen}
          onToggle={() => setPipelinePickerOpen((o) => !o)}
          onClose={() => setPipelinePickerOpen(false)}
          onPick={(id) => {
            setActivePipelineId(id);
            setPipelinePickerOpen(false);
          }}
          onEdit={(p) => {
            setPipelinePickerOpen(false);
            setPipelineConfigPipeline(p);
          }}
          onAdd={handleAddPipeline}
        />

        {/* Picker + view toggle stay visible; the table tools sit behind
            this button, collapsed by default. */}
        <ToolbarCollapseButton
          state={toolbar}
          active={countConditions(filters) > 0 || !!activeGroupKey}
        />

        {toolbar.open && (
          <>
            {/* Filter → Sort → Group → Hide-columns — same order as Contacts /
                Tasks / Documents so the four views read identically. */}
            <FilterButton
              state={advancedFilters}
              pipeline={activePipeline}
              tree={filters}
              currentUserName={currentUser}
              onAddCondition={handleAddCondition}
              onAddGroup={handleAddGroup}
              onUpdateCondition={handleUpdateCondition}
              onUpdateGroupLogic={handleUpdateGroupLogic}
              onRemoveNode={handleRemoveNode}
              onClear={clearFilters}
            />

            <SortMenuButton
              open={openTool === "sort"}
              onOpenChange={(o) => setOpenTool(o ? "sort" : null)}
              // The toolbar menu only surfaces the typed PIPELINE_SORT_KEYS. If
              // the header-click cycle picked a column outside that set, show
              // the menu as "none" so it doesn't try to highlight an entry it
              // doesn't render.
              value={
                PIPELINE_SORT_KEYS.some((s) => s.key === sortKey)
                  ? (sortKey as PipelineSortKey)
                  : "none"
              }
              direction={sortDir}
              onChange={(k, d) => setSort(k, d)}
            />

            {/* In kanban view "group by" makes no sense — the columns ARE
                the stages — so we swap it for a "show/hide stage" picker
                that lets the user collapse columns they don't want to see.
                In list view, the original group-by button is kept. */}
            {view === "kanban" ? (
              <StageVisibilityButton
                open={openTool === "stages"}
                onOpenChange={(o) => setOpenTool(o ? "stages" : null)}
                stages={activePipeline?.stages ?? []}
                hidden={hiddenStages}
                onToggle={toggleStageHidden}
                onShowAll={showAllStages}
              />
            ) : (
              <GroupMenuButton
                open={openTool === "group"}
                onOpenChange={(o) => setOpenTool(o ? "group" : null)}
                value={activeGroupKey}
                options={groupOptions}
                onChange={setGroup}
              />
            )}

            <HideColumnsButton
              open={openTool === "columns"}
              onOpenChange={(o) => setOpenTool(o ? "columns" : null)}
              pipeline={activePipeline}
              hidden={hiddenCols}
              columnOrder={columnOrder}
              onToggle={toggleColumn}
              onReorder={(next) => {
                setColumnOrder(next);
                persistColumnOrder(next);
              }}
              onShowAll={showAllColumns}
              onAddField={() => {
                setOpenTool(null);
                setEditingField(null);
                setAddFieldOpen(true);
              }}
              onEditField={(f) => {
                setOpenTool(null);
                setEditingField(f);
                setAddFieldOpen(true);
              }}
              onDeleteField={(key) => deleteDynamicField(key)}
              onReorderFields={(keys) => reorderDynamicFields(keys)}
            />
          </>
        )}

        {/* Kanban / list toggle pill. */}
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

        {/* RTL-end cluster — wrap-text toggle + Excel import/export, both
            matching the Tasks/Contacts pattern. */}
        {toolbar.open && (
          <div className="ms-auto flex items-center gap-1">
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
            {/* Export-only dialog — gated by the export/import system permission. */}
            {canExport && (
              <button
                type="button"
                onClick={() => setExcelOpen(true)}
                aria-label="ייבוא/ייצוא אקסל"
                title="ייבוא/ייצוא אקסל"
                className="grid h-9 w-9 place-items-center rounded-lg text-[var(--color-fg-subtle)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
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
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <path d="M17 8l-5-5-5 5" />
                  <path d="M12 3v12" />
                </svg>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Active filters bar — shared chip layout with Tasks/Documents/Contacts. */}
      <ActiveFiltersBar<PipelineColKey>
        tree={filters}
        labelOf={labelOf as (k: PipelineColKey) => string}
        onRemove={handleRemoveNode}
        onClear={clearFilters}
      />

      {/* Body — kanban or list */}
      <div className="flex-1 overflow-hidden border-t border-[var(--color-border-soft)]">
        {!activePipeline ? (
          <div className="flex h-full items-center justify-center text-[14px] text-[var(--color-fg-muted)]">
            אין פרויקט פעיל
          </div>
        ) : view === "kanban" ? (
          <KanbanBoard
            pipeline={activePipeline}
            items={filtered}
            hiddenStages={hiddenStages}
            segmentScope={activeSystemSegment}
            onOpen={setOpenItem}
            onAdd={(stageKey) => {
              setNewItemStage(stageKey);
              setNewItemOpen(true);
            }}
            onMove={handleMoveItem}
            onInlineUpdate={handleUpdateItem}
          />
        ) : (
          <ListBoard
            pipeline={activePipeline}
            groups={grouped}
            windowKey={listWindowKey}
            hiddenCols={hiddenCols}
            columnOrder={columnOrder}
            widthOf={widthOf}
            onColResize={startColResize}
            onAutoFitColumn={autoFitColumn}
            tableRef={listTableRef}
            cellEdit={cellEdit}
            linkableContacts={linkableContacts}
            wrapText={wrapText}
            sortKey={sortKey}
            sortDir={sortDir}
            onCycleSort={cycleSortByCol}
            onOpen={setOpenItem}
            onAdd={() => {
              setNewItemStage(undefined);
              setNewItemOpen(true);
            }}
            onInlineUpdate={handleUpdateItem}
          />
        )}
      </div>

      {/* Bottom segmentation tabs — same pattern as Tasks/Contacts. */}
      <div
        className="flex items-stretch overflow-x-auto border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]"
        style={{ scrollbarWidth: "none" }}
      >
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
              return (
                <div
                  key={i}
                  onClick={() => !editing && switchSegment(i)}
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
                      className="w-[140px] rounded-md bg-transparent text-center outline-none ring-1 ring-[var(--color-primary)]"
                    />
                  ) : (
                    <span>{seg}</span>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              onClick={addSegment}
              aria-label="הוסף פילוח"
              className="grid w-14 shrink-0 place-items-center border-b-[3px] border-transparent text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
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
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
          </>
        )}
      </div>

      {/* Segment right-click context menu */}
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
                bottom: window.innerHeight - segMenu.y + 6,
              }}
              className="fixed z-[70] w-[160px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  if (segMenu.index !== activeSegment) {
                    switchSegment(segMenu.index);
                  }
                  saveCurrentSegment();
                  setSegMenu(null);
                }}
                className="block w-full px-5 py-2.5 text-right text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                שמור
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setSaveAsValue("");
                  setSaveAsPrompt(true);
                  setSegMenu(null);
                }}
                className="block w-full px-5 py-2.5 text-right text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                שמור בשם…
              </button>
              <div className="mx-3 my-1 h-px bg-[var(--color-border-soft)]" />
              {/* System Default Filters are locked — the rename + delete
                  buttons stay visible (so menu shape doesn't jump) but
                  are disabled with a tooltip explaining why. */}
              {(() => {
                const isSystem = !!systemSegmentForLabel(
                  segments[segMenu.index] ?? "",
                );
                return (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={isSystem}
                      title={
                        isSystem
                          ? "פילוח מערכת — לא ניתן לשנות שם"
                          : undefined
                      }
                      onClick={() => {
                        startRenameSegment(segMenu.index);
                        setSegMenu(null);
                      }}
                      className="block w-full px-5 py-2.5 text-right text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                    >
                      שנה שם
                    </button>
                    <div className="mx-3 my-1 h-px bg-[var(--color-border-soft)]" />
                    <button
                      type="button"
                      role="menuitem"
                      disabled={segments.length <= 1 || isSystem}
                      title={
                        isSystem
                          ? "פילוח מערכת — לא ניתן למחוק"
                          : undefined
                      }
                      onClick={() => {
                        deleteSegment(segMenu.index);
                        setSegMenu(null);
                      }}
                      className="block w-full px-5 py-2.5 text-right text-[14px] font-medium text-[#FF2056] transition-colors hover:bg-[#FF2056]/8 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                    >
                      מחק פילוח
                    </button>
                  </>
                );
              })()}
            </div>
          </>,
          document.body,
        )}

      {/* Save-as-segment prompt — captures a name then persists current
          filters/sort/group/hidden-cols/column-order into the new segment. */}
      {saveAsPrompt && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSaveAsPrompt(false);
          }}
          className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
        >
          <div
            dir="rtl"
            onClick={(e) => e.stopPropagation()}
            className="dialog-anim-card w-full max-w-sm rounded-2xl bg-white p-6 shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
          >
            <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
              שמור פילוח בשם
            </h2>
            <p className="mt-1 text-[13px] text-[var(--color-fg-muted)]">
              שומר את התצוגה הנוכחית (סינון, מיון, סדר לפי עמודה, עמודות) כפילוח חדש.
            </p>
            <input
              autoFocus
              value={saveAsValue}
              onChange={(e) => setSaveAsValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  saveSegmentAs(saveAsValue);
                  setSaveAsPrompt(false);
                }
                if (e.key === "Escape") setSaveAsPrompt(false);
              }}
              placeholder="שם הפילוח"
              className="mt-4 h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
            />
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setSaveAsPrompt(false)}
                className="h-10 rounded-xl border border-[var(--color-border)] bg-white px-5 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                ביטול
              </button>
              <button
                type="button"
                onClick={() => {
                  saveSegmentAs(saveAsValue);
                  setSaveAsPrompt(false);
                }}
                disabled={!saveAsValue.trim()}
                className="h-10 rounded-xl bg-[var(--color-primary)] px-5 text-[14px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                שמור
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New-segment name prompt */}
      {namePrompt && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setNamePrompt(false);
          }}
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
                if (e.key === "Enter") confirmAddSegment();
                if (e.key === "Escape") setNamePrompt(false);
              }}
              placeholder="שם הפילוח"
              className="mt-4 h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
            />
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setNamePrompt(false)}
                className="h-10 rounded-xl border border-[var(--color-border)] bg-white px-5 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                ביטול
              </button>
              <button
                type="button"
                onClick={confirmAddSegment}
                disabled={!nameValue.trim()}
                className="h-10 rounded-xl bg-[var(--color-primary)] px-5 text-[14px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                אישור
              </button>
            </div>
          </div>
        </div>
      )}

      {newItemOpen && activePipeline && (
        <NewPipelineItemDialog
          pipeline={activePipeline}
          initialStageKey={newItemStage}
          initialContactId={newItemContactId}
          linkableContacts={linkableContacts}
          teamMembers={teamMembers}
          onClose={() => {
            setNewItemOpen(false);
            setNewItemContactId(undefined);
          }}
          onSave={handleCreateItem}
        />
      )}

      {openItemLive && activePipeline && (
        <PipelineItemDrawer
          item={openItemLive}
          pipeline={activePipeline}
          linkableContacts={linkableContacts}
          teamMembers={teamMembers}
          currentUser={currentUser}
          onClose={() => setOpenItem(null)}
          onUpdate={handleUpdateItem}
          onDelete={() => handleDeleteItem(openItemLive.id)}
          onToast={showToast}
          mentionOptions={drawerMentionOptions}
        />
      )}

      {pipelineConfigPipeline && (
        <PipelineConfigDialog
          pipeline={pipelineConfigPipeline}
          onClose={() => setPipelineConfigPipeline(null)}
          onSave={(patch) =>
            handleUpdatePipeline(pipelineConfigPipeline.id, patch)
          }
          onDuplicate={() => handleDuplicatePipeline(pipelineConfigPipeline.id)}
          onDelete={() => handleDeletePipeline(pipelineConfigPipeline.id)}
        />
      )}

      {addFieldOpen && activePipeline && (
        <AddDynamicFieldDialog
          initial={editingField ?? undefined}
          onClose={() => {
            setAddFieldOpen(false);
            setEditingField(null);
          }}
          onSave={(label, type, options) =>
            upsertDynamicField(label, type, options, editingField?.key ?? null)
          }
        />
      )}

      {excelOpen && activePipeline && (
        <ExcelImportExportDialog
          items={filtered}
          totalCount={items.length}
          columns={[
            ...columnOrder
              .filter((k) => !hiddenCols.has(k))
              .map((k) => {
                const c = PIPELINE_COLUMNS.find((col) => col.key === k);
                return c ? { key: c.key, label: c.label } : null;
              })
              .filter((c): c is { key: PipelineColKey; label: string } => !!c),
            ...activePipeline.fieldDefs
              .filter(
                (f) =>
                  !hiddenCols.has(`dyn:${f.key}` as PipelineColKey),
              )
              .map((f) => ({
                key: `dyn:${f.key}` as PipelineColKey,
                label: dynamicColLabel(f),
              })),
          ]}
          getCellValue={(item, key) =>
            pipelineColumnValue(
              item,
              key as PipelineColKey,
              activePipeline,
              fmtDate,
            )
          }
          fileName={`${activePipeline.name || "process"}.csv`}
          subtitle="ייבוא או ייצוא של פרויקטים"
          onClose={() => setExcelOpen(false)}
        />
      )}

      {/* Project-wide toast — unified component. */}
      <Toaster>
        {toast && <Toast {...toast} onDismiss={dismissToast} />}
      </Toaster>
    </div>
  );
}

/* -------------------------------------------------------------------------
 * Pipeline picker — opens a portaled menu listing pipelines + "add new".
 * ----------------------------------------------------------------------- */

/* -------------------------------------------------------------------------
 * Hide-columns affordance — plain text+icon "הסתר עמודות" button that opens
 * a portaled column-toggle popover with drag-to-reorder support.
 * ----------------------------------------------------------------------- */
function HideColumnsButton({
  open,
  onOpenChange,
  pipeline,
  hidden,
  columnOrder,
  onToggle,
  onReorder,
  onShowAll,
  onAddField,
  onEditField,
  onDeleteField,
  onReorderFields,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  pipeline: Pipeline | null;
  hidden: Set<string>;
  columnOrder: PipelineColKey[];
  onToggle: (key: string) => void;
  onReorder: (next: PipelineColKey[]) => void;
  onShowAll: () => void;
  onAddField: () => void;
  onEditField: (f: DynamicFieldDef) => void;
  onDeleteField: (key: string) => void;
  onReorderFields: (keys: string[]) => void;
}) {
  // Adding/editing dynamic fields is an architecture change.
  const fieldsCanEdit = useCanEdit("pipeline");
  const { isOwner, system } = usePermissions();
  const canConfigure = fieldsCanEdit && (isOwner || system.architectureChanges);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState<{
    top: number;
    left: number;
  } | null>(null);

  React.useEffect(() => {
    if (!open) {
       
      setCoords(null);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setCoords({ top: rect.bottom + 6, left: rect.left });
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      onOpenChange(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onOpenChange]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        className={[
          "inline-flex items-center gap-2 px-2 text-[13px] font-medium transition-colors",
          open || hidden.size > 0
            ? "text-[var(--color-primary-strong)]"
            : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
        ].join(" ")}
      >
        <HideColumnsGlyph />
        <span>הסתר עמודות</span>
        {hidden.size > 0 && (
          <span
            aria-hidden="true"
            className="grid h-5 min-w-5 place-items-center rounded-full bg-[var(--color-primary)] px-1.5 text-[10px] font-bold text-white"
          >
            {hidden.size}
          </span>
        )}
      </button>

      {open && coords &&
        createPortal(
          <div
            ref={menuRef}
            dir="rtl"
            role="dialog"
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-[80] w-[260px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-4 py-3">
              <h4 className="text-[14px] font-bold text-[var(--color-fg)]">
                עמודות פעילות
              </h4>
              <button
                type="button"
                onClick={onShowAll}
                className="text-[12px] font-medium text-[var(--color-primary-strong)] hover:underline"
              >
                הצג הכל
              </button>
            </div>
            <DndContext
              collisionDetection={closestCenter}
              onDragEnd={(e: DragEndEvent) => {
                const { active, over } = e;
                if (!over || active.id === over.id) return;
                const from = columnOrder.indexOf(active.id as PipelineColKey);
                const to = columnOrder.indexOf(over.id as PipelineColKey);
                if (from === -1 || to === -1) return;
                onReorder(arrayMove(columnOrder, from, to));
              }}
            >
              <div className="max-h-[360px] overflow-y-auto py-1.5">
                <SortableContext
                  items={columnOrder}
                  strategy={verticalListSortingStrategy}
                >
                  {columnOrder.map((key) => {
                    const col = PIPELINE_COLUMNS.find((c) => c.key === key);
                    if (!col) return null;
                    return (
                      <SortableColumnRow
                        key={key}
                        colKey={key}
                        label={col.label}
                        visible={!hidden.has(key)}
                        onToggle={() => onToggle(key)}
                      />
                    );
                  })}
                </SortableContext>
              </div>
            </DndContext>

            {/* Dynamic-field columns — same hide-toggle as core columns, plus
                inline edit + delete + a "+ הוסף שדה חדש" action that opens
                the quick-add dialog. */}
            <div
              role="separator"
              className="border-t border-[var(--color-border-soft)]"
            />
            <div className="flex items-center justify-between px-4 py-3">
              <h4 className="text-[14px] font-bold text-[var(--color-fg)]">
                שדות דינמיים
              </h4>
              {canConfigure && (
                <button
                  type="button"
                  onClick={onAddField}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--color-primary-strong)] hover:underline"
                >
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  הוסף עמודה חדשה
                </button>
              )}
            </div>
            <DndContext
              collisionDetection={closestCenter}
              onDragEnd={(e: DragEndEvent) => {
                const { active, over } = e;
                if (!over || active.id === over.id) return;
                const ids = (pipeline?.fieldDefs ?? []).map(
                  (f) => `dyn:${f.key}`,
                );
                const from = ids.indexOf(String(active.id));
                const to = ids.indexOf(String(over.id));
                if (from === -1 || to === -1) return;
                const nextKeys = arrayMove(ids, from, to).map((id) =>
                  id.slice(4),
                );
                onReorderFields(nextKeys);
              }}
            >
              <div className="max-h-[220px] overflow-y-auto py-1.5">
                {(pipeline?.fieldDefs ?? []).length === 0 ? (
                  <p className="px-4 py-2 text-center text-[13px] text-[var(--color-fg-subtle)]">
                    אין שדות מותאמים
                  </p>
                ) : (
                  <SortableContext
                    items={(pipeline?.fieldDefs ?? []).map(
                      (f) => `dyn:${f.key}`,
                    )}
                    strategy={verticalListSortingStrategy}
                  >
                    {(pipeline?.fieldDefs ?? []).map((d) => {
                      const key = `dyn:${d.key}` as PipelineColKey;
                      return (
                        <DynamicFieldColumnRow
                          key={key}
                          field={d}
                          visible={!hidden.has(key)}
                          onToggle={() => onToggle(key)}
                          onEdit={() => onEditField(d)}
                          onDelete={() => onDeleteField(d.key)}
                        />
                      );
                    })}
                  </SortableContext>
                )}
              </div>
            </DndContext>
          </div>,
          document.body,
        )}
    </>
  );
}

/* -------------------------------------------------------------------------
 * Single-column row in the hide-columns popover — drag handle + check
 * toggle + label. Same shape as Tasks/Contacts.
 * ----------------------------------------------------------------------- */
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
        className="flex-1 text-right text-[var(--color-fg)]"
      >
        {label}
      </button>
    </div>
  );
}

/** Hide/show row for a dynamic-field column. Matches the custom-column row
 *  shape used by ContactsView / TasksView: drag-handle (RTL-start) → visibility
 *  toggle → label → border-ring edit & trash buttons (always visible). */
function DynamicFieldColumnRow({
  field,
  visible,
  onToggle,
  onEdit,
  onDelete,
}: {
  field: DynamicFieldDef;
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
  } = useSortable({ id: `dyn:${field.key}` });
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
        {field.label}
      </button>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onEdit}
          aria-label="ערוך שדה"
          className="grid h-7 w-7 place-items-center rounded-full border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
        >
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
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
          </svg>
        </button>
        <button
          type="button"
          onClick={onDelete}
          aria-label="מחק שדה"
          className="grid h-7 w-7 place-items-center rounded-full border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
        >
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
            <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
          </svg>
        </button>
      </div>
    </div>
  );
}

/** Quick-add / quick-edit dialog for a single dynamic field. Surfaced from
 *  the hide-columns popover. The richer reorder/multi-edit experience still
 *  lives in PipelineConfigDialog. */

function AddDynamicFieldDialog({
  initial,
  onClose,
  onSave,
}: {
  initial?: DynamicFieldDef;
  onClose: () => void;
  onSave: (
    label: string,
    type: DynamicFieldType,
    options: string[] | undefined,
  ) => void;
}) {
  const [name, setName] = React.useState(initial?.label ?? "");
  const [type, setType] = React.useState<DynamicFieldType | null>(
    initial?.type ?? null,
  );
  const [optionsCsv, setOptionsCsv] = React.useState(
    (initial?.options ?? []).join(", "),
  );
  const [typeOpen, setTypeOpen] = React.useState(!initial);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const needsOptions = type === "dropdown" || type === "multi";
  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed || !type) return;
    const options = needsOptions
      ? optionsCsv
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    onSave(trimmed, type, options);
  };

  const TYPE_ENTRIES = Object.entries(DYNAMIC_FIELD_TYPE_LABEL) as [
    DynamicFieldType,
    string,
  ][];
  const selectedTypeLabel = type ? DYNAMIC_FIELD_TYPE_LABEL[type] : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card w-full max-w-[360px] rounded-2xl bg-white p-5 shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[16px] font-bold text-[var(--color-fg)]">
            {initial ? "עריכת שדה" : "הוספת שדה חדש"}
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
          placeholder="שם השדה"
          className="mt-5 h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-right text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !needsOptions) submit();
          }}
        />

        <div className="mt-3 overflow-hidden rounded-xl border border-[var(--color-border)] bg-white">
          <button
            type="button"
            aria-expanded={typeOpen}
            onClick={() => setTypeOpen((o) => !o)}
            className="flex h-11 w-full items-center justify-between px-4 text-right"
          >
            <span
              className={
                selectedTypeLabel
                  ? "text-[14px] text-[var(--color-fg)]"
                  : "text-[14px] text-[var(--color-fg-subtle)]"
              }
            >
              {selectedTypeLabel ?? "סוג שדה"}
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
              {TYPE_ENTRIES.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setType(value);
                    setTypeOpen(false);
                  }}
                  className={[
                    "block w-full px-4 py-2.5 text-right text-[14px] transition-colors hover:bg-[var(--color-bg-soft)]",
                    type === value
                      ? "font-semibold text-[var(--color-primary-strong)]"
                      : "text-[var(--color-fg)]",
                  ].join(" ")}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        {needsOptions && (
          <input
            value={optionsCsv}
            onChange={(e) => setOptionsCsv(e.target.value)}
            placeholder="אפשרויות מופרדות בפסיק, למשל: חדש, פעיל, סגור"
            className="mt-3 h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-right text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
            }}
          />
        )}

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

/* -------------------------------------------------------------------------
 * Filter button + popover — multi-condition filter chain with AND/OR logic.
 * Same UI as Tasks/Documents.
 * ----------------------------------------------------------------------- */
/* -------------------------------------------------------------------------
 * Sort + Group menu buttons — both portaled.
 * ----------------------------------------------------------------------- */
/** Sort / Group buttons — match the plain text+icon style used by
 *  FilterButton, HideColumnsButton, and Tasks/Contacts toolbars. No pill
 *  background; `text-[var(--color-primary-strong)]` when open or active. */
function SortMenuButton({
  open,
  onOpenChange,
  value,
  direction,
  onChange,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  value: PipelineSortKey | "none";
  direction: SortDirection;
  onChange: (k: PipelineSortKey | "none", d: SortDirection) => void;
}) {
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState<{
    top: number;
    left: number;
  } | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setCoords({ top: rect.bottom + 6, left: rect.left });
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      onOpenChange(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onOpenChange]);

  const active = value !== "none";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        aria-pressed={active}
        className={[
          "inline-flex items-center gap-2 px-2 text-[13px] font-medium transition-colors",
          open || active
            ? "text-[var(--color-primary-strong)]"
            : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
        ].join(" ")}
      >
        <SortGlyph />
        <span>מיון לפי</span>
        {active && (
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-primary)]"
          />
        )}
      </button>
      {open && coords &&
        createPortal(
          <div
            ref={menuRef}
            dir="rtl"
            role="dialog"
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-[85] w-[220px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            {/* Title header + explicit asc/desc segmented control, mirroring
                the shared SortPanel chrome used in Contacts/Tasks/Documents.
                Clicking a column picks it (or unpicks when re-clicked);
                flipping the direction is a separate action that survives
                the column choice. */}
            <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-4 py-3">
              <h4 className="text-[14px] font-bold text-[var(--color-fg)]">
                בחר עמודה למיון
              </h4>
            </div>
            <div className="border-b border-[var(--color-border-soft)] px-3 py-2">
              <div
                role="radiogroup"
                aria-label="כיוון מיון"
                className="grid grid-cols-2 overflow-hidden rounded-lg bg-[var(--color-bg-soft)] p-0.5"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={direction === "asc"}
                  onClick={() => {
                    if (value !== "none") onChange(value, "asc");
                    else onChange("none", "asc");
                  }}
                  className={[
                    "inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[12.5px] font-medium transition-colors",
                    direction === "asc"
                      ? "bg-white text-[var(--color-fg)] shadow-[0_1px_3px_rgba(15,17,21,0.08)]"
                      : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
                  ].join(" ")}
                >
                  <SortDirAscGlyph />
                  <span>סדר עולה</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={direction === "desc"}
                  onClick={() => {
                    if (value !== "none") onChange(value, "desc");
                    else onChange("none", "desc");
                  }}
                  className={[
                    "inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[12.5px] font-medium transition-colors",
                    direction === "desc"
                      ? "bg-white text-[var(--color-fg)] shadow-[0_1px_3px_rgba(15,17,21,0.08)]"
                      : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
                  ].join(" ")}
                >
                  <SortDirDescGlyph />
                  <span>סדר יורד</span>
                </button>
              </div>
            </div>
            <div className="py-1.5">
              {PIPELINE_SORT_KEYS.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => {
                    // Pure pick / unpick. The direction toggle lives in the
                    // rail above and is independent of column choice.
                    if (value === s.key) onChange("none", direction);
                    else onChange(s.key, direction);
                    onOpenChange(false);
                  }}
                  className={[
                    "flex w-full items-center justify-between px-4 py-2.5 text-right text-[14px] transition-colors hover:bg-[var(--color-bg-soft)]",
                    value === s.key
                      ? "font-semibold text-[var(--color-primary-strong)]"
                      : "text-[var(--color-fg)]",
                  ].join(" ")}
                >
                  <span>{s.label}</span>
                  {value === s.key && <CheckTinyGlyph />}
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/**
 * Kanban-only toolbar control — hide/show individual stages. Chrome
 * deliberately mirrors `HideColumnsButton` so the two surfaces look
 * and feel identical (different content, same shell): same trigger
 * styling with the count badge, same 260px portalled menu with header
 * + `הצג הכל` action, and rows that use the same `SortableColumnRow`-
 * style chrome (visibility circle on the RTL start + clickable label
 * filling the rest of the row).
 */
function StageVisibilityButton({
  open,
  onOpenChange,
  stages,
  hidden,
  onToggle,
  onShowAll,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  stages: Pipeline["stages"];
  hidden: Set<string>;
  onToggle: (key: string) => void;
  onShowAll: () => void;
}) {
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState<{
    top: number;
    left: number;
  } | null>(null);

  React.useEffect(() => {
    if (!open) {
       
      setCoords(null);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setCoords({ top: rect.bottom + 6, left: rect.left });
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      onOpenChange(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onOpenChange]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        className={[
          "inline-flex items-center gap-2 px-2 text-[13px] font-medium transition-colors",
          open || hidden.size > 0
            ? "text-[var(--color-primary-strong)]"
            : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
        ].join(" ")}
      >
        <LayersIcon size={16} />
        <span>הצג/הסתר סטטוסים</span>
        {hidden.size > 0 && (
          <span
            aria-hidden="true"
            className="grid h-5 min-w-5 place-items-center rounded-full bg-[var(--color-primary)] px-1.5 text-[10px] font-bold text-white"
          >
            {hidden.size}
          </span>
        )}
      </button>

      {open && coords &&
        createPortal(
          <div
            ref={menuRef}
            dir="rtl"
            role="dialog"
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-[80] w-[260px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-4 py-3">
              <h4 className="text-[14px] font-bold text-[var(--color-fg)]">
                סטטוסים פעילים
              </h4>
              <button
                type="button"
                onClick={onShowAll}
                className="text-[12px] font-medium text-[var(--color-primary-strong)] hover:underline"
              >
                הצג הכל
              </button>
            </div>
            <div className="max-h-[360px] overflow-y-auto py-1.5">
              {stages.length === 0 ? (
                <p className="px-4 py-4 text-center text-[12.5px] text-[var(--color-fg-muted)]">
                  אין סטטוסים מוגדרים
                </p>
              ) : (
                stages.map((s) => (
                  <StageVisibilityRow
                    key={s.key}
                    label={s.label}
                    visible={!hidden.has(s.key)}
                    onToggle={() => onToggle(s.key)}
                  />
                ))
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/**
 * Single row inside the stage-visibility menu. Matches the layout of
 * `SortableColumnRow` minus the drag handle (stage order is governed
 * by the pipeline-settings dialog, not by this toggle).
 */
function StageVisibilityRow({
  label,
  visible,
  onToggle,
}: {
  label: string;
  visible: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-center gap-3 bg-white px-4 py-2.5 text-[14px]">
      <button
        type="button"
        onClick={onToggle}
        aria-label={visible ? "הסתר סטטוס" : "הצג סטטוס"}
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
        className="flex-1 truncate text-right text-[var(--color-fg)]"
      >
        {label}
      </button>
    </div>
  );
}

function GroupMenuButton({
  open,
  onOpenChange,
  value,
  options,
  onChange,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  /** The group key in effect on this board (`null` = ungrouped). */
  value: PipelineColKey | null;
  /** Spec 8 §23 — the active board's groupable columns. */
  options: { key: string; label: string }[];
  onChange: (k: PipelineGroupKey) => void;
}) {
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState<{
    top: number;
    left: number;
  } | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    // Clamp so the 240px menu stays on-screen on a 375px phone.
    if (rect)
      setCoords({
        top: rect.bottom + 6,
        left: Math.max(8, Math.min(rect.left, window.innerWidth - 248)),
      });
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      onOpenChange(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onOpenChange]);

  const active = value !== null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        aria-pressed={active}
        className={[
          "inline-flex items-center gap-2 px-2 text-[13px] font-medium transition-colors",
          open || active
            ? "text-[var(--color-primary-strong)]"
            : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
        ].join(" ")}
      >
        <LayersIcon size={16} />
        <span>סדר לפי עמודה</span>
        {active && (
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-primary)]"
          />
        )}
      </button>
      {open && coords &&
        createPortal(
          <div
            ref={menuRef}
            dir="rtl"
            role="dialog"
            style={{ top: coords.top, left: coords.left }}
            className="scrollbar-modern fixed z-[85] max-h-[min(70vh,480px)] w-[240px] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            {/* Spec 8 §23 — the same GroupPanel every other module uses. */}
            <GroupPanel
              options={options}
              value={value}
              onChange={(k) => onChange((k ?? "none") as PipelineGroupKey)}
              onClose={() => onOpenChange(false)}
            />
          </div>,
          document.body,
        )}
    </>
  );
}

function CheckTinyGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function SortDirAscGlyph() {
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
      <path d="M7 20V4M3 8l4-4 4 4M15 7h6M15 12h4M15 17h2" />
    </svg>
  );
}

function SortDirDescGlyph() {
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
      <path d="M7 4v16M3 16l4 4 4-4M15 7h2M15 12h4M15 17h6" />
    </svg>
  );
}

// Same shape, stroke, and viewBox as the SortArrowsGlyph in ContactsView /
// TasksView / DocumentsView — copied verbatim so the four table modules
// render an identical sort indicator. Active asc/desc shows a single bold
// arrow; idle shows the stacked double-arrow.
function PipelineSortArrowsGlyph({
  dir,
}: {
  dir: "asc" | "desc" | null;
}) {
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

/** The shared "סינונים מתקדמים" popover, as on every other table screen.
 *  This wrapper only derives the board-specific column definitions. */
function FilterButton({
  state,
  pipeline,
  tree,
  currentUserName,
  onAddCondition,
  onAddGroup,
  onUpdateCondition,
  onUpdateGroupLogic,
  onRemoveNode,
  onClear,
}: {
  state: AdvancedFiltersState;
  pipeline: Pipeline | null;
  tree: FilterTree<PipelineColKey>;
  currentUserName: string;
  onAddCondition: (groupId: string, column: PipelineColKey) => void;
  onAddGroup: (groupId: string) => void;
  onUpdateCondition: (
    conditionId: string,
    patch: Partial<FilterConditionT<PipelineColKey>>,
  ) => void;
  onUpdateGroupLogic: (groupId: string, logic: "AND" | "OR") => void;
  onRemoveNode: (nodeId: string) => void;
  onClear: () => void;
}) {
  const conditionCount = countConditions(tree);
  const columnDefs: FilterColumnDef<PipelineColKey>[] = [
    ...PIPELINE_COLUMNS.map<FilterColumnDef<PipelineColKey>>((c) => ({
      value: c.key,
      label: c.label,
      type: pipelineColumnType(c.key, pipeline),
      options:
        c.key === "stage"
          ? (pipeline?.stages ?? []).map((s) => ({
              value: s.key,
              label: s.label,
            }))
          : c.key === "priority"
            ? PIPELINE_PRIORITIES.map((p) => ({ value: p, label: p }))
            : undefined,
    })),
    ...((pipeline?.fieldDefs ?? []).map<FilterColumnDef<PipelineColKey>>(
      (d) => ({
        value: `dyn:${d.key}` as PipelineColKey,
        label: d.label,
        type: pipelineColumnType(`dyn:${d.key}`, pipeline),
        options:
          d.type === "dropdown" || d.type === "multi"
            ? (d.options ?? []).map((o) => ({ value: o, label: o }))
            : undefined,
      }),
    )),
  ];

  return (
    <AdvancedFiltersButton state={state} count={conditionCount}>
      {/* All filter UI lives in the shared FilterChainPanel — operator
          catalog per column type, range / multi / dynamic-date value
          editors, and recursive AND/OR groups. */}
      <FilterChainPanel<PipelineColKey>
        tree={tree}
        columnDefs={columnDefs}
        currentUserName={currentUserName}
        onAddCondition={(gid, col) => onAddCondition(gid, col as PipelineColKey)}
        onAddGroup={onAddGroup}
        onUpdateCondition={onUpdateCondition}
        onUpdateGroupLogic={onUpdateGroupLogic}
        onRemoveNode={onRemoveNode}
        onClear={onClear}
      />
    </AdvancedFiltersButton>
  );
}

function PipelinePicker({
  pipelines,
  activeId,
  open,
  onToggle,
  onClose,
  onPick,
  onEdit,
  onAdd,
}: {
  pipelines: Pipeline[];
  activeId: string;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onPick: (id: string) => void;
  onEdit: (p: Pipeline) => void;
  onAdd: () => void;
}) {
  // Creating / configuring pipelines is an architecture change.
  const pickerCanEdit = useCanEdit("pipeline");
  const { isOwner, system } = usePermissions();
  const canConfigure = pickerCanEdit && (isOwner || system.architectureChanges);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState<{
    top: number;
    right: number;
  } | null>(null);

  React.useEffect(() => {
    if (!open) {
       
      setCoords(null);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      setCoords({
        top: rect.bottom + 6,
        right: window.innerWidth - rect.right,
      });
    }
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      // Clicks inside the trigger OR the portaled menu must NOT close the
      // dropdown — otherwise mousedown fires first and tears the menu down
      // before the click reaches the rows (onEdit / onAdd never run).
      if (triggerRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const active = pipelines.find((p) => p.id === activeId);

  return (
    <>
      {/* Pipeline pill — bg-soft rounded pill with the pencil affordance on
          the RTL-end (physical left) inside, separated by a thin divider. */}
      <button
        ref={triggerRef}
        type="button"
        onClick={onToggle}
        className="inline-flex h-9 items-center gap-3 rounded-full bg-[var(--color-bg-soft)] pl-2 pr-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]/80"
      >
        <span className="flex items-center gap-2">
          <span className="text-[var(--color-fg-muted)]">פרויקט:</span>
          <span className="font-bold text-[var(--color-fg)]">
            {active?.name ?? "—"}
          </span>
        </span>
        <span
          aria-hidden="true"
          className="h-5 w-px bg-[var(--color-border)]"
        />
        <span className="grid h-6 w-6 place-items-center rounded-full text-[var(--color-fg-subtle)] transition-colors hover:bg-white hover:text-[var(--color-fg)]">
          <PencilTinyGlyphInline />
        </span>
      </button>

      {open && coords &&
        createPortal(
          <div
            ref={menuRef}
            dir="rtl"
            style={{ top: coords.top, right: coords.right }}
            className="fixed z-[80] w-[260px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl bg-white p-2 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            {pipelines.map((p) => {
              const isActive = p.id === activeId;
              return (
                <div
                  key={p.id}
                  className={[
                    "flex items-center justify-between gap-2 rounded-xl px-2 py-2 text-[14px] transition-colors hover:bg-[var(--color-bg-soft)]",
                    isActive ? "font-bold text-[var(--color-fg)]" : "",
                  ].join(" ")}
                >
                  <button
                    type="button"
                    onClick={() => onPick(p.id)}
                    className="min-w-0 flex-1 truncate text-right font-bold text-[var(--color-fg)]"
                  >
                    {p.name}
                  </button>
                  {canConfigure && (
                    <button
                      type="button"
                      onClick={() => onEdit(p)}
                      aria-label="ערוך פרויקט"
                      className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)] transition-colors hover:border-[var(--color-border)] hover:text-[var(--color-fg)]"
                    >
                      <PencilTinyGlyph />
                    </button>
                  )}
                </div>
              );
            })}
            {canConfigure && (
              <button
                type="button"
                onClick={onAdd}
                className="mt-2 flex w-full items-center justify-center gap-1 rounded-full border border-dashed border-[var(--color-border)] py-2.5 text-[13px] font-semibold text-[var(--color-fg)] transition-colors hover:border-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]"
              >
                <span className="text-[14px] leading-none">+</span>
                <span>הוסף פרויקט אחר</span>
              </button>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

/* -------------------------------------------------------------------------
 * Kanban board — one column per stage. Cards are draggable across columns.
 * ----------------------------------------------------------------------- */

function KanbanBoard({
  pipeline,
  items,
  hiddenStages,
  segmentScope,
  onOpen,
  onAdd,
  onMove,
  onInlineUpdate,
}: {
  pipeline: Pipeline;
  items: PipelineItem[];
  /** Stage keys the user has hidden via the toolbar's stage-visibility
   *  menu. Hidden stages don't render as columns; cards still exist
   *  inside them and reappear once the stage is unhidden. */
  hiddenStages: Set<string>;
  /** The active tab's system segment, or null for a custom segment.
   *  Lifecycle segments scope the board to their own columns; custom
   *  segments are arbitrary saved filters and keep every column. */
  segmentScope: SystemSegmentKey | null;
  onOpen: (item: PipelineItem) => void;
  onAdd: (stageKey: string) => void;
  onMove: (itemId: string, stageKey: string) => void;
  onInlineUpdate: (
    id: string,
    patch: Partial<PipelineItemInput>,
  ) => Promise<PipelineItem | null>;
}) {
  const byStage = React.useMemo(() => {
    const map = new Map<string, PipelineItem[]>();
    for (const s of pipeline.stages) map.set(s.key, []);
    for (const it of items) {
      const arr = map.get(it.stageKey);
      if (arr) arr.push(it);
    }
    return map;
  }, [pipeline.stages, items]);

  // Columns the active segment can actually contain. Rendering every column
  // under a terminal segment produced a board of empty columns: the cards were
  // filtered out but their columns stayed, so it read as missing data rather
  // than an applied filter.
  const visibleStages = React.useMemo(
    () =>
      pipeline.stages.filter(
        (s) =>
          !hiddenStages.has(s.key) &&
          (segmentScope === null || stageMatchesSystemSegment(segmentScope, s)),
      ),
    [pipeline.stages, hiddenStages, segmentScope],
  );

  return (
    <div className="scrollbar-modern h-full overflow-x-auto overflow-y-hidden bg-[var(--color-bg-soft)]/40">
      <div className="flex h-full gap-6 px-4 py-6 sm:px-8">
        {/* Spec 8 §10 — plain status columns in their configured order. The
            category banners that used to group them are gone: users work
            with one concept, the status. */}
        <div className="flex h-full min-h-0 shrink-0 gap-4">
          {visibleStages.map((stage) => (
            <KanbanColumn
              key={stage.key}
              stage={stage}
              pipeline={pipeline}
              items={byStage.get(stage.key) ?? []}
              onOpen={onOpen}
              onAdd={() => onAdd(stage.key)}
              onDrop={(itemId) => onMove(itemId, stage.key)}
              onInlineUpdate={onInlineUpdate}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function KanbanColumn({
  stage,
  pipeline,
  items,
  onOpen,
  onAdd,
  onDrop,
  onInlineUpdate,
}: {
  stage: PipelineStage;
  pipeline: Pipeline;
  items: PipelineItem[];
  onOpen: (item: PipelineItem) => void;
  onAdd: () => void;
  onDrop: (itemId: string) => void;
  onInlineUpdate: (
    id: string,
    patch: Partial<PipelineItemInput>,
  ) => Promise<PipelineItem | null>;
}) {
  const canEdit = useCanEdit("pipeline");
  const [over, setOver] = React.useState(false);
  // Empty columns start collapsed so the board leads with the ones holding
  // work. A row of full-width empty columns pushes the populated ones off
  // screen, which is how a project in a later stage becomes invisible.
  //
  // `null` means "follow the count"; once the user collapses or expands a
  // column by hand their choice sticks. Dropping a card into a collapsed
  // column re-expands it, because the count changes and no override is set.
  const [collapseOverride, setCollapseOverride] = React.useState<
    boolean | null
  >(null);
  const collapsed = collapseOverride ?? items.length === 0;
  const setCollapsed = (next: boolean) => setCollapseOverride(next);
  // Spec 8 §21 — a big column mounts its cards a step at a time.
  const { limit: cardLimit, showMore: showMoreCards } = useIncrementalRows(
    stage.key,
    KANBAN_WINDOW_STEP,
  );
  const total = items.reduce((sum, it) => sum + (it.valueAmount ?? 0), 0);

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const id = e.dataTransfer.getData("text/pipeline-item");
        if (id) onDrop(id);
      }}
      className={[
        "flex shrink-0 flex-col rounded-2xl bg-white p-3 ring-1 transition-[width,box-shadow,ring]",
        collapsed ? "w-[64px] gap-4" : "w-[300px] gap-3",
        over
          ? "ring-2 ring-[var(--color-primary)]"
          : "ring-[var(--color-border-soft)]",
      ].join(" ")}
    >
      {collapsed ? (
        /* Collapsed column — expand-arrows on top, then a vertical
            badge+label pair: count above, label below, both the same
            narrow width (w-8) and touching (no gap). The label uses
            `writing-mode: vertical-rl` so the Hebrew label reads
            top-to-bottom with each character rotated 90° CW. */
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
          {/* Badge + label as two separate elements; the badge stays at a
              fixed y position (top of the stack) so it aligns horizontally
              across all collapsed columns regardless of label length. The
              label below uses writing-mode so its layout box is naturally
              tall — no transform tricks, no overlap. */}
          <div className="flex w-7 flex-col items-stretch">
            <span
              className="grid h-7 place-items-center rounded-full text-[12px] font-bold"
              style={{
                backgroundColor: stageColor(stage) + "33",
                color: "#0F1115",
              }}
            >
              {items.length}
            </span>
            <span
              className="inline-flex items-center justify-center rounded-full px-1 py-2.5 text-[12px] font-semibold"
              style={{
                backgroundColor: stageColor(stage) + "33",
                color: "#0F1115",
                writingMode: "vertical-rl",
                textOrientation: "mixed",
              }}
            >
              {stage.label}
            </span>
          </div>
        </div>
      ) : (
        <>
          {/* Header — pill pair on the RTL-start (label right, badge left,
              touching with no gap); the price sits next to the
              collapse-arrows on the RTL-end so they cluster together. */}
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="inline-flex items-center">
              <span
                className="inline-flex h-7 items-center rounded-full px-3 text-[12px] font-semibold"
                style={{
                  backgroundColor: stageColor(stage) + "33",
                  color: "#0F1115",
                }}
              >
                {stage.label}
              </span>
              <span
                className="grid h-7 min-w-7 place-items-center rounded-full px-2 text-[12px] font-bold"
                style={{
                  backgroundColor: stageColor(stage) + "33",
                  color: "#0F1115",
                }}
              >
                {items.length}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[12px] font-bold tabular-nums text-[var(--color-fg-muted)]">
                {fmtMoney(total)}
              </span>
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
          </div>

          <div className="scrollbar-modern flex flex-1 min-h-0 flex-col gap-3 overflow-y-auto px-1 pb-1">
            {items.slice(0, cardLimit).map((it) => (
              <KanbanCard
                key={it.id}
                item={it}
                stage={stage}
                pipeline={pipeline}
                onOpen={() => onOpen(it)}
                onInlineUpdate={onInlineUpdate}
              />
            ))}
            {items.length > cardLimit && (
              <MoreCardsButton
                hidden={items.length - cardLimit}
                onMore={showMoreCards}
              />
            )}
            {/* Add-opportunity affordance — always rendered, regardless of
                whether the column has cards. When the column is empty it
                grows vertically with a friendly "+ icon + label" stack so
                it doubles as the empty-state placeholder. When the column
                has cards, it appears as a compact pill below the last card
                so the user can keep adding without scrolling back to the
                header. */}
            {canEdit && (
              <button
                type="button"
                onClick={onAdd}
                className={[
                  "group/empty flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--color-border)] text-[12px] text-[var(--color-fg-subtle)] transition-colors hover:border-[var(--color-primary)] hover:bg-[var(--color-primary-bg)] hover:text-[var(--color-primary-strong)]",
                  items.length === 0 ? "flex-col py-6" : "py-2.5",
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
                <span className="font-medium">הוסף פרויקט</span>
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function KanbanCard({
  item,
  stage,
  pipeline,
  onOpen,
  onInlineUpdate,
}: {
  item: PipelineItem;
  stage: PipelineStage;
  pipeline: Pipeline;
  onOpen: () => void;
  onInlineUpdate: (
    id: string,
    patch: Partial<PipelineItemInput>,
  ) => Promise<PipelineItem | null>;
}) {
  // Track whether the most recent pointer cycle was a drag — used to suppress
  // the click that would otherwise fire on mouseup after a drop and re-open
  // the drawer we just dragged a card out of.
  const draggedRef = React.useRef(false);
  const isOverdue =
    item.followUpAt &&
    new Date(item.followUpAt.split("T")[0]) <
      new Date(new Date().toISOString().slice(0, 10));
  return (
    <article
      draggable
      onDragStart={(e) => {
        draggedRef.current = true;
        e.dataTransfer.setData("text/pipeline-item", item.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onDragEnd={() => {
        // Reset on the next tick so the synthesized click that follows mouseup
        // still sees draggedRef=true and bails.
        window.setTimeout(() => {
          draggedRef.current = false;
        }, 0);
      }}
      onClick={() => {
        if (draggedRef.current) return;
        onOpen();
      }}
      className="cursor-grab rounded-2xl border border-[var(--color-border-soft)] bg-white p-3 shadow-[0_1px_2px_rgba(15,17,21,0.04)] transition-shadow hover:shadow-[0_4px_12px_rgba(15,17,21,0.08)] active:cursor-grabbing"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-bg-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--color-fg-muted)]"
        >
          <span
            className="grid h-4 w-4 place-items-center rounded-full text-[9px] font-bold text-white"
            style={{ backgroundColor: stageColor(stage) }}
          >
            {avatarInitials(item.assignee || "·")[0]}
          </span>
          #{item.id.slice(0, 4)}
        </span>
        <h4 className="line-clamp-2 flex-1 text-right text-[14px] font-bold text-[var(--color-fg)]">
          {item.title || "—"}
        </h4>
      </div>

      {/* Spec 5.3 — the legacy separate "status" pill is removed. The
          kanban column itself IS the status. */}

      <CardRow icon={<PersonGlyph />} label="איש קשר">
        {item.contactName ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-bg-soft)] px-2.5 py-0.5">
            <span
              className={[
                "grid h-5 w-5 place-items-center rounded-full text-[9px] font-bold",
                avatarTheme(item.contactName),
              ].join(" ")}
            >
              {avatarInitials(item.contactName)}
            </span>
            <span className="line-clamp-1">{item.contactName}</span>
          </span>
        ) : (
          "—"
        )}
      </CardRow>
      <CardRow icon={<MoneyGlyph />} label="שווי">
        {item.valueAmount != null ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#D1FADF]/60 px-2.5 py-0.5 text-[12px] font-bold text-[#027A48]">
            {fmtMoney(item.valueAmount)}
          </span>
        ) : (
          "—"
        )}
      </CardRow>
      <CardRow icon={<PersonGlyph />} label="מטפל">
        {item.assignee || <span className="text-[var(--color-fg-subtle)]">—</span>}
      </CardRow>
      {/* Priority — added per spec 5.4 ("Display: …, Priority"). The
          pill colour-codes by tier (Critical / High / Medium / Low)
          so the lane scans quickly when sorted by stage. */}
      <CardRow icon={<SourceGlyph />} label="דחיפות">
        <PriorityChip priority={item.priority} />
      </CardRow>
      <CardRow icon={<SourceGlyph />} label="מקור">
        {item.source || <span className="text-[var(--color-fg-subtle)]">—</span>}
      </CardRow>
      <CardRow icon={<PhoneTinyGlyph />} label="טלפון">
        {item.contactPhone ? (
          <span dir="ltr" className="font-medium">
            {item.contactPhone}
          </span>
        ) : (
          <span className="text-[var(--color-fg-subtle)]">—</span>
        )}
      </CardRow>

      <div className="mt-3 flex items-center justify-between border-t border-[var(--color-border-soft)] pt-2 text-[11px]">
        <span className="text-[var(--color-fg-muted)]">
          עודכן {fmtDate(item.lastStageChangeAt)}
        </span>
        {item.followUpAt && (
          <span
            className={[
              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium",
              isOverdue
                ? "bg-[#FFE4EC] text-[#C81E4E]"
                : "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]",
            ].join(" ")}
          >
            <ClockTinyGlyph />
            פולו-אפ: {fmtDateWithTime(item.followUpAt)}
          </span>
        )}
      </div>
    </article>
  );
}

function CardRow({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-1 text-[12px]">
      <span className="flex items-center gap-1.5 text-[var(--color-fg-muted)]">
        <span className="text-[var(--color-fg-subtle)]">{icon}</span>
        {label}
      </span>
      <span className="text-right text-[var(--color-fg)]">{children}</span>
    </div>
  );
}

/** Coloured priority pill for the Process card. Each tier reuses the
 *  same palette the new-task dialog uses so the cross-module
 *  priorities read as one visual system. */
const PROCESS_PRIORITY_PALETTE: Record<
  PipelineItemPriority,
  { bg: string; fg: string; dot: string }
> = {
  קריטית: { bg: "#FEE2E2", fg: "#991B1B", dot: "#DC2626" },
  גבוהה: { bg: "#FFE4EC", fg: "#C81E4E", dot: "#F0357E" },
  בינונית: { bg: "#FFF0E0", fg: "#0F1115", dot: "#F59E0B" },
  נמוכה: { bg: "#EEF0FF", fg: "#475467", dot: "#8B9BFF" },
};

function PriorityChip({ priority }: { priority: PipelineItemPriority }) {
  const c = PROCESS_PRIORITY_PALETTE[priority];
  if (!c) {
    return <span className="text-[var(--color-fg-subtle)]">—</span>;
  }
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold"
      style={{ backgroundColor: c.bg, color: c.fg }}
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: c.dot }}
      />
      {priority}
    </span>
  );
}

/* -------------------------------------------------------------------------
 * List view — spreadsheet-style table (mirrors Tasks/Contacts).
 * ----------------------------------------------------------------------- */

type ListGroup = { key: string; label: string; rows: PipelineItem[] };

type CellEdit = {
  editingCell: { id: string; col: string } | null;
  start: (item: PipelineItem, col: PipelineColKey) => void;
  commit: (item: PipelineItem, col: PipelineColKey, raw: string) => void;
  cancel: () => void;
};

function ListBoard({
  pipeline,
  groups,
  hiddenCols,
  columnOrder,
  widthOf,
  onColResize,
  onAutoFitColumn,
  tableRef,
  cellEdit,
  linkableContacts,
  wrapText,
  sortKey,
  sortDir,
  onCycleSort,
  onOpen,
  onAdd,
  onInlineUpdate,
  windowKey,
}: {
  pipeline: Pipeline;
  groups: ListGroup[];
  /** Spec 8 §21 — changes whenever the list's search / filters / sort /
   *  grouping / board change, so the row window starts over. */
  windowKey: string;
  hiddenCols: Set<string>;
  columnOrder: PipelineColKey[];
  widthOf: (key: PipelineColKey) => number;
  onColResize: (key: PipelineColKey, e: React.PointerEvent) => void;
  onAutoFitColumn: (key: PipelineColKey) => void;
  tableRef: React.RefObject<HTMLTableElement | null>;
  cellEdit: CellEdit;
  linkableContacts: Contact[];
  wrapText: boolean;
  sortKey: string;
  sortDir: SortDirection;
  onCycleSort: (key: string) => void;
  onOpen: (i: PipelineItem) => void;
  onAdd: () => void;
  onInlineUpdate: (
    id: string,
    patch: Partial<PipelineItemInput>,
  ) => Promise<PipelineItem | null>;
}) {
  const canEdit = useCanEdit("pipeline");
  const EMPTY = 14;
  // Spec 8 §21 — mount rows a window at a time (lib/incremental-rows).
  const { limit: rowLimit, showMore: showMoreRows } =
    useIncrementalRows(windowKey);

  // Pull built-in cols (kept in order) AND append any dyn:* fields defined on
  // the pipeline. Persisted columnOrder takes precedence; new defs land at the
  // end.
  const allKeys: PipelineColKey[] = React.useMemo(() => {
    const ordered = columnOrder.filter((k) =>
      PIPELINE_COLUMNS.some((c) => c.key === k),
    );
    const missing = PIPELINE_COLUMNS.map((c) => c.key).filter(
      (k) => !ordered.includes(k),
    );
    const dynKeys = pipeline.fieldDefs.map(
      (f) => `dyn:${f.key}` as PipelineColKey,
    );
    return [...ordered, ...missing, ...dynKeys];
  }, [columnOrder, pipeline.fieldDefs]);

  const visibleKeys = allKeys.filter((k) => !hiddenCols.has(k));

  const colHeaderLabel = (k: PipelineColKey): string => {
    if (k.startsWith("dyn:")) {
      const dk = k.slice(4);
      const f = pipeline.fieldDefs.find((d) => d.key === dk);
      return f ? dynamicColLabel(f) : dk;
    }
    return PIPELINE_COLUMNS.find((c) => c.key === k)?.label ?? k;
  };

  const totalRows = groups.reduce((sum, g) => sum + g.rows.length, 0);
  const rowsTruncated = totalRows > rowLimit;

  return (
    <div
      className="scrollbar-modern h-full overflow-auto"
      onScroll={(e) => {
        if (!rowsTruncated) return;
        const el = e.currentTarget;
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 280) {
          showMoreRows();
        }
      }}
    >
      <table
        ref={tableRef}
        // See TasksView for full rationale: opting the table out of
        // browser auto-translation prevents the React `removeChild`
        // error caused by translate-inserted <font> wrappers around
        // text nodes when rows re-render.
        translate="no"
        className={[
          "cv-grid border-collapse text-right",
          wrapText ? "cv-grid--wrap" : "",
        ].join(" ")}
        style={{
          width:
            48 + visibleKeys.reduce((sum, k) => sum + widthOf(k), 0),
        }}
      >
        <colgroup>
          <col style={{ width: 48 }} />
          {visibleKeys.map((k) => (
            <col key={k} style={{ width: widthOf(k) }} />
          ))}
        </colgroup>
        <thead className="sticky top-0 z-10">
          <tr className="text-[13px] font-semibold text-[var(--color-fg)]">
            <Th className="w-12 text-center">#</Th>
            {visibleKeys.map((k) => {
              const sorted = sortKey === k;
              return (
                <Th
                  key={k}
                  colKey={k}
                  onResize={(e) => onColResize(k, e)}
                  onAutoFit={() => onAutoFitColumn(k)}
                >
                  <button
                    type="button"
                    onClick={() => onCycleSort(k)}
                    className="group/th flex w-full items-center justify-between gap-2"
                  >
                    <span className="min-w-0 truncate">
                      {colHeaderLabel(k)}
                    </span>
                    <span
                      aria-hidden="true"
                      className={[
                        "grid h-5 w-5 shrink-0 place-items-center rounded-full transition-all",
                        sorted
                          ? "bg-[var(--color-primary)] text-white opacity-100"
                          : "text-[var(--color-fg-subtle)] opacity-0 group-hover/th:opacity-100",
                      ].join(" ")}
                    >
                      <PipelineSortArrowsGlyph
                        dir={sorted ? sortDir : null}
                      />
                    </span>
                  </button>
                </Th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {windowGroups(groups, rowLimit).map(({ group: g, rows }, gi) => (
            <React.Fragment key={g.key || `g-${gi}`}>
              {g.label && (
                <tr className="bg-[var(--color-bg-soft)]/60 text-[12px] font-semibold text-[var(--color-fg-muted)]">
                  <Td className="text-center">·</Td>
                  <Td colSpan={visibleKeys.length}>
                    <span className="inline-flex items-center gap-2">
                      <span>{g.label}</span>
                      <span className="rounded-full bg-white px-2 py-0.5 text-[11px] text-[var(--color-fg)]">
                        {g.rows.length}
                      </span>
                    </span>
                  </Td>
                </tr>
              )}
              {rows.map((it, idx) => (
                <tr
                  key={it.id}
                  className="text-[14px] transition-colors hover:bg-[var(--color-bg-soft)]/60"
                >
                  <Td className="text-center text-[var(--color-fg-subtle)]">
                    {idx + 1}
                  </Td>
                  {visibleKeys.map((k) => (
                    <ListBodyCell
                      key={k}
                      colKey={k}
                      item={it}
                      pipeline={pipeline}
                      cellEdit={cellEdit}
                      linkableContacts={linkableContacts}
                      onOpen={() => onOpen(it)}
                      onInlineUpdate={onInlineUpdate}
                    />
                  ))}
                </tr>
              ))}
            </React.Fragment>
          ))}
          {rowsTruncated && (
            <MoreRowsRow
              colSpan={visibleKeys.length + 1}
              shown={rowLimit}
              total={totalRows}
              onMore={showMoreRows}
            />
          )}
          {canEdit && (
            <tr
              onClick={onAdd}
              className="cursor-pointer text-[14px] transition-colors hover:bg-[var(--color-bg-soft)]/60"
            >
              <Td className="text-center text-[var(--color-fg-subtle)]">
                {totalRows + 1}
              </Td>
              {visibleKeys.map((k, i) => (
                <Td
                  key={k}
                  className={i === 0 ? "text-[var(--color-fg-subtle)]" : ""}
                >
                  {i === 0 ? "הוסף פרויקט חדש…" : null}
                </Td>
              ))}
            </tr>
          )}
          {!rowsTruncated &&
            Array.from({ length: EMPTY }).map((_, i) => (
            <tr
              key={`empty-${i}`}
              className="text-[14px] transition-colors hover:bg-[var(--color-bg-soft)]/60"
            >
              <Td className="text-center text-[var(--color-fg-subtle)]">
                {totalRows + 2 + i}
              </Td>
              {visibleKeys.map((k) => (
                <Td key={k} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ListBodyCell({
  colKey,
  item,
  pipeline,
  cellEdit,
  linkableContacts,
  onOpen,
  onInlineUpdate,
}: {
  colKey: PipelineColKey;
  item: PipelineItem;
  pipeline: Pipeline;
  cellEdit: CellEdit;
  linkableContacts: Contact[];
  onOpen: () => void;
  onInlineUpdate: (
    id: string,
    patch: Partial<PipelineItemInput>,
  ) => Promise<PipelineItem | null>;
}) {
  // Spec: clicking the name cell opens the drawer. Every OTHER editable cell
  // goes into inline-edit mode on click. Stage + Status keep their own
  // dropdown widgets (they're already inline-editable). Created/Updated stay
  // read-only.
  const isEditing =
    cellEdit.editingCell?.id === item.id &&
    cellEdit.editingCell?.col === colKey;
  const kind = pipelineColEditKind(colKey, pipeline);
  const options = pipelineColEditOptions(colKey, pipeline);

  // Wraps a display node in InlineEditCell when the column is editable.
  const wrap = (display: React.ReactNode, dir?: "ltr" | "rtl") => {
    if (!kind) return display;
    return (
      <InlineEditCell
        editing={isEditing}
        editable={true}
        display={display}
        value={pipelineColEditValue(item, colKey)}
        kind={kind}
        options={options}
        dir={dir}
        onStart={() => cellEdit.start(item, colKey)}
        onCommit={(raw) => cellEdit.commit(item, colKey, raw)}
        onCancel={cellEdit.cancel}
      />
    );
  };

  // Dynamic-field column.
  if (colKey.startsWith("dyn:")) {
    const k = colKey.slice(4);
    const v = item.customFields?.[k];
    let display: string;
    if (v == null) display = "—";
    else if (Array.isArray(v)) display = v.join(", ");
    else if (typeof v === "boolean") display = v ? "כן" : "לא";
    else display = String(v);
    return (
      <Td>
        {wrap(
          <span className="line-clamp-1 text-[var(--color-fg)]">{display}</span>,
        )}
      </Td>
    );
  }

  switch (colKey) {
    case "title":
      return (
        <Td className="group p-0 font-bold text-[var(--color-fg)]">
          {/* Whole-cell click area + hover-only "open" affordance on
              the visual left. `group` on the Td triggers the
              indicator's hover-visibility — same pattern as Contacts
              / Tasks / Documents. */}
          <button
            type="button"
            onClick={onOpen}
            className="flex h-full w-full items-center justify-between gap-2 px-4 text-right hover:underline"
          >
            <span className="min-w-0 truncate">
              {item.title || "—"}
            </span>
            <OpenItemIndicator />
          </button>
        </Td>
      );
    case "stage":
      return (
        <Td>
          <InlineStagePill
            stages={pipeline.stages}
            value={item.stageKey}
            onChange={(s) => onInlineUpdate(item.id, { stageKey: s })}
          />
        </Td>
      );
    // Spec 5.3 — `case "status":` was removed. The kanban-stage cell
    // (case "stage" above) is the only status surface now.
    case "contact":
      return (
        <Td>
          <InlineContactCell
            item={item}
            contacts={linkableContacts}
            onChange={(c) =>
              onInlineUpdate(item.id, {
                contactId: c?.id ?? null,
                contactName: c?.fullName ?? "",
                contactPhone: c?.phone ?? "",
                contactEmail: c?.email ?? "",
              })
            }
          />
        </Td>
      );
    case "value":
      return (
        <Td className="text-center">
          {wrap(
            item.valueAmount != null ? (
              <span className="inline-flex items-center rounded-full bg-[#D1FADF]/60 px-2.5 py-0.5 text-[12px] font-bold text-[#027A48]">
                {fmtMoney(item.valueAmount)}
              </span>
            ) : (
              <span className="text-[var(--color-fg-subtle)]">—</span>
            ),
          )}
        </Td>
      );
    case "assignee":
      return <Td>{wrap(item.assignee || "—")}</Td>;
    case "priority":
      return (
        <Td className="text-center">
          <InlinePriorityPill
            value={item.priority}
            onChange={(p) => onInlineUpdate(item.id, { priority: p })}
          />
        </Td>
      );
    case "source":
      return <Td>{wrap(item.source || "—")}</Td>;
    case "followUpAt":
      return (
        <Td className="text-center" dir="ltr">
          {wrap(fmtDateWithTime(item.followUpAt), "ltr")}
        </Td>
      );
    case "deadline":
      return (
        <Td className="text-center" dir="ltr">
          {wrap(fmtDateWithTime(item.deadline), "ltr")}
        </Td>
      );
    case "reminderAt":
      return (
        <Td className="text-center" dir="ltr">
          {wrap(fmtDateWithTime(item.reminderAt), "ltr")}
        </Td>
      );
    case "lastStageChangeAt":
      return (
        <Td className="text-center" dir="ltr">
          {fmtDate(item.lastStageChangeAt)}
        </Td>
      );
    case "description":
      return (
        <Td>
          {wrap(
            <span className="line-clamp-1 text-[var(--color-fg-muted)]">
              {item.description || "—"}
            </span>,
          )}
        </Td>
      );
    case "createdAt":
      return (
        <Td className="text-center" dir="ltr">
          {fmtDate(item.createdAt)}
        </Td>
      );
  }
  return <Td>—</Td>;
}

/** Inline-editable status pill — opens a small portaled menu of statuses
 *  defined on the pipeline. */
/** Inline contact picker for the list-view cell. Click → portaled menu with
 *  search input + avatar/name/phone rows (mirrors the rich picker used by the
 *  drawer and the new-item dialog). Selecting a contact, clearing it, or
 *  closing the menu all flow through `onChange`. */
function InlineContactCell({
  item,
  contacts,
  onChange,
}: {
  item: PipelineItem;
  contacts: Contact[];
  onChange: (c: Contact | null) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [hover, setHover] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const [hoverCoords, setHoverCoords] = React.useState<{
    top: number;
    right: number;
  } | null>(null);

  // Resolve the live contact behind the snapshot so the hover-card can show
  // up-to-date phone / email / company (the item only stores a name/phone/
  // email snapshot taken when the contact was linked).
  const linked = item.contactId
    ? contacts.find((c) => c.id === item.contactId) ?? null
    : null;
  const hoverPhone = linked?.phone || item.contactPhone;
  const hoverEmail = linked?.email || item.contactEmail;
  const hoverCompany = linked?.company ?? "";

  const openMenu = () => {
    // Spec 8 §21 — on this screen the contact list loads on first use.
    void lazyContacts.load();
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      setCoords({
        top: rect.bottom + 6,
        left: rect.left,
        width: Math.max(rect.width, 260),
      });
    }
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !menuRef.current?.contains(t)) {
        setOpen(false);
        setSearch("");
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setSearch("");
      }
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const filtered = contacts
    .filter((c) => {
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.company.toLowerCase().includes(q) ||
        c.phone.includes(q) ||
        c.email.toLowerCase().includes(q)
      );
    })
    .slice(0, 30);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? setOpen(false) : openMenu())}
        onMouseEnter={() => {
          if (open || !item.contactName) return;
          const rect = triggerRef.current?.getBoundingClientRect();
          if (rect) {
            setHoverCoords({
              top: rect.bottom + 8,
              // RTL: anchor the card to the physical-right edge of the chip
              right: Math.max(8, window.innerWidth - rect.right),
            });
          }
          setHover(true);
        }}
        onMouseLeave={() => setHover(false)}
        aria-expanded={open}
        className={[
          "-mx-1 flex w-full items-center justify-start rounded-[8px] px-1 py-0.5 text-right transition-colors",
          open
            ? "bg-[var(--color-bg-soft)]"
            : "hover:bg-[var(--color-bg-soft)]",
        ].join(" ")}
      >
        {item.contactName ? (
          <span
            className={[
              "inline-flex items-center gap-1.5 rounded-full border bg-white py-0.5 pl-3 pr-1 text-[12px] font-medium transition-colors",
              open
                ? "border-[var(--color-border)]"
                : "border-[var(--color-border-soft)] group-hover:border-[var(--color-border)]",
            ].join(" ")}
          >
            <span
              className={[
                "grid h-5 w-5 place-items-center rounded-full text-[9px] font-bold",
                avatarTheme(item.contactName),
              ].join(" ")}
            >
              {avatarInitials(item.contactName)}
            </span>
            {item.contactName}
          </span>
        ) : (
          <span className="text-[var(--color-fg-subtle)]">—</span>
        )}
      </button>

      {/* Hover preview card — Tasks/Documents style. Suppressed while the
          picker dropdown is open so the two never overlap. */}
      {hover && !open && hoverCoords && item.contactName &&
        createPortal(
          <div
            dir="rtl"
            onMouseEnter={() => setHover(true)}
            onMouseLeave={() => setHover(false)}
            style={{ top: hoverCoords.top, right: hoverCoords.right }}
            className="pointer-events-auto fixed z-[110] w-[280px] max-w-[calc(100vw-2rem)] rounded-2xl bg-white p-4 shadow-[0_12px_32px_rgba(15,17,21,0.18)] ring-1 ring-[var(--color-border-soft)]"
          >
            <div className="flex items-center gap-3">
              <span
                className={[
                  "grid h-10 w-10 shrink-0 place-items-center rounded-full text-[13px] font-bold",
                  avatarTheme(item.contactName),
                ].join(" ")}
              >
                {avatarInitials(item.contactName)}
              </span>
              <div className="min-w-0 flex-1 text-right">
                <p className="truncate text-[14px] font-bold text-[var(--color-fg)]">
                  {item.contactName}
                </p>
                {hoverCompany && (
                  <p className="truncate text-[12px] text-[var(--color-fg-muted)]">
                    לקוח בחברה: {hoverCompany}
                  </p>
                )}
              </div>
            </div>

            {(hoverPhone || hoverEmail) && (
              <div className="mt-3 border-t border-[var(--color-border-soft)] pt-3">
                {hoverPhone && (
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
                    <span
                      dir="ltr"
                      className="font-medium text-[var(--color-fg)]"
                    >
                      {hoverPhone}
                    </span>
                  </div>
                )}
                {hoverEmail && (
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
                      {hoverEmail}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>,
          document.body,
        )}
      {open && coords &&
        createPortal(
          <div
            ref={menuRef}
            dir="rtl"
            role="dialog"
            style={{
              top: coords.top,
              left: coords.left,
              width: coords.width,
            }}
            className="dialog-anim-card fixed z-[120] overflow-hidden rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)]"
          >
            <div className="flex items-center gap-2 border-b border-[var(--color-border-soft)] px-3 py-2">
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="text-[var(--color-fg-subtle)]"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="m21 21-4.3-4.3" />
              </svg>
              <input
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="חיפוש איש קשר / יישות..."
                className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)]"
              />
              {item.contactId && (
                <button
                  type="button"
                  onClick={() => {
                    onChange(null);
                    setOpen(false);
                    setSearch("");
                  }}
                  className="text-[11px] font-medium text-[#FF2056] hover:underline"
                >
                  נקה
                </button>
              )}
            </div>
            <div className="max-h-[260px] overflow-y-auto py-1">
              {filtered.length === 0 && (
                <p className="px-3 py-4 text-center text-[12px] text-[var(--color-fg-muted)]">
                  {/* Spec 8 §21 — the list may still be on its way. */}
                  {contacts.length === 0 && lazyContacts.get() === null
                    ? "טוען אנשי קשר…"
                    : "אין תוצאות"}
                </p>
              )}
              {filtered.map((c) => {
                const active = c.id === item.contactId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      onChange(c);
                      setOpen(false);
                      setSearch("");
                    }}
                    className={[
                      "flex w-full items-center gap-2 px-3 py-2 text-right transition-colors hover:bg-[var(--color-bg-soft)]",
                      active ? "bg-[var(--color-bg-soft)]" : "",
                    ].join(" ")}
                  >
                    <span
                      className={[
                        "grid h-9 w-9 shrink-0 place-items-center rounded-full text-[12px] font-bold text-white",
                        avatarTheme(c.fullName),
                      ].join(" ")}
                    >
                      {avatarInitials(c.fullName)}
                    </span>
                    <span className="min-w-0 flex-1 text-right">
                      <span className="block truncate text-[13px] font-semibold text-[var(--color-fg)]">
                        {c.fullName}
                      </span>
                      {c.phone && (
                        <span
                          dir="ltr"
                          className="block truncate text-right text-[11px] text-[var(--color-fg-muted)]"
                        >
                          {c.phone}
                        </span>
                      )}
                      {c.email && (
                        <span
                          dir="ltr"
                          className="block truncate text-right text-[11px] text-[var(--color-fg-muted)]"
                        >
                          {c.email}
                        </span>
                      )}
                      {!c.phone && !c.email && c.company && (
                        <span className="block truncate text-right text-[11px] text-[var(--color-fg-muted)]">
                          {c.company}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/** Inline-editable stage pill — mirror of `InlineStatusPill` but for the
 *  stage column. Click the pill to open a portaled list of stages; picking
 *  one fires onChange (which the caller wires to handleUpdateItem so the
 *  existing undo-toast path covers it). */
function InlineStagePill({
  stages,
  value,
  onChange,
}: {
  stages: PipelineStage[];
  value: string;
  onChange: (k: string) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState({ top: 0, left: 0 });
  const stage = stages.find((s) => s.key === value) ?? stages[0];

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setCoords({ top: rect.bottom + 6, left: rect.left });
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !menuRef.current?.contains(t))
        setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!stage) return <span className="text-[var(--color-fg-subtle)]">—</span>;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (open) setOpen(false);
          else openMenu();
        }}
        className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold"
        style={{
          backgroundColor: stageColor(stage) + "33",
          color: "#0F1115",
        }}
      >
        {stage.label}
        <svg
          width="10"
          height="10"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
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
            {stages.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => {
                  onChange(s.key);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-[13px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span>{s.label}</span>
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: stageColor(s) }}
                />
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

/** Inline-editable priority pill — same shape as `InlineStatusPill` / `InlineStagePill`.
 *  Trigger uses the existing `PRIORITY_CONFIG` colors, opens a portaled menu
 *  of the three priorities, and commits via `onChange` (which the caller wires
 *  to the standard update path so undo + optimistic update still apply). */
function InlinePriorityPill({
  value,
  onChange,
}: {
  value: PipelineItemPriority;
  onChange: (p: PipelineItemPriority) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState({ top: 0, left: 0 });
  const cfg = PRIORITY_CONFIG[value];

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setCoords({ top: rect.bottom + 6, left: rect.left });
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !menuRef.current?.contains(t))
        setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (open) setOpen(false);
          else openMenu();
        }}
        className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold"
        style={{ backgroundColor: cfg.bg, color: cfg.fg }}
      >
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 rounded-full"
          style={{ backgroundColor: cfg.dot }}
        />
        {value}
        <svg
          width="10"
          height="10"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            dir="rtl"
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-[120] w-[180px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            {PIPELINE_PRIORITIES.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  onChange(p);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-[13px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span>{p}</span>
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: PRIORITY_CONFIG[p].dot }}
                />
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

// Spec 5.3 — `InlineStatusPill` removed. The stage cell carries the
// equivalent UX (`InlineStagePill`).

function colWidth(key: PipelineColKey): number {
  if (key.startsWith("dyn:")) return 160;
  switch (key) {
    case "title":
      return 240;
    case "stage":
      return 160;
    case "contact":
      return 200;
    case "value":
      return 140;
    case "assignee":
      return 140;
    case "priority":
      return 130;
    case "source":
      return 170;
    case "followUpAt":
      return 170;
    case "deadline":
      return 150;
    case "reminderAt":
      return 160;
    case "lastStageChangeAt":
      return 170;
    case "description":
      return 260;
    case "createdAt":
      return 160;
  }
  return 160;
}


/* ---------- Glyphs ---------- */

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
function PersonGlyph() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  );
}
function MoneyGlyph() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="12" y1="2" x2="12" y2="22" />
      <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
    </svg>
  );
}
function SourceGlyph() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12V5h7M5 5l14 14M19 12v7h-7" />
    </svg>
  );
}
function PhoneTinyGlyph() {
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
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.37 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.33 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />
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
function PencilTinyGlyph() {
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
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
    </svg>
  );
}

function PencilTinyGlyphInline() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
    </svg>
  );
}

/** Two diagonal arrows pointing OUT to opposite corners — "expand" gesture
 *  (shown in the collapsed column header). */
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

/** Two diagonal arrows pointing INWARD — "collapse" gesture (shown in the
 *  expanded column header). */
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


