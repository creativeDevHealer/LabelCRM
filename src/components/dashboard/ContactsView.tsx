"use client";

import * as React from "react";
import { LeadSourceConnectDialog } from "@/components/dashboard/LeadSourceConnectDialog";
import { createPortal } from "react-dom";
import {
  LinkedProjectsCell,
  type ProjectOption,
} from "@/components/dashboard/LinkedProjectsCell";
import { updatePipelineItemAction } from "@/app/dashboard/pipeline/actions";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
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
  MailIcon,
  SearchIcon,
  SpinnerIcon,
} from "@/components/icons";
import { DatePicker } from "@/components/ui/DatePicker";
import { BulkActionBar } from "@/components/ui/BulkActionBar";
import { Toast, Toaster, useToast } from "@/components/ui/Toast";
import type {
  Contact,
  ContactType,
  ContactStatus,
  ContactInput,
  ContactEditPatch,
  CustomFieldValue,
  ContactUtm,
} from "@/lib/db/contact-types";
import {
  CONTACT_TYPES,
  CONTACT_CORE_COLUMNS,
  CONTACT_EXTENDED_COLUMNS,
  CONTACT_UTM_COLUMNS,
  CONTACT_FORM_FIELD_COLUMNS,
  CONTACT_FORM_FIELD_KEYS,
  CONTACT_DEFAULT_COLUMN_ORDER,
  CONTACT_TABLE_COLUMN_LABELS,
  CONTACT_BIRTHDAY_COLUMN,
  EMPTY_EXTENDED,
  EMPTY_UTM,
  contactTypeLabel,
  contactColumnValue,
  contactMatchesTextSearch,
  isContactType,
  importedRowToContactInput,
  isRequiredFieldMissing,
  missingRequiredContactKeys,
  missingRequiredLabels,
  withContactImportAliases,
} from "@/lib/db/contact-types";
import type { Pipeline, PipelineItem } from "@/lib/db/pipeline-types";
import type { ProjectLink } from "@/lib/db/pipelines";
import type { Task } from "@/lib/db/task-types";
import { buildMentionOptions } from "@/lib/task-mentions";
import {
  createContactAction,
  importContactsAction,
  listContactsAction,
  listContactStatusRowsAction,
  updateContactAction,
  deleteContactsAction,
  setContactsStatusAction,
} from "@/app/dashboard/contacts/actions";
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
  buildContactRelationCounts,
  type ContactRelationCounts,
} from "@/lib/contact-relation-counts";
import {
  MoreCardsButton,
  MoreRowsRow,
} from "@/components/dashboard/WindowedListMore";
import { uploadContactDocumentAction } from "@/app/dashboard/contacts/children-actions";
import type { ContactStatusDef } from "@/app/dashboard/contacts/status-actions";
import {
  buildStatusColorMap,
  resolveStatusColors,
  type StatusColors,
} from "@/lib/contact-status-colors";
import { newLeadStatusOrFallback } from "@/lib/contact-status-resolve";
import {
  primeContactStatuses,
  useContactStatuses,
} from "@/lib/use-contact-statuses";
import {
  listContactGroupsAction,
  addContactsToGroupAction,
} from "@/app/dashboard/contacts/group-actions";
import type { ContactGroup } from "@/lib/db/contact-groups-types";
import { ContactStatusConfigDialog } from "@/components/dashboard/ContactStatusConfigDialog";
import { ContactGroupsDialog } from "@/components/dashboard/ContactGroupsDialog";
import { AddToGroupMenu } from "@/components/dashboard/AddToGroupMenu";
import { ContactDrawerPanel } from "@/components/dashboard/ContactDrawerPanel";
import {
  InlineEditCell,
  type EditKind,
  type EditOption,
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
import {
  addConditionToGroup,
  addGroupToGroup,
  countConditions,
  computeAutofitWidth,
  emptyTree,
  fmtDate,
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
import { evaluateFilterTree } from "@/lib/evaluate-filter-chain";
import { useCanEdit, usePermissions } from "@/lib/permissions/PermissionsProvider";
import { useUndoableDelete } from "@/lib/use-delayed-delete";
import { binRemover, restoreFromBin } from "@/lib/recycle-bin/client";
import {
  MOVED_TO_BIN_UNDO_LABEL,
  deletedMessage,
  restoredMessage,
} from "@/lib/recycle-bin/types";
import {
  ALLOWED_ATTACHMENT_ACCEPT,
  validateAttachmentFile,
} from "@/lib/allowed-attachments";
import {
  DrawerResizeHandle,
  useDrawerResize,
} from "@/lib/use-drawer-resize";
import { loadSegments, saveSegments } from "@/lib/segments-storage";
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
import {
  fetchContactsViewPreferences,
  mergeCustomFieldDefs,
  readCachedContactsViewPreferences,
  resolveContactsViewUserId,
  saveContactsViewPreferences,
  type CustomFieldDef,
  type CustomFieldType,
} from "@/lib/contacts-view-prefs";

// Contact / ContactType / ContactStatus / ContactInput are imported from
// the data layer (@/lib/db/contacts) — single source of truth shared with
// the server actions and Supabase row mapping.

// Dev Corrections §6 — statuses are configurable per team (see
// ContactStatusConfigDialog). The colour-resolution order (explicit hex →
// legacy palette → rotating palette → neutral) lives in
// lib/contact-status-colors, shared with the WhatsApp inbox so a status is not
// lime here and grey there.

// Quick-filter tabs + Create Contact type chips share CONTACT_TYPES.
const TABS = ["הכל", ...CONTACT_TYPES.map((o) => o.label)] as const;
type Tab = (typeof TABS)[number];

const TAB_TYPE = Object.fromEntries(
  CONTACT_TYPES.map((o) => [o.label, o.value]),
) as Record<Exclude<Tab, "הכל">, ContactType>;

const TYPE_OPTIONS = CONTACT_TYPES.map((o) => ({
  label: o.label,
  value: o.value,
}));

const BIRTHDAY_COLUMN_KEY = CONTACT_BIRTHDAY_COLUMN.key;

const DEFAULT_COLUMN_ORDER = CONTACT_DEFAULT_COLUMN_ORDER;

/** Hidden by default — available via column picker (matches form extras). */
const DEFAULT_HIDDEN_COLUMNS = new Set([
  "createdAt",
  BIRTHDAY_COLUMN_KEY,
  ...CONTACT_FORM_FIELD_KEYS,
]);

type ViewMode = "table" | "kanban";

const VIEW_STORAGE_KEY = "labelcrm-contact-view";
const SEGMENTS_STORAGE_KEY = "labelcrm-contact-segments";
const COLWIDTHS_STORAGE_KEY = "labelcrm-contact-colwidths";
const WRAP_STORAGE_KEY = "labelcrm-contact-wrap";
const SEGMENTS_COLLAPSED_STORAGE_KEY = "labelcrm-contact-segments-collapsed";

// Per-column default widths (px) for the resizable grid; others fall back.
const DEFAULT_COL_WIDTH: Record<string, number> = {
  fullName: 210,
  company: 180,
  phone: 170,
  email: 220,
  type: 130,
  status: 150,
  linkedProcesses: 180,
  createdAt: 140,
  birthday: 150,
};
const FALLBACK_COL_WIDTH = 170;
const MIN_COL_WIDTH = 64;
const MAX_COL_WIDTH = 640;

// Spec 8 §7 + §23 — "סדר לפי עמודה" options come from the Contacts table's own
// columns (built-ins in table order, then the user's custom fields), classified
// by the shared rule in lib/grouping. Groupable: contact type, status, city and
// the marketing-attribution fields (values many leads share by design), plus
// every date column. Never: name, company, phone, email, address / bank
// details, the unique lead id / landing URL, or the multi-project list.
const CONTACT_GROUP_KIND: Partial<Record<string, GroupColumnKind>> = {
  type: "category",
  status: "category",
  createdAt: "date",
  birthday: "date",
  city: "category",
  utm_platform: "category",
  utm_source: "category",
  utm_medium: "category",
  utm_adset: "category",
  utm_ad: "category",
  utm_creative: "category",
  utm_formName: "category",
};

/** Raw value behind a contact date column (grouping buckets the day). */
function contactDateValue(c: Contact, key: string): unknown {
  if (key === "createdAt") return c.createdAt;
  if (key === "birthday") return c.birthday;
  return c.customFields?.[key];
}

type SavedSegment = {
  name: string;
  filters: FilterTree<string>;
  hiddenCols: string[];
  groupKey: string | null;
  sortKey: string | null;
  sortDir: "asc" | "desc";
  columnOrder: string[];
  customFields: CustomFieldDef[];
};

// Most contact columns are free text. Map known date / dropdown / user
// columns explicitly; everything else falls back to "text" so the panel
// shows the text-operator catalog.
const CONTACT_COLUMN_TYPES: Record<string, FilterColumnType> = {
  createdAt: "date",
  birthday: "date",
  status: "dropdown",
  type: "dropdown",
};

const contactColumnType = (
  key: string,
  customFields: CustomFieldDef[],
): FilterColumnType => {
  const cf = customFields.find((f) => f.id === key);
  if (cf) {
    // CustomFieldType only emits "text" / "number" / "date" today;
    // map them onto the filter type union directly.
    if (cf.type === "date") return "date";
    if (cf.type === "number") return "number";
    return "text";
  }
  return CONTACT_COLUMN_TYPES[key] ?? "text";
};

/** Value-picker options for the advanced filter's dropdown columns. Option
 *  values are what `contactCellText` returns for the column — the type's
 *  LABEL (it renders "שיתוף פעולה", not "קולגה") and the status name —
 *  since that is the text the evaluator compares against. */
const contactFilterOptions = (
  key: string,
  statusNames: readonly string[],
): { value: string; label: string }[] | undefined => {
  if (key === "type") {
    return CONTACT_TYPES.map((o) => ({ value: o.label, label: o.label }));
  }
  if (key === "status") {
    return statusNames.map((s) => ({ value: s, label: s }));
  }
  return undefined;
};

/** Recursively prune any leaf condition whose `column` matches the given
 *  key. Used when a custom field is deleted — we don't want orphan
 *  conditions referencing a vanished column. */
function dropConditionsByColumn(
  tree: FilterTree<string>,
  column: string,
): FilterTree<string> {
  type Node = import("@/lib/dashboard-utils").FilterNode<string>;
  const walk = (node: Node): Node | null => {
    if (node.kind === "condition") return node.column === column ? null : node;
    const kids = node.children
      .map(walk)
      .filter((c): c is Node => c !== null);
    return { ...node, children: kids };
  };
  const result = walk(tree);
  return (result as FilterTree<string>) ?? emptyTree<string>();
}

const normalizeFilters = (
  raw: unknown,
  customFields: CustomFieldDef[] = [],
): FilterTree<string> => {
  const types: Record<string, FilterColumnType> = { ...CONTACT_COLUMN_TYPES };
  for (const cf of customFields) {
    types[cf.id] = contactColumnType(cf.id, customFields);
  }
  return normalizeFiltersShared<string>(raw, "fullName", types);
};

function segmentPrefsFromStorage(
  stored: ReturnType<typeof loadSegments>,
): {
  customFields: CustomFieldDef[];
  columnOrder: string[] | null;
} {
  if (!stored) return { customFields: [], columnOrder: null };
  const name = stored.segments[stored.activeSegment];
  const seg = name
    ? (stored.saved[name] as SavedSegment | undefined)
    : undefined;
  if (!seg) return { customFields: [], columnOrder: null };
  return {
    customFields: Array.isArray(seg.customFields) ? seg.customFields : [],
    columnOrder: Array.isArray(seg.columnOrder) ? seg.columnOrder : null,
  };
}

function mergeColumnOrderWithCustomFields(
  order: string[],
  fields: CustomFieldDef[],
): string[] {
  let next = order;
  for (const key of DEFAULT_COLUMN_ORDER) {
    if (!next.includes(key)) next = [...next, key];
  }
  const missing = fields.map((f) => f.id).filter((id) => !next.includes(id));
  return missing.length ? [...next, ...missing] : next;
}

function fmtIsoDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

/** Like fmtIsoDate, but appends the time when the value carries one (…T HH:MM). */
function fmtTriggerDate(value: string | null): string {
  if (!value) return "";
  const [datePart, timePart] = value.split("T");
  const date = fmtIsoDate(datePart);
  return timePart ? `${date} ${timePart.slice(0, 5)}` : date;
}

function isEmail(v: string): boolean {
  if (!v) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

function isPhone(v: string): boolean {
  if (!v) return false;
  const digits = v.replace(/[\s\-()+]/g, "");
  return /^\d{7,15}$/.test(digits);
}

type OpenTool = SharedOpenTool;

// Spreadsheet feel: start with enough empty rows to fill the viewport;
// more are appended as the user scrolls toward the bottom (≈ infinite).
const INITIAL_EMPTY_ROWS = 25;
const EMPTY_ROWS_STEP = 20;
// Distance (px) from the bottom at which we append the next batch.
const SCROLL_THRESHOLD = 280;

/** A column's value as text. Module-level so memoised filters can rely on it. */
function contactCellText(c: Contact, key: string): string {
  return contactColumnValue(c, key, fmtIsoDate);
}

const NO_PROJECT_LINKS: ProjectLink[] = [];
const NO_COUNTS: Record<string, number> = {};

export function ContactsView({
  initialContacts = [],
  initialStatuses = [],
  pipelines = [],
  projectLinks = NO_PROJECT_LINKS,
  openTaskCounts = NO_COUNTS,
  meetingCounts = NO_COUNTS,
  userId = "",
  hasLeadSource = true,
}: {
  /** QA 29-09 §9 — false while the team has no lead source connected; the
   *  "חיבור מקור לידים" button is then the prominent purple CTA. */
  hasLeadSource?: boolean;
  initialContacts?: Contact[];
  /** Configured contact statuses (Dev Corrections §6) — table dropdown
   *  options + kanban columns, in configured order. */
  initialStatuses?: ContactStatusDef[];
  /** Pipelines available for filter dropdowns / entity-link fields. */
  pipelines?: Pipeline[];
  /** Spec 8 §21 — every project's id / board / title / linked contact: the
   *  "פרויקטים מקושרים" column, its picker and the cards' project count.
   *  Full project rows and the team's tasks load lazily, for drawers. */
  projectLinks?: ProjectLink[];
  /** Spec 8 §21 — open tasks per contact id, counted on the server. */
  openTaskCounts?: Record<string, number>;
  /** Lee §6 — meetings per contact id, for the kanban card relation chips. */
  meetingCounts?: Record<string, number>;
  userId?: string;
}) {
  const canEdit = useCanEdit("contacts");
  const { isOwner, system } = usePermissions();
  const canExport = isOwner || system.exportImport;
  // Status management is an architecture-level change — same gate as the
  // pipeline architecture controls.
  const canManageStatuses = canEdit && (isOwner || system.architectureChanges);

  // Configured statuses live in state so the config dialog can update the
  // table dropdown + kanban columns live via onChanged.
  const [statusDefs, setStatusDefs] =
    React.useState<ContactStatusDef[]>(initialStatuses);
  const [statusConfigOpen, setStatusConfigOpen] = React.useState(false);
  // Lee §9 — "connect a lead source" quick-action dialog.
  const [leadSourceOpen, setLeadSourceOpen] = React.useState(false);
  // Contact groups / segments — reusable broadcast recipient lists.
  const [groups, setGroups] = React.useState<ContactGroup[]>([]);
  const [groupsOpen, setGroupsOpen] = React.useState(false);
  const [addingToGroup, setAddingToGroup] = React.useState(false);
  React.useEffect(() => {
    let cancelled = false;
    void listContactGroupsAction().then((g) => {
      if (!cancelled) setGroups(g);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  // Spec 8 §10 — the team's own statuses, never a hard-coded list. A team
  // with none configured (new teams are seeded, so this is rare) is offered
  // the statuses its contacts already carry rather than invented names.
  const statusNames = React.useMemo<string[]>(
    () =>
      statusDefs.length
        ? statusDefs.map((s) => s.name)
        : [...new Set(initialContacts.map((c) => c.status).filter(Boolean))],
    [statusDefs, initialContacts],
  );
  // Share the live list with the contact drawer / draft row (they read it
  // through useContactStatuses), including edits made in the status dialog.
  React.useEffect(() => {
    primeContactStatuses(statusDefs);
  }, [statusDefs]);
  const statusColorMap = React.useMemo(
    () => buildStatusColorMap(statusDefs),
    [statusDefs],
  );
  const colorsOfStatus = React.useCallback(
    (s: string): StatusColors => resolveStatusColors(statusColorMap, s),
    [statusColorMap],
  );
  const statusMenuOptions = React.useMemo(
    () => statusNames.map((name) => ({ value: name, label: name })),
    [statusNames],
  );


  // Spec 8 §21 — this screen's drawers take the team's tasks + projects from
  // the shared browser cache (lib/crm-lazy-lists), loaded the first time a
  // drawer opens and refetched once per visit.
  useStaleOnMount(lazyTasks, lazyProjectItems);
  const [activeTab, setActiveTab] = React.useState<Tab>("הכל");
  const [query, setQuery] = React.useState("");
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [selectionMode, setSelectionMode] = React.useState(false);
  const [contacts, setContacts] = React.useState<Contact[]>(initialContacts);

  /**
   * Projects held locally so the table reflects a link the moment it is made.
   *
   * `projectLinks` is a server prop; without a local copy the picker's change
   * would not show until the next revalidation.
   */
  const [projects, setProjects] = React.useState<ProjectLink[]>(projectLinks);
  React.useEffect(() => setProjects(projectLinks), [projectLinks]);

  // Lee §6 — per-contact relation counts for the kanban card chips. Spec 8
  // §21 — open tasks and meetings are counted on the server; projects come
  // from the local links above, so linking one in the table updates its card.
  const relationCounts = React.useMemo(
    () => buildContactRelationCounts(openTaskCounts, projects, meetingCounts),
    [openTaskCounts, projects, meetingCounts],
  );

  // The whole contact book is already on this screen — share it, so a
  // picker inside a drawer (a linked project's drawer, say) never refetches.
  React.useEffect(() => {
    lazyContacts.prime(contacts);
  }, [contacts]);

  /**
   * The options every "פרויקטים מקושרים" cell picks from.
   *
   * This is what the column actually means: a pipeline item whose `contactId`
   * points at the contact. It used to render `contact.linkedProcesses`, a free
   * text string with no relationship to `pipeline_items.contact_id` — so it
   * showed "-" for contacts that really did have projects, and typing a name
   * into it linked nothing.
   */
  const projectOptions = React.useMemo<ProjectOption[]>(() => {
    const nameById = new Map(contacts.map((c) => [c.id, c.fullName]));
    // Board name per project. A workspace with several boards routinely has
    // similar titles on each, and a list of bare titles cannot be told apart.
    const boardById = new Map(pipelines.map((p) => [p.id, p.name]));
    return projects
      .filter((p) => p.title?.trim())
      .map((p) => ({
        id: p.id,
        title: p.title.trim(),
        contactId: p.contactId ?? null,
        contactName: p.contactId ? nameById.get(p.contactId) : undefined,
        pipelineName: boardById.get(p.pipelineId),
      }));
  }, [projects, contacts, pipelines]);
  const [emptyRows, setEmptyRows] = React.useState(INITIAL_EMPTY_ROWS);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const tableRef = React.useRef<HTMLTableElement>(null);

  // Resizable / wrappable columns.
  const [colWidths, setColWidths] = React.useState<Record<string, number>>({});
  const [view, setView] = React.useState<ViewMode>("table");
  const [wrapText, setWrapText] = React.useState(false);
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

  // Restore persisted widths / wrap state after mount.
  React.useEffect(() => {
    try {
      const w = localStorage.getItem(COLWIDTHS_STORAGE_KEY);
      if (w) setColWidths(JSON.parse(w));
      const v = localStorage.getItem(VIEW_STORAGE_KEY);
      if (v === "table" || v === "kanban") setView(v);
      setWrapText(localStorage.getItem(WRAP_STORAGE_KEY) === "1");
      setSegmentsCollapsed(
        localStorage.getItem(SEGMENTS_COLLAPSED_STORAGE_KEY) === "1",
      );
    } catch {
      /* ignore */
    }
  }, []);

  const switchView = (next: ViewMode) => {
    setView(next);
    // Kanban has no selection affordance — leaving a live selection behind
    // a hidden button would strand the bulk-action bar. Same reset
    // TasksView does.
    if (next === "kanban") {
      setOpenTool(null);
      setSelectionMode(false);
      setSelected(new Set());
    }
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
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

  // Drag-to-resize a column from its header's inline-end edge.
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

  /** Double-click the resizer → snap the column to its widest content
   *  using the shared natural-width helper (which can correctly SHRINK a
   *  column when content is narrower than its current width). */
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
  const [hiddenCols, setHiddenCols] = React.useState<Set<string>>(
    () => new Set(DEFAULT_HIDDEN_COLUMNS),
  );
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
  const [filters, setFilters] = React.useState<FilterTree<string>>(() =>
    emptyTree<string>(),
  );
  const [resolvedUserId, setResolvedUserId] = React.useState(userId);
  const [customFields, setCustomFields] = React.useState<CustomFieldDef[]>([]);
  const [addFieldOpen, setAddFieldOpen] = React.useState(false);
  const [editField, setEditField] = React.useState<CustomFieldDef | null>(null);
  const [columnOrder, setColumnOrder] =
    React.useState<string[]>(DEFAULT_COLUMN_ORDER);
  // Hide createdAt / birthday by default — they're available via the column
  // picker but most users don't want them in the spreadsheet view by default.
  const [savedSegments, setSavedSegments] = React.useState<
    Record<string, SavedSegment>
  >({});
  const [segments, setSegments] = React.useState<string[]>(["פילוח ראשי"]);
  const [activeSegment, setActiveSegment] = React.useState(0);
  const [confirmBulkDelete, setConfirmBulkDelete] = React.useState(false);
  const labelOf = (key: string) => {
    const builtIn = CONTACT_TABLE_COLUMN_LABELS[key];
    if (builtIn) return builtIn;
    const cf = customFields.find((f) => f.id === key);
    return cf ? cf.label : key;
  };

  const [newContactOpen, setNewContactOpen] = React.useState(false);
  // Inline row creation — typing a contact straight into the grid instead of
  // going through the dialog. `draftKey` remounts the row after each save so
  // the next one starts empty without a manual reset.
  const [draftOpen, setDraftOpen] = React.useState(false);
  const [draftKey, setDraftKey] = React.useState(0);
  const [savingDraft, setSavingDraft] = React.useState(false);
  // Kanban per-column add: which column's status the new-contact dialog
  // should stamp on save (null = dialog closed / opened without preset).
  const [kanbanAddStatus, setKanbanAddStatus] =
    React.useState<ContactStatus | null>(null);
  const [openContact, setOpenContact] = React.useState<Contact | null>(null);
  // Auto-open the drawer when arriving via an `@mention` link from
  // another view: the URL carries `?openContact=<id>`. We resolve the id
  // against the current contacts list and open its drawer once. Subsequent
  // changes to the contact list (e.g. live edits) don't re-trigger.
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const targetId = params.get("openContact");
    if (!targetId) return;
    const match = contacts.find((c) => c.id === targetId);
    if (match) {
       
      setOpenContact(match);
    }
    // Strip the param so a refresh doesn't keep re-opening the drawer.
    const url = new URL(window.location.href);
    url.searchParams.delete("openContact");
    window.history.replaceState({}, "", url.toString());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Which cell is being edited inline: { id: contact id, col: column key }.
  const [editingCell, setEditingCell] = React.useState<{
    id: string;
    col: string;
  } | null>(null);

  const [excelOpen, setExcelOpen] = React.useState(false);
  // Bulk-status dropdown state lives inside `BulkActionBar` now —
  // nothing to track at this level.
  // Unified toast plumbing — see src/components/ui/Toast.tsx.
  const { toast, showToast: showToastRaw, dismissToast } = useToast();
  const undoRef = React.useRef<(() => void) | null>(null);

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

  /**
   * Link or unlink a project by writing the real relationship.
   *
   * Optimistic: the cell updates immediately and rolls back if the server
   * refuses, because the picker stays open and the user is likely to click
   * again — a checkbox that lags a round trip invites double-toggling.
   */
  const toggleProjectLink = React.useCallback(
    async (projectId: string, nextContactId: string | null) => {
      // `contact_name` / `_phone` / `_email` are denormalised copies that the
      // PROJECT BOARD renders — it shows the name, not the id. Writing only
      // `contactId` left the old name behind on unlink, so an unlinked project
      // kept displaying its former contact on its card while the contact's own
      // row showed nothing. Every write here moves the id and its copies
      // together so the two views can never disagree.
      const linked = nextContactId
        ? contacts.find((c) => c.id === nextContactId)
        : null;
      const patch = {
        contactId: nextContactId,
        contactName: linked?.fullName ?? "",
        contactPhone: linked?.phone ?? "",
        contactEmail: linked?.email ?? "",
      };

      const previous = projects;
      setProjects((prev) =>
        prev.map((p) =>
          p.id === projectId ? { ...p, contactId: nextContactId } : p,
        ),
      );
      const res = await updatePipelineItemAction(projectId, patch);
      if (res.error) {
        setProjects(previous);
        showToast(res.error);
        return;
      }
      // Keep the drawers' shared copy of the full project rows in step.
      const saved = res.data;
      lazyProjectItems.update((list) =>
        list.map((p) =>
          p.id === projectId ? (saved ?? { ...p, ...patch }) : p,
        ),
      );
      showToast(
        nextContactId ? "הפרויקט צורף לאיש הקשר" : "הפרויקט נותק מאיש הקשר",
      );
    },
    [projects, contacts, showToast],
  );

  const setErrorToast = React.useCallback(
    (message: string | null) => {
      if (message) showToastRaw({ message, variant: "error" });
    },
    [showToastRaw],
  );

  // Recycle Bin — the contacts disappear at once, the server moves them to
  // the bin immediately (nothing waits on a client timer), and "ביטול"
  // restores them with the same ids, files, notes and links.
  const removeContactsToBin = React.useMemo(
    () => binRemover(deleteContactsAction),
    [],
  );
  const onContactsDeleted = React.useCallback(
    (count: number, undoable: boolean) => {
      showToastRaw(
        undoable
          ? {
              message: deletedMessage("contact", count),
              variant: "success",
              undoLabel: MOVED_TO_BIN_UNDO_LABEL,
              onUndo: () => {
                undoRef.current?.();
                undoRef.current = null;
              },
            }
          : { message: deletedMessage("contact", count) },
      );
    },
    [showToastRaw],
  );
  const onContactsRestored = React.useCallback(
    (count: number) =>
      showToast(restoredMessage("contact", count)),
    [showToast],
  );
  const commitDelete = useUndoableDelete({
    setItems: setContacts,
    remove: removeContactsToBin,
    restore: restoreFromBin,
    undoRef,
    onDeleted: onContactsDeleted,
    onError: setErrorToast,
    onRestored: onContactsRestored,
  });

  const buildSegmentSnapshot = React.useCallback(
    (name: string): SavedSegment => ({
      name,
      filters,
      hiddenCols: Array.from(hiddenCols),
      groupKey,
      sortKey,
      sortDir,
      columnOrder,
      customFields,
    }),
    [
      filters,
      hiddenCols,
      groupKey,
      sortKey,
      sortDir,
      columnOrder,
      customFields,
    ],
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
      filters: emptyTree<string>(),
      hiddenCols: Array.from(DEFAULT_HIDDEN_COLUMNS),
      groupKey: null,
      sortKey: null,
      sortDir: "asc",
      columnOrder,
      customFields,
    }),
    [columnOrder, customFields],
  );

  const applySegmentState = React.useCallback(
    (seg: SavedSegment | undefined) => {
      if (!seg) {
        setFilters(emptyTree<string>());
        setHiddenCols(new Set(DEFAULT_HIDDEN_COLUMNS));
        setGroupKey(null);
        setSortKey(null);
        setSortDir("asc");
        return;
      }
      setFilters(normalizeFilters(seg.filters, customFields));
      setHiddenCols(new Set(seg.hiddenCols ?? []));
      setGroupKey(seg.groupKey ?? null);
      setSortKey(seg.sortKey ?? null);
      setSortDir(seg.sortDir ?? "asc");
      if (seg.customFields?.length) setCustomFields(seg.customFields);
      setColumnOrder((prev) =>
        mergeColumnOrderWithCustomFields(
          seg.columnOrder?.length ? seg.columnOrder : prev,
          seg.customFields?.length ? seg.customFields : customFields,
        ),
      );
    },
    [customFields],
  );

  // A restored segment's filters are normalised against the custom fields
  // known when the restore runs. Read through an effect event so the restore
  // itself still runs once per user, not again on every custom-field change.
  const normalizeRestoredFilters = React.useEffectEvent((raw: unknown) =>
    normalizeFilters(raw, customFields),
  );

  // Restore segments + custom columns from localStorage / Supabase after mount
  // (must not read localStorage in useState — causes hydration mismatch).
  React.useEffect(() => {
    let cancelled = false;

    const stored = loadSegments(SEGMENTS_STORAGE_KEY);
    const segment = segmentPrefsFromStorage(stored);
    if (stored) {
      const saved =
        (stored.saved as Record<string, SavedSegment> | undefined) ?? {};
      setSegments(stored.segments);
      setActiveSegment(stored.activeSegment);
      setSavedSegments(saved);
      const activeName = stored.segments[stored.activeSegment];
      const activeSeg = activeName ? saved[activeName] : undefined;
      if (activeSeg) {
        setFilters(normalizeRestoredFilters(activeSeg.filters));
        setHiddenCols(new Set(activeSeg.hiddenCols ?? []));
        setGroupKey(activeSeg.groupKey ?? null);
        setSortKey(activeSeg.sortKey ?? null);
        setSortDir(activeSeg.sortDir ?? "asc");
      }
    }
    void resolveContactsViewUserId(userId).then(async (uid) => {
      if (cancelled) return;
      setResolvedUserId(uid);

      const cached = readCachedContactsViewPreferences(uid || undefined);
      const remote = uid ? await fetchContactsViewPreferences(uid) : null;
      if (cancelled) return;

      const mergedFields = mergeCustomFieldDefs(
        segment.customFields,
        cached?.customFields,
        remote?.customFields,
      );
      setCustomFields(mergedFields);

      const mergedOrder =
        remote?.columnOrder?.length
          ? remote.columnOrder
          : cached?.columnOrder?.length
            ? cached.columnOrder
            : segment.columnOrder?.length
              ? segment.columnOrder
              : DEFAULT_COLUMN_ORDER;

      const nextOrder = mergeColumnOrderWithCustomFields(
        mergedOrder,
        mergedFields,
      );
      setColumnOrder(nextOrder);

      if (mergedFields.length > 0) {
        void saveContactsViewPreferences(uid || undefined, {
          customFields: mergedFields,
          columnOrder: nextOrder,
        });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [userId]);

  const uploadContactFiles = async (contactId: string, files: File[]) => {
    const errors: string[] = [];
    for (const f of files) {
      const fd = new FormData();
      fd.set("file", f);
      const res = await uploadContactDocumentAction(contactId, fd);
      if (res.error) errors.push(res.error);
    }
    return errors;
  };

  const [drawerChildrenRefresh, setDrawerChildrenRefresh] = React.useState(0);

  /**
   * Optimistic create: show the row immediately with a temp id, then swap in
   * the persisted row (real id) — or roll it back if the server rejects.
   *
   * Returns whether the contact was created, which is what tells the dialog
   * whether to close. It never rejects: a thrown error here used to propagate
   * through the dialog's click handler as an unhandled rejection, leaving an
   * open dialog over an already-created contact and inviting the user to click
   * Save again — and again.
   *
   * A failed attachment upload is reported but does NOT make this false. The
   * contact exists at that point, and refusing to close would only tempt the
   * user into creating a duplicate to fix a file problem.
   */
  const addContact = async (
    input: ContactInput,
    files?: File[],
  ): Promise<boolean> => {
    const tempId = `tmp_${Date.now()}`;
    const optimistic: Contact = {
      id: tempId,
      fullName: input.fullName,
      company: input.company,
      type: input.type,
      email: input.email,
      phone: input.phone,
      // Same default the server applies (Spec 8 §10), so the row doesn't
      // jump columns when the saved contact comes back.
      status: input.status ?? newLeadStatusOrFallback(statusDefs),
      linkedProcesses: input.linkedProcesses ?? "-",
      hasWhatsapp: input.hasWhatsapp ?? false,
      birthday: input.birthday ?? null,
      customFields: input.customFields ?? {},
      extendedInfo: input.extendedInfo ?? EMPTY_EXTENDED,
      utm: input.utm ?? EMPTY_UTM,
      createdAt: new Date().toISOString(),
    };
    setContacts((prev) => [optimistic, ...prev]);
    // Awaiting the server call lets the dialog show its spinner until
    // the row is actually persisted. The optimistic insert above still
    // fires immediately so the row appears the moment the dialog closes.
    let res: Awaited<ReturnType<typeof createContactAction>>;
    try {
      res = await createContactAction(input);
    } catch (err) {
      console.error("[contacts] create failed", err);
      setContacts((prev) => prev.filter((c) => c.id !== tempId));
      setErrorToast("יצירת איש קשר נכשלה. בדקו את החיבור ונסו שוב.");
      return false;
    }

    if (res.error || !res.data) {
      setContacts((prev) => prev.filter((c) => c.id !== tempId));
      setErrorToast(res.error ?? "יצירת איש קשר נכשלה");
      return false;
    }

    const saved = res.data;
    setContacts((prev) => prev.map((c) => (c.id === tempId ? saved : c)));
    setOpenContact((cur) =>
      cur && (cur.id === tempId || cur.id === saved.id) ? saved : cur,
    );

    if (files?.length) {
      try {
        const uploadErrors = await uploadContactFiles(saved.id, files);
        if (uploadErrors.length) {
          setErrorToast(uploadErrors[0] ?? "העלאת קובץ נכשלה");
        } else {
          setDrawerChildrenRefresh((v) => v + 1);
        }
      } catch (err) {
        // The contact is already saved — a broken upload must not turn into a
        // failed create.
        console.error("[contacts] attachment upload failed", err);
        setErrorToast("איש הקשר נוצר, אך העלאת הקובץ נכשלה");
      }
    }
    return true;
  };

  // Persist an edit. `silent` skips the success toast (used for drawer detail
  // edits, which fire field-by-field and shouldn't notify on each change).
  const editContact = (
    id: string,
    patch: ContactEditPatch,
    opts?: { silent?: boolean },
  ) => {
    const before = contacts.find((c) => c.id === id);
    setContacts((prev) =>
      prev.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    );
    setOpenContact((cur) =>
      cur && cur.id === id ? { ...cur, ...patch } : cur,
    );
    void updateContactAction(id, patch).then((res) => {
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
    const patch = buildContactPatch(c, col, raw, customFields);
    if (!patch) return;
    if (contactColEditValue(c, col) === raw) return;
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

  /**
   * Persist the inline draft row.
   *
   * Reuses `importedRowToContactInput` because the draft is keyed by column
   * key — exactly the shape the spreadsheet importer already normalises
   * (English type names, status validation, custom fields, dates). One
   * normaliser for both entry paths means the grid can't drift from the
   * importer's idea of a valid contact.
   */
  const saveDraftRow = async (values: Record<string, string>) => {
    const input = importedRowToContactInput(
      values,
      customFields.map((f) => ({ id: f.id })),
    );
    if (!input) {
      setErrorToast("יש למלא לפחות שם, טלפון, מייל או שם עסק");
      return;
    }
    setSavingDraft(true);
    try {
      // A failed create keeps the typed row on screen (addContact has already
      // reported why) rather than clearing it and losing the user's work.
      if (!(await addContact(input))) return;
      // Keep the draft row open for the next entry — the point of typing in
      // the grid is adding several contacts without a dialog round-trip.
      setDraftKey((k) => k + 1);
      const missing = missingRequiredLabels(input);
      showToast(
        missing.length
          ? `נוסף איש קשר — חסר ${missing.join(", ")}`
          : "נוסף איש קשר",
      );
    } finally {
      setSavingDraft(false);
    }
  };

  const clearSelection = () => setSelected(new Set());

  // Add the current selection to a static group, then refresh member counts.
  const addSelectedToGroup = async (groupId: string) => {
    const ids = [...selected];
    if (ids.length === 0) return;
    setAddingToGroup(true);
    try {
      const res = await addContactsToGroupAction(groupId, ids);
      if (res.error) {
        setErrorToast(res.error);
        return;
      }
      const group = groups.find((g) => g.id === groupId);
      showToast(
        `נוספו ${res.added ?? ids.length} אנשי קשר לקבוצה${group ? ` "${group.name}"` : ""}`,
      );
      setGroups(await listContactGroupsAction());
      clearSelection();
    } finally {
      setAddingToGroup(false);
    }
  };

  const deleteContactsById = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const removed = contacts.filter((c) => idSet.has(c.id));
    void commitDelete(ids, removed);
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
    void setContactsStatusAction(ids, status).then((res) => {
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
      byStatus.forEach((bIds, st) => void setContactsStatusAction(bIds, st));
    };
    showToast("הפעולה בוצעה בהצלחה", true);
  };
  // Index of the tab being renamed inline (double-click), or null.
  const [editingSegment, setEditingSegment] = React.useState<number | null>(
    null,
  );
  const [draftName, setDraftName] = React.useState("");

  const persistCustomView = React.useCallback(
    (fields: CustomFieldDef[], order: string[]) => {
      void saveContactsViewPreferences(resolvedUserId || undefined, {
        customFields: fields,
        columnOrder: order,
      });

      const name = segments[activeSegment];
      if (!name) return;
      setSavedSegments((prev) => {
        const existing = prev[name];
        const nextSegment: SavedSegment = {
          name,
          filters: existing?.filters ?? [],
          hiddenCols: existing?.hiddenCols ?? [],
          groupKey: existing?.groupKey ?? null,
          sortKey: existing?.sortKey ?? null,
          sortDir: existing?.sortDir ?? "asc",
          columnOrder: order,
          customFields: fields,
        };
        return { ...prev, [name]: nextSegment };
      });
    },
    [resolvedUserId, segments, activeSegment],
  );

  // Switch tab: load the target's saved snapshot. Explicit-save model — any
  // unsaved edits on the outgoing tab are discarded.
  const switchToSegment = (index: number) => {
    if (index === activeSegment) return;
    const incomingName = segments[index];
    const incomingSeg = incomingName ? savedSegments[incomingName] : undefined;
    setActiveSegment(index);
    applySegmentState(incomingSeg);
    persistSegmentsToStorage(segments, index, savedSegments);
  };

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

  const isCoreColumn = (key: string) =>
    CONTACT_CORE_COLUMNS.some((c) => c.key === key);

  const isFormFieldColumn = (key: string) =>
    CONTACT_FORM_FIELD_COLUMNS.some((c) => c.key === key);

  const isCustomSectionColumn = (key: string) =>
    key === BIRTHDAY_COLUMN_KEY ||
    customFields.some((cf) => cf.id === key);

  const coreColumnOrder = columnOrder.filter(isCoreColumn);
  const formColumnOrder = columnOrder.filter(isFormFieldColumn);
  const customColumnOrder = columnOrder.filter(isCustomSectionColumn);
  // Split the form fields into themed groups for the column picker.
  const marketingColumnOrder = formColumnOrder.filter((k) =>
    k.startsWith("utm_"),
  );
  const financeColumnOrder = formColumnOrder.filter((k) =>
    k.startsWith("bank"),
  );
  const addressColumnOrder = formColumnOrder.filter(
    (k) => !k.startsWith("utm_") && !k.startsWith("bank"),
  );

  const columnSection = (key: string) => {
    if (isCoreColumn(key)) return "core";
    if (isFormFieldColumn(key)) return "form";
    if (isCustomSectionColumn(key)) return "custom";
    return null;
  };

  const orderedColumns = columnOrder.map((key) => ({
    key,
    label: labelOf(key),
  }));
  const visibleColumns = orderedColumns.filter(
    (c) => !hiddenCols.has(c.key),
  );

  const handleColumnDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const activeId = active.id as string;
    const overId = over.id as string;
    const activeSection = columnSection(activeId);
    if (activeSection !== columnSection(overId)) return;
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

  // Tree manipulators — each takes a node id (group or condition) and
  // returns a brand-new tree via the immutable helpers in dashboard-utils.
  const handleAddCondition = (groupId: string, column: string) => {
    setFilters((prev) =>
      addConditionToGroup(prev, groupId, column, contactColumnType(column, customFields)),
    );
  };
  const handleAddGroup = (groupId: string) => {
    setFilters((prev) => addGroupToGroup(prev, groupId));
  };
  const handleUpdateCondition = (
    conditionId: string,
    patch: Partial<FilterConditionT<string>>,
  ) => {
    setFilters((prev) => updateConditionInTree(prev, conditionId, patch));
  };
  const handleUpdateGroupLogic = (
    groupId: string,
    logic: "AND" | "OR",
  ) => {
    setFilters((prev) => updateGroupLogicInTree(prev, groupId, logic));
  };
  const handleRemoveNode = (nodeId: string) => {
    setFilters((prev) => removeNode(prev, nodeId));
  };

  const addCustomField = (label: string, type: CustomFieldType) => {
    const id = `cf_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const nextFields = [...customFields, { id, label, type }];
    const nextOrder = [...columnOrder, id];
    setCustomFields(nextFields);
    setColumnOrder(nextOrder);
    persistCustomView(nextFields, nextOrder);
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
    persistCustomView(nextFields, columnOrder);
  };

  const removeCustomField = (id: string) => {
    const nextFields = customFields.filter((f) => f.id !== id);
    const nextOrder = columnOrder.filter((k) => k !== id);
    setCustomFields(nextFields);
    setColumnOrder(nextOrder);
    setHiddenCols((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    // Custom field deletion: drop any condition referencing the removed id.
    // The recursive `removeNode` works fine since each condition uses its
    // own node id, so we walk and rebuild the tree manually here.
    setFilters((prev) => dropConditionsByColumn(prev, id));
    if (groupKey === id) setGroupKey(null);
    if (sortKey === id) setSortKey(null);
    persistCustomView(nextFields, nextOrder);
  };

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
      return (
        countConditions(cur.filters) > 0 ||
        cur.hiddenCols.length > 0 ||
        cur.groupKey !== null ||
        cur.sortKey !== null ||
        cur.sortDir !== "asc"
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

  /**
   * Spec 8 §21 — re-read the rows carrying either name after a status rename
   * the dialog says didn't reach every contact, so the table matches the
   * database without reloading the contact book. A contact the read doesn't
   * return (its status moved elsewhere meanwhile) is left as it is.
   */
  const resyncStatusRows = async (names: string[]) => {
    const rows = await listContactStatusRowsAction(names);
    const actual = new Map(rows.map((r) => [r.id, r.status]));
    const affected = new Set(names);
    const fix = (c: Contact): Contact => {
      if (!affected.has(c.status)) return c;
      const status = actual.get(c.id);
      return status !== undefined && status !== c.status
        ? { ...c, status: status as ContactStatus }
        : c;
    };
    setContacts((prev) => prev.map(fix));
    setOpenContact((cur) => (cur ? fix(cur) : cur));
  };

  const setContactStatus = (id: string, status: ContactStatus) => {
    const before = contacts.find((c) => c.id === id)?.status;
    setContacts((prev) =>
      prev.map((c) => (c.id === id ? { ...c, status } : c)),
    );
    setOpenContact((cur) =>
      cur && cur.id === id ? { ...cur, status } : cur,
    );
    void setContactsStatusAction([id], status).then((res) => {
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

  // Kanban drop → same optimistic status update + server action as the
  // table's status dropdown, plus an undo toast (mirrors PipelinesView).
  const handleKanbanMove = (id: string, status: ContactStatus) => {
    if (!canEdit) return;
    const before = contacts.find((c) => c.id === id)?.status;
    if (before === undefined || before === status) return;
    setContactStatus(id, status);
    undoRef.current = () => setContactStatus(id, before);
    showToast("הסטטוס עודכן", true);
  };

  // Resolve a value for a column key, including custom fields and the new
  // built-in date columns. Returns a stringified form suitable for textual
  // comparison (matches the operator semantics: contains / starts with / etc).
  const valueOf = contactCellText;

  const matchesAllFilters = React.useCallback(
    (c: Contact): boolean =>
      evaluateFilterTree(filters, c, (item, col) => valueOf(item, col), ""),
    [filters, valueOf],
  );

  // Spec 8 §7 + §23 — grouping options derived from this table's columns
  // (see CONTACT_GROUP_KIND); a saved key whose column is gone → ungrouped.
  const groupColumns: GroupableColumn[] = [
    ...DEFAULT_COLUMN_ORDER.map((key) => ({
      key,
      label: CONTACT_TABLE_COLUMN_LABELS[key] ?? key,
      kind: CONTACT_GROUP_KIND[key] ?? ("none" as const),
    })),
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
  const groupOrder = React.useMemo(
    () =>
      activeGroupKey === "status"
        ? statusNames
        : activeGroupKey === "type"
          ? CONTACT_TYPES.map((o) => o.label)
          : undefined,
    [activeGroupKey, statusNames],
  );
  const groupBucketOf = React.useCallback(
    (c: Contact): GroupBucket =>
      groupKind === "date"
        ? dateBucket(contactDateValue(c, activeGroupKey ?? ""), fmtIsoDate)
        : categoryBucket(valueOf(c, activeGroupKey ?? "")),
    [groupKind, activeGroupKey, valueOf],
  );

  // Spec 8 §21 — search, filter, group and sort once per change of their
  // inputs instead of on every render (a toast, an open menu, a drag). On a
  // large book the search box stays responsive: the list follows the typed
  // text a beat behind (useDeferredValue), and each row's sort / group key is
  // read once rather than on every comparison.
  const searchQuery = React.useDeferredValue(query);
  const filtered = React.useMemo(() => {
    const rows = contacts.filter((c) => {
      if (activeTab !== "הכל" && c.type !== TAB_TYPE[activeTab]) return false;
      if (!contactMatchesTextSearch(c, searchQuery, customFields, fmtIsoDate))
        return false;
      return matchesAllFilters(c);
    });
    const dir = sortDir === "asc" ? 1 : -1;
    return sortByPrecomputed(
      rows,
      (c) => ({
        group: activeGroupKey ? groupBucketOf(c).key : "",
        sort: sortKey ? valueOf(c, sortKey) : "",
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
    valueOf,
  ]);

  // Groups over the full filtered list (their header counts are the real
  // ones); the table mounts them a window at a time.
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
            אנשי קשר
          </h1>
          <p className="mt-1 text-[14px] text-[var(--color-fg-muted)]">
            מרכז מידע לקוחות, לידים ושותפים עסקיים
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setNewContactOpen(true)}
            /* Dev Corrections §22 — spotlight target for the contacts
               walkthrough ("בואו נוסיף את איש הקשר הראשון שלכם"). */
            data-tour="contacts-new-row"
            className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-medium text-white transition-opacity hover:opacity-90"
          >
            <span>שורה חדשה</span>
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
                  "h-9 shrink-0 rounded-lg px-3 text-[13px] font-medium whitespace-nowrap transition-colors",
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
          {/* Table / kanban toggle pill — lives in the tabs row (Lee §4) so
              switching views never requires expanding the toolbar. Same
              control PipelinesView/TasksView render. */}
          <div data-tour="contacts-view-toggle" className="inline-flex items-center gap-0.5 rounded-full bg-[var(--color-bg-soft)] p-1">
            <button
              type="button"
              onClick={() => switchView("kanban")}
              aria-pressed={view === "kanban"}
              aria-label="תצוגת קנבן"
              title="תצוגת קנבן"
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
              onClick={() => switchView("table")}
              aria-pressed={view === "table"}
              aria-label="תצוגת טבלה"
              title="תצוגת טבלה"
              className={[
                "grid h-8 w-8 place-items-center rounded-full transition-colors",
                view === "table"
                  ? "bg-white text-[var(--color-fg)] shadow-[0_1px_2px_rgba(15,17,21,0.06)]"
                  : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
              ].join(" ")}
            >
              <TableGlyph />
            </button>
          </div>
          {/* Dev Corrections §6 — status management entry point. Gated like
              pipeline architecture controls (owner / architectureChanges). */}
          {canManageStatuses && (
            <button
              type="button"
              onClick={() => setStatusConfigOpen(true)}
              title="יצירה, שינוי סדר ומחיקה של סטטוסים"
              className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-3.5 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              <StatusSettingsGlyph />
              <span>ניהול סטטוסים</span>
            </button>
          )}
          {/* Contact groups / segments manager — reusable broadcast lists. */}
          {canEdit && (
            <button
              type="button"
              onClick={() => setGroupsOpen(true)}
              data-tour="contacts-groups"
              title="יצירה וניהול של קבוצות אנשי קשר לתפוצות"
              className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-3.5 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              <GroupsGlyph />
              <span>ניהול קבוצות</span>
            </button>
          )}
          {/* Lee §9 — quick entry point for wiring a lead source (Facebook
              lead forms / landing-page webhooks) without hunting through
              the integrations page. */}
          {canEdit && (
            <button
              type="button"
              onClick={() => setLeadSourceOpen(true)}
              data-tour="contacts-lead-source"
              title="חיבור מקור לידים חדש"
              className={
                hasLeadSource
                  ? "inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-3.5 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
                  : "inline-flex h-10 shrink-0 items-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 text-[13px] font-semibold text-white shadow-[0_6px_16px_-6px_rgba(139,155,255,0.9)] ring-4 ring-[var(--color-primary-bg)] transition-[filter] hover:brightness-105"
              }
            >
              <PlugGlyph />
              <span>חיבור מקור לידים</span>
            </button>
          )}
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
            {/* Selection mode is a grid affordance — hidden in kanban like
                Tasks/Pipelines so the toolbars read identically. */}
            {canEdit && view === "table" && (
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
              <FilterChainPanel<string>
                tree={filters}
                columnDefs={[
                  ...CONTACT_CORE_COLUMNS.map<FilterColumnDef<string>>((c) => ({
                    value: c.key,
                    label: c.label,
                    type: contactColumnType(c.key, customFields),
                    // QA BUG-002 — the dropdown columns' value pickers were
                    // never given options ("אין אפשרויות").
                    options: contactFilterOptions(c.key, statusNames),
                  })),
                  ...CONTACT_FORM_FIELD_COLUMNS.map<FilterColumnDef<string>>(
                    (c) => ({
                      value: c.key,
                      label: c.label,
                      type: contactColumnType(c.key, customFields),
                    }),
                  ),
                  {
                    value: BIRTHDAY_COLUMN_KEY,
                    label: CONTACT_BIRTHDAY_COLUMN.label,
                    type: "date",
                  },
                  ...customFields.map<FilterColumnDef<string>>((cf) => ({
                    value: cf.id,
                    label: cf.label,
                    type: contactColumnType(cf.id, customFields),
                  })),
                ]}
                onAddCondition={handleAddCondition}
                onAddGroup={handleAddGroup}
                onUpdateCondition={handleUpdateCondition}
                onUpdateGroupLogic={handleUpdateGroupLogic}
                onRemoveNode={handleRemoveNode}
                onClear={() => setFilters(emptyTree<string>())}
              />
            </AdvancedFiltersButton>

            {/* Sort — stays available in kanban too (cards sort within their
                column), matching Pipelines/Tasks. */}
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
                onChange={setSortKey}
                onClose={() => setOpenTool(null)}
                direction={sortDir}
                onDirectionChange={setSortDir}
              />
            </ToolbarPopover>

            {/* Table-only tools — group / hide-columns operate on the grid,
                so they're hidden in kanban view (columns = statuses). */}
            {view === "table" && (
            <>
            {/* Group */}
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
                onChange={setGroupKey}
                onClose={() => setOpenTool(null)}
              />
            </ToolbarPopover>

            {/* Hide columns */}
            <ToolbarPopover
              id="columns"
              openTool={openTool}
              setOpenTool={setOpenTool}
              icon={<HideColumnsGlyph />}
              label="הסתר עמודות"
              width={300}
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

                {[
                  { title: "שיווק", keys: marketingColumnOrder },
                  { title: "כספים", keys: financeColumnOrder },
                  { title: "כתובת", keys: addressColumnOrder },
                ].map(
                  (group) =>
                    group.keys.length > 0 && (
                      <React.Fragment key={group.title}>
                        <PanelHeader title={group.title} bordered={false} />
                        <div className="py-1.5">
                          <SortableContext
                            items={group.keys}
                            strategy={verticalListSortingStrategy}
                          >
                            {group.keys.map((key) => (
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
                      </React.Fragment>
                    ),
                )}

                <PanelHeader
                  title="שדות מותאמים"
                  action="הוסף עמודה חדשה"
                  actionIcon={<PlusGlyph small />}
                  bordered={false}
                  onAction={() => {
                    setOpenTool(null);
                    setAddFieldOpen(true);
                  }}
                />
                <div className="py-1.5">
                  <SortableContext
                    items={customColumnOrder}
                    strategy={verticalListSortingStrategy}
                  >
                    {customColumnOrder.map((key) => {
                      if (key === BIRTHDAY_COLUMN_KEY) {
                        return (
                          <SortableColumnRow
                            key={key}
                            colKey={key}
                            label={CONTACT_BIRTHDAY_COLUMN.label}
                            visible={!hiddenCols.has(key)}
                            onToggle={() => toggleColumn(key)}
                          />
                        );
                      }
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
            </>
            )}
            </div>
          </div>
          <div className="flex items-center gap-1">
          {view === "table" && (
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
      <ActiveFiltersBar<string>
        tree={filters}
        labelOf={(k) => labelOf(k)}
        onRemove={handleRemoveNode}
        onClear={() => setFilters(emptyTree<string>())}
        onSave={saveCurrentSegment}
        onSaveAs={saveAsNewSegment}
        saveDisabled={!isDirty}
        saveTitle={
          isDirty ? "שמור שינויים לפילוח הנוכחי" : "אין שינויים לשמור"
        }
      />

      {/* Body — kanban board or spreadsheet table. */}
      {view === "kanban" ? (
        <div className="flex-1 overflow-hidden border-t border-[var(--color-border-soft)]">
          <ContactsKanbanBoard
            contacts={filtered}
            statuses={statusNames}
            colorsOf={colorsOfStatus}
            relationCounts={relationCounts}
            canEdit={canEdit}
            onOpen={setOpenContact}
            onMove={handleKanbanMove}
            // Per-column add — opens the full new-contact dialog with the
            // column's status preset (applied on save).
            onAdd={setKanbanAddStatus}
          />
        </div>
      ) : (
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="scrollbar-modern flex-1 overflow-auto border-t border-[var(--color-border-soft)]"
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
              // Build either a flat list of <tr>s or a grouped list with a
              // header row at each transition. Inline IIFE keeps everything
              // local instead of leaking another piece of state.
              //
              // Spec 8 §21 — only the first `rowLimit` rows are mounted; the
              // next window mounts as the user scrolls near the end (or
              // presses "הצג עוד"). Group headers keep their full counts.
              const colSpan =
                visibleColumns.length + 1 + (selectionMode ? 1 : 0);
              const out: React.ReactNode[] = [];
              let runningIdx = 0;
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
                for (const c of rows) {
                  out.push(
                    renderContactRow(
                      c,
                      runningIdx++,
                      selected.has(c.id),
                      selectionMode,
                      visibleColumns,
                      customFields,
                      toggleOne,
                      setOpenContact,
                      setContactStatus,
                      cellEdit,
                      searchQuery,
                      statusMenuOptions,
                      colorsOfStatus,
                      projectOptions,
                      toggleProjectLink,
                    ),
                  );
                }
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

            {/* Add-a-contact row. Clicking it turns the row into editable
                cells rather than opening the dialog — the dialog is still one
                click away for anyone who wants the full form. */}
            {canEdit && draftOpen && (
              <DraftContactRow
                key={draftKey}
                visibleColumns={visibleColumns}
                customFields={customFields}
                selectionMode={selectionMode}
                saving={savingDraft}
                onSave={(values) => void saveDraftRow(values)}
                onCancel={() => setDraftOpen(false)}
              />
            )}
            {canEdit && !draftOpen && (
              <tr
                onClick={() => setDraftOpen(true)}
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
                    {ci === 0 ? (
                      <span className="flex items-center gap-3">
                        <span>הוסף איש קשר חדש...</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setNewContactOpen(true);
                          }}
                          className="text-[12.5px] text-[var(--color-primary-strong)] underline underline-offset-2"
                        >
                          בטופס מלא
                        </button>
                      </span>
                    ) : null}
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
          // The filtered rows, not every contact: the export used to ignore
          // the active tab, search and filter chain entirely.
          items={filtered}
          totalCount={contacts.length}
          columns={mergeColumnOrderWithCustomFields(
            DEFAULT_COLUMN_ORDER,
            customFields,
          ).map((key) =>
            // Aliases let an export with English headers ("Contact Person",
            // "Phone Number") map itself instead of leaving the user to pick
            // every column by hand.
            withContactImportAliases({ key, label: labelOf(key) }),
          )}
          getCellValue={valueOf}
          fileName="contacts.csv"
          subtitle="ייבוא או ייצוא של רשימת אנשי הקשר"
          importHelpText="גרור קובץ CSV / Excel של אנשי הקשר לכאן"
          requireAnyOf={{
            keys: ["fullName", "company", "phone", "email"],
            message:
              "יש להתאים לפחות אחת מהעמודות: שם מלא, שם העסק, טלפון או מייל — אחרת אין דרך לזהות את אנשי הקשר.",
          }}
          // Omitting onImport hides the import tab (export-only dialog).
          onImport={
            canEdit
              ? async (rows) => {
                  const res = await importContactsAction(
                    rows,
                    customFields.map((f) => ({ id: f.id })),
                  );
                  if (!res.error && res.created > 0) {
                    // Bulk insert bypasses the optimistic local state. Spec 8
                    // §21 — pull the fresh list in place rather than reloading
                    // the whole page (the dialog stays on its summary).
                    void listContactsAction().then((fresh) => {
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
        <NewContactDialog
          // Inherit the type from the active quick-filter tab so a contact
          // created from the "Suppliers" view is already a supplier.
          defaultType={
            activeTab === "הכל" ? undefined : TAB_TYPE[activeTab]
          }
          customFields={customFields}
          onClose={() => {
            setNewContactOpen(false);
            setKanbanAddStatus(null);
          }}
          // Closing is the dialog's job now (it calls onClose on success), so
          // this only reports whether the contact was actually created.
          onSave={(c, files) =>
            // Kanban per-column add — stamp the originating column's status.
            addContact(
              kanbanAddStatus ? { ...c, status: kanbanAddStatus } : c,
              files,
            )
          }
        />
      )}

      {openContact && (
        <ContactDrawer
          contact={openContact}
          allContacts={contacts}
          pipelines={pipelines}
          customFields={customFields}
          undoRef={undoRef}
          onSuccessToast={showToast}
          onErrorToast={setErrorToast}
          childrenRefreshKey={drawerChildrenRefresh}
          onMentionContactClick={(id) => {
            // Single-stack swap: replace the currently-open contact
            // with the clicked one. Avoids stacking two contact drawers
            // when the user mentions one contact from inside another.
            const found = contacts.find((c) => c.id === id);
            if (!found) return false;
            setOpenContact(found);
            return true;
          }}
          onClose={() => setOpenContact(null)}
          onDelete={() => {
            deleteContactsById([openContact.id]);
            setOpenContact(null);
          }}
          onSave={(patch) => editContact(openContact.id, patch, { silent: true })}
          onUploadFiles={async (contactId, files) => {
            const uploadErrors = await uploadContactFiles(contactId, files);
            if (uploadErrors.length) {
              setErrorToast(uploadErrors[0] ?? "העלאת קובץ נכשלה");
              return false;
            }
            setDrawerChildrenRefresh((v) => v + 1);
            return true;
          }}
        />
      )}

      {confirmBulkDelete && (
        <ConfirmDeleteDialog
          title="מחיקת אנשי קשר"
          message={`האם אתה בטוח שברצונך למחוק ${selected.size} ${
            selected.size === 1 ? "איש קשר" : "אנשי קשר"
          }? הם יועברו לסל המחזור ויישמרו בו 30 יום.`}
          onCancel={() => setConfirmBulkDelete(false)}
          onConfirm={() => {
            setConfirmBulkDelete(false);
            deleteSelected();
          }}
        />
      )}

      {addFieldOpen && (
        <AddCustomFieldDialog
          onClose={() => setAddFieldOpen(false)}
          onSave={(label, type) => {
            addCustomField(label, type);
            setAddFieldOpen(false);
          }}
        />
      )}

      {/* Dev Corrections §6 — status management dialog. onChanged keeps the
          table dropdown + kanban columns in sync live; onRenamed mirrors the
          server-side rename cascade in the local contacts state. */}
      {statusConfigOpen && (
        <ContactStatusConfigDialog
          initialStatuses={statusDefs}
          onClose={() => setStatusConfigOpen(false)}
          onChanged={setStatusDefs}
          onRenamed={(oldName, newName, cascadeIncomplete) => {
            setContacts((prev) =>
              prev.map((c) =>
                c.status === oldName
                  ? { ...c, status: newName as ContactStatus }
                  : c,
              ),
            );
            setOpenContact((cur) =>
              cur && cur.status === oldName
                ? { ...cur, status: newName as ContactStatus }
                : cur,
            );
            // Spec 8 §21 — the rename only partly carried over (the dialog
            // shows the warning): correct the rows from the database.
            if (cascadeIncomplete) void resyncStatusRows([oldName, newName]);
          }}
        />
      )}

      {editField && (
        <AddCustomFieldDialog
          initial={editField}
          onClose={() => setEditField(null)}
          onSave={(label, type) => {
            updateCustomField(editField.id, label, type);
            setEditField(null);
          }}
        />
      )}

      {/* Lee §9 — lead-source connection chooser. */}
      {leadSourceOpen && (
        <LeadSourceConnectDialog onClose={() => setLeadSourceOpen(false)} />
      )}

      {/* Contact groups / segments manager. The team's contacts are already
          in memory: they feed the rules' live "מתאימים כעת" count and the
          member picker, which then skips its own fetch (Spec 8 §9). */}
      {groupsOpen && (
        <ContactGroupsDialog
          initialGroups={groups}
          statusOptions={statusNames}
          contacts={contacts.map((c) => ({
            id: c.id,
            name: c.fullName,
            phone: c.phone ?? "",
            email: c.email ?? "",
            type: c.type,
            status: c.status,
          }))}
          onClose={() => setGroupsOpen(false)}
          onChanged={setGroups}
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
              {namePrompt === "segment" ? "שמור כסגמנט" : "פילוח חדש"}
            </h2>
            <p className="mt-1 text-[13px] text-[var(--color-fg-muted)]">
              {namePrompt === "segment"
                ? "יצירת פילוח חדש עם הסינונים הפעילים"
                : "הזן שם לפילוח החדש"}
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
        noun="אנשי קשר"
        onClearSelection={clearSelection}
        onDelete={() => setConfirmBulkDelete(true)}
        statusOptions={statusNames.map((name) => ({
          value: name,
          label: name,
          dot: colorsOfStatus(name).dot,
        }))}
        onStatusChange={(v) => setStatusForSelected(v as ContactStatus)}
        extras={
          canEdit ? (
            <AddToGroupMenu
              groups={groups}
              busy={addingToGroup}
              onAdd={(groupId) => void addSelectedToGroup(groupId)}
              onManage={() => setGroupsOpen(true)}
            />
          ) : undefined
        }
      />

      {/* Project-wide toast — see src/components/ui/Toast.tsx. */}
      <Toaster>
        {toast && <Toast {...toast} onDismiss={dismissToast} />}
      </Toaster>
    </div>
  );
}

/** Kanban board — one column per configured contact status; the same
 *  filtered rows the table renders, grouped by status. Dragging a card
 *  between columns runs the exact status-change path the table's status
 *  dropdown uses. */
function ContactsKanbanBoard({
  contacts,
  statuses,
  colorsOf,
  relationCounts,
  canEdit,
  onOpen,
  onMove,
  onAdd,
}: {
  contacts: Contact[];
  /** Configured status names, in configured order — the column source. */
  statuses: string[];
  colorsOf: (status: string) => StatusColors;
  /** Lee §6 — per-contact task/project/meeting counts for the card chips. */
  relationCounts?: Record<string, ContactRelationCounts>;
  canEdit: boolean;
  onOpen: (c: Contact) => void;
  onMove: (id: string, status: ContactStatus) => void;
  onAdd: (status: ContactStatus) => void;
}) {
  // Distance constraint keeps plain clicks (open drawer) from starting a drag.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );
  // Card currently being dragged — rendered in a DragOverlay so it floats
  // above the columns' overflow containers instead of being clipped.
  const [activeContact, setActiveContact] = React.useState<Contact | null>(
    null,
  );

  // Columns are built from the configured status list; any stray status found
  // on a contact gets an extra column appended so every card stays visible.
  const columns = React.useMemo(() => {
    const keys: string[] = [...statuses];
    for (const c of contacts) {
      if (!keys.includes(c.status)) keys.push(c.status);
    }
    return keys;
  }, [statuses, contacts]);

  const byStatus = React.useMemo(() => {
    const map = new Map<string, Contact[]>();
    for (const key of columns) map.set(key, []);
    for (const c of contacts) map.get(c.status)?.push(c);
    return map;
  }, [columns, contacts]);

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveContact(null);
    if (!canEdit) return;
    const { active, over } = event;
    if (!over) return;
    onMove(String(active.id), String(over.id) as ContactStatus);
  };

  return (
    <DndContext
      sensors={sensors}
      onDragStart={({ active }) =>
        setActiveContact(contacts.find((c) => c.id === active.id) ?? null)
      }
      onDragCancel={() => setActiveContact(null)}
      onDragEnd={handleDragEnd}
    >
      <div className="scrollbar-modern h-full overflow-x-auto overflow-y-hidden bg-[var(--color-bg-soft)]/40">
        <div className="flex h-full gap-4 px-4 py-6 sm:px-8">
          {columns.map((status) => (
            <ContactsKanbanColumn
              key={status}
              status={status}
              colors={colorsOf(status)}
              contacts={byStatus.get(status) ?? []}
              relationCounts={relationCounts}
              canEdit={canEdit}
              onOpen={onOpen}
              onAdd={() => onAdd(status as ContactStatus)}
            />
          ))}
        </div>
      </div>
      <DragOverlay dropAnimation={null}>
        {activeContact && (
          <article className="cursor-grabbing rounded-2xl border border-[var(--color-border-soft)] bg-white p-3 text-right shadow-[0_12px_32px_rgba(15,17,21,0.16)]">
            <ContactsKanbanCardBody
              contact={activeContact}
              counts={relationCounts?.[activeContact.id]}
            />
          </article>
        )}
      </DragOverlay>
    </DndContext>
  );
}

function ContactsKanbanColumn({
  status,
  colors,
  contacts,
  relationCounts,
  canEdit,
  onOpen,
  onAdd,
}: {
  status: string;
  colors: StatusColors;
  contacts: Contact[];
  relationCounts?: Record<string, ContactRelationCounts>;
  canEdit: boolean;
  onOpen: (c: Contact) => void;
  onAdd: () => void;
}) {
  const { isOver, setNodeRef } = useDroppable({
    id: status,
    disabled: !canEdit,
  });
  // Per-column collapse — same affordance as the projects board: the
  // column shrinks to a slim bar with a vertical label. Drops still land
  // (the droppable ref is the outer shell).
  const [collapsed, setCollapsed] = React.useState(false);
  // Spec 8 §21 — a big column mounts its cards a step at a time.
  const { limit: cardLimit, showMore: showMoreCards } = useIncrementalRows(
    status,
    KANBAN_WINDOW_STEP,
  );
  return (
    <div
      ref={setNodeRef}
      className={[
        "flex shrink-0 flex-col rounded-2xl bg-white p-3 ring-1 transition-[width,box-shadow]",
        collapsed ? "w-[64px] gap-4" : "w-[270px] gap-3",
        isOver
          ? "ring-2 ring-[var(--color-primary)]"
          : "ring-[var(--color-border-soft)]",
      ].join(" ")}
    >
      {collapsed ? (
        /* Collapsed — expand-arrows on top, then count above a vertical
           label (writing-mode) exactly like PipelinesView's KanbanColumn. */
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
              style={{ backgroundColor: colors.bg, color: colors.fg }}
            >
              {contacts.length}
            </span>
            <span
              className="inline-flex items-center justify-center rounded-full px-1 py-2.5 text-[12px] font-semibold"
              style={{
                backgroundColor: colors.bg,
                color: colors.fg,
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
      {/* Header — status pill + count badge, reusing the table's pill colors. */}
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="inline-flex items-center">
          <span
            className="inline-flex h-7 items-center rounded-full px-3 text-[12px] font-semibold"
            style={{ backgroundColor: colors.bg, color: colors.fg }}
          >
            {status}
          </span>
          <span
            className="grid h-7 min-w-7 place-items-center rounded-full px-2 text-[12px] font-bold"
            style={{ backgroundColor: colors.bg, color: colors.fg }}
          >
            {contacts.length}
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

      <div className="scrollbar-modern flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1 pb-1">
        {contacts.slice(0, cardLimit).map((c) => (
          <ContactsKanbanCard
            key={c.id}
            contact={c}
            counts={relationCounts?.[c.id]}
            canEdit={canEdit}
            onOpen={() => onOpen(c)}
          />
        ))}
        {contacts.length > cardLimit && (
          <MoreCardsButton
            hidden={contacts.length - cardLimit}
            onMore={showMoreCards}
          />
        )}
        {contacts.length === 0 && !canEdit && (
          <div className="grid flex-1 place-items-center rounded-xl border border-dashed border-[var(--color-border)] py-6 text-[12px] text-[var(--color-fg-subtle)]">
            אין אנשי קשר
          </div>
        )}
        {/* Add-contact affordance — mirrors PipelinesView's KanbanColumn:
            a dashed pill below the last card (or a taller empty-state
            block when the column is empty). Opens the full new-contact
            dialog preset to this column's status. */}
        {canEdit && (
            <button
              type="button"
              onClick={onAdd}
              className={[
                "group/empty flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--color-border)] text-[12px] text-[var(--color-fg-subtle)] transition-colors hover:border-[var(--color-primary)] hover:bg-[var(--color-primary-bg)] hover:text-[var(--color-primary-strong)]",
                contacts.length === 0 ? "flex-col py-6" : "py-2.5",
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
              <span className="font-medium">הוסף איש קשר</span>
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

function ContactsKanbanCard({
  contact,
  counts,
  canEdit,
  onOpen,
}: {
  contact: Contact;
  counts?: ContactRelationCounts;
  canEdit: boolean;
  onOpen: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: contact.id,
    disabled: !canEdit,
  });
  // Suppress the click that fires right after a drop so the drawer we just
  // dragged a card out of doesn't immediately re-open (see PipelinesView).
  const draggedRef = React.useRef(false);
  React.useEffect(() => {
    if (isDragging) draggedRef.current = true;
  }, [isDragging]);

  return (
    <article
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      onClick={() => {
        if (draggedRef.current) {
          draggedRef.current = false;
          return;
        }
        onOpen();
      }}
      className={[
        "rounded-2xl border border-[var(--color-border-soft)] bg-white p-3 text-right shadow-[0_1px_2px_rgba(15,17,21,0.04)] transition-shadow hover:shadow-[0_4px_12px_rgba(15,17,21,0.08)]",
        canEdit ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
        // The floating copy lives in the DragOverlay; dim the source in place.
        isDragging ? "opacity-40" : "",
      ].join(" ")}
    >
      <ContactsKanbanCardBody contact={contact} counts={counts} />
    </article>
  );
}

function ContactsKanbanCardBody({
  contact,
  counts,
}: {
  contact: Contact;
  counts?: ContactRelationCounts;
}) {
  const secondary = contact.phone || contact.email;
  // Lee §6 — relation chips: all three (tasks / projects / meetings) always
  // render for consistent scanning; chips with a zero count are dimmed so an
  // actively-connected contact still stands out at a glance.
  const c = counts ?? { tasks: 0, projects: 0, meetings: 0 };
  const chips = [
    { key: "tasks", count: c.tasks, label: "משימות פתוחות", icon: <CardTasksGlyph /> },
    { key: "projects", count: c.projects, label: "פרויקטים", icon: <CardProjectsGlyph /> },
    { key: "meetings", count: c.meetings, label: "פגישות", icon: <CardMeetingsGlyph /> },
  ] as const;
  return (
    <>
      <h4 className="line-clamp-2 text-[14px] font-bold text-[var(--color-fg)]">
        {contact.fullName || "—"}
      </h4>
      {contact.company && (
        <div className="mt-0.5 line-clamp-1 text-[12px] text-[var(--color-fg-muted)]">
          {contact.company}
        </div>
      )}
      {secondary && (
        <div className="mt-1 truncate text-[12px] text-[var(--color-fg-subtle)]">
          <span dir="ltr">{secondary}</span>
        </div>
      )}
      <div className="mt-1.5 flex items-center gap-2.5">
        {chips.map((chip) => (
          <span
            key={chip.key}
            title={`${chip.label}: ${chip.count}`}
            className={[
              "inline-flex items-center gap-1 text-[11px] tabular-nums",
              chip.count > 0
                ? "font-medium text-[var(--color-fg-muted)]"
                : "text-[var(--color-fg-subtle)] opacity-55",
            ].join(" ")}
          >
            {chip.icon}
            {chip.count}
          </span>
        ))}
      </div>
    </>
  );
}

/* Tiny 12px chip glyphs for the kanban card relation indicators. */
function CardTasksGlyph() {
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
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="m8.5 12.5 2.5 2.5 5-5.5" />
    </svg>
  );
}

function CardProjectsGlyph() {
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
      <path d="m12 2 9 5-9 5-9-5 9-5z" />
      <path d="m3 12.5 9 5 9-5" />
      <path d="m3 17 9 5 9-5" />
    </svg>
  );
}

function CardMeetingsGlyph() {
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
      <rect x="3" y="4" width="18" height="17" rx="3" />
      <path d="M3 9.5h18M8 2v4M16 2v4" />
    </svg>
  );
}

/** Lee §9 — plug/link glyph for the lead-source quick action. */
function PlugGlyph() {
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
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

function GroupsGlyph() {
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
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

// Hoisted to module scope: defining these inside NewContactDialog made them
// fresh component identities on every keystroke, so React remounted each
// <input> and focus was lost after one character.
const NC_INPUT_CLS =
  "h-11 w-full rounded-xl bg-[var(--color-bg-soft)] px-4 text-[14px] text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)] focus:ring-1 focus:ring-[var(--color-primary)]";

/** Spec 8 §8 — example values for the create-contact marketing fields. The
 *  Adset and Ad inputs both used to say "שם הקמפיין", and Medium repeated
 *  Source's example. */
const UTM_PLACEHOLDERS: Record<keyof ContactUtm, string> = {
  platform: "לדוגמא: facebook , google",
  source: "לדוגמא: אינסטגרם ממומן",
  medium: "לדוגמא: cpc , email",
  adset: "שם קבוצת המודעות",
  ad: "שם המודעה",
  creative: "שם הקריאייטיב",
  formName: "טופס יצירת קשר בתחתית העמוד",
  leadId: "FB-123156465",
  landingUrl: "example.com/thebex-lp-1",
};

function Field({
  label,
  required,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="mb-2 block text-right text-[13px] font-medium text-[var(--color-fg)]">
        {label}
        {required && <span className="text-[#FF2056]"> *</span>}
      </label>
      {children}
      {error && (
        <p className="mt-1 text-right text-[12px] font-medium text-[#FF2056]">
          {error}
        </p>
      )}
    </div>
  );
}

/** Collapsible form section (NewContactDialog). The body stays MOUNTED
 *  when collapsed (hidden via CSS) so field values are never lost by
 *  toggling — the same rule the UTM section always followed.
 *
 *  Only "פרטים כלליים" opens by default (client request, 2026-10-01); it holds
 *  every required field, so a collapsed section can never hide an error. */
function CollapsibleSection({
  title,
  defaultOpen = true,
  children,
}: {
  title: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <section>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between"
      >
        <h3 className="text-[16px] font-bold text-[var(--color-fg)]">
          {title}
        </h3>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="text-[var(--color-fg-muted)] transition-transform"
          style={{ transform: open ? "rotate(180deg)" : undefined }}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <div className={open ? "mt-4" : "hidden"}>{children}</div>
    </section>
  );
}

function NewContactDialog({
  onClose,
  onSave,
  initial,
  defaultType,
  customFields = [],
}: {
  onClose: () => void;
  // Awaited so the dialog can show its spinner during the server
  // round-trip, and so it knows when to close itself.
  //
  // Resolving (with anything but `false`) means saved — the dialog closes.
  // Resolve `false` or throw to keep it open with the user's input intact;
  // the dialog reports the failure itself.
  onSave: (
    c: ContactInput,
    files?: File[],
  ) => void | boolean | Promise<void | boolean>;
  initial?: Contact;
  defaultType?: ContactType;
  customFields?: CustomFieldDef[];
}) {
  const isEdit = !!initial;

  const [fullName, setFullName] = React.useState(initial?.fullName ?? "");
  const [company, setCompany] = React.useState(initial?.company ?? "");
  const [phone, setPhone] = React.useState(initial?.phone ?? "");
  const [email, setEmail] = React.useState(initial?.email ?? "");
  const [typeIdx, setTypeIdx] = React.useState(() => {
    const seed = initial?.type ?? defaultType;
    const i = seed ? TYPE_OPTIONS.findIndex((o) => o.value === seed) : 0;
    return i < 0 ? 0 : i;
  });
  const [birthday, setBirthday] = React.useState<string | null>(
    initial?.birthday ?? null,
  );
  const [customValues, setCustomValues] = React.useState<
    Record<string, CustomFieldValue>
  >(() => initial?.customFields ?? {});
  const [extendedInfo, setExtendedInfo] = React.useState(() => ({
    ...(initial?.extendedInfo ?? EMPTY_EXTENDED),
  }));
  const setExtended = (key: keyof typeof extendedInfo, value: string) =>
    setExtendedInfo((prev) => ({ ...prev, [key]: value }));
  const [utm, setUtm] = React.useState<ContactUtm>(
    () => initial?.utm ?? { ...EMPTY_UTM },
  );
  const [attachments, setAttachments] = React.useState<File[]>([]);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const birthdayTriggerRef = React.useRef<HTMLButtonElement>(null);
  const [birthdayPickerOpen, setBirthdayPickerOpen] = React.useState(false);
  const [birthdayAnchor, setBirthdayAnchor] = React.useState<DOMRect | null>(
    null,
  );
  // Editing an existing contact that is already missing required values shows
  // those errors straight away rather than waiting for the field to be
  // touched: the user opened this form to complete the record, so hiding what
  // is outstanding until they click into it defeats the point. A brand-new
  // contact still starts clean — every field would otherwise open in red.
  const [touched, setTouched] = React.useState<Record<string, boolean>>(() =>
    initial
      ? Object.fromEntries(
          missingRequiredContactKeys(initial).map((k) => [k, true]),
        )
      : {},
  );

  const markTouched = (k: string) =>
    setTouched((prev) => ({ ...prev, [k]: true }));

  // Per-field validity → inline red error message. Required fields
  // per the spec: Full Name, Email, Phone, Contact Type. Company is
  // optional — the user may be a freelance contact with no employer.
  const errors = {
    fullName: !fullName.trim() ? "שם מלא הוא שדה חובה" : "",
    company: "",
    phone: !phone.trim()
      ? "טלפון הוא שדה חובה"
      : !isPhone(phone)
        ? "מספר טלפון לא תקין"
        : "",
    email: !email.trim()
      ? "מייל הוא שדה חובה"
      : !isEmail(email)
        ? "כתובת מייל לא תקינה"
        : "",
  };

  const valid =
    !errors.fullName && !errors.phone && !errors.email && typeIdx >= 0;

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Local submitting state so we can show a spinner inside the submit
  // button while the parent's async onSave runs. The button switches to
  // "spinner only" (no text, no icon) until the promise resolves.
  const [submitting, setSubmitting] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  // Synchronous latch. `submitting` is React state, so two clicks landing
  // before the re-render both read it as false and both submit — which is
  // how one contact becomes two.
  const inFlightRef = React.useRef(false);

  const submit = async () => {
    setTouched({ fullName: true, company: true, phone: true, email: true });
    if (!valid || inFlightRef.current) return;
    inFlightRef.current = true;
    setSaveError(null);
    setSubmitting(true);
    try {
      const result = await onSave({
      fullName: fullName.trim(),
      company: company.trim(),
      phone: phone.trim(),
      email: email.trim(),
      type: TYPE_OPTIONS[typeIdx].value,
      // Undefined for a new contact → the team's new-lead status (Spec 8 §10).
      status: initial?.status,
      linkedProcesses: initial?.linkedProcesses ?? "-",
      hasWhatsapp: initial?.hasWhatsapp ?? false,
      birthday,
      customFields: customValues,
      extendedInfo,
      utm,
    }, attachments);
      // The dialog closes itself rather than trusting the parent to run a
      // statement after its own await. That indirection is what left this
      // dialog open after a successful save: anything that rejected midway
      // skipped the parent's close, the click handler swallowed the rejection,
      // and every further click wrote another contact.
      //
      // An explicit `false` means the save did not happen — stay open so the
      // typed data isn't lost.
      if (result !== false) {
        // Leave the latch closed — the dialog is unmounting, and releasing it
        // would re-arm the button for the frames before that happens.
        onClose();
        return;
      }
      setSaveError("שמירת איש הקשר נכשלה. נסו שוב.");
    } catch (err) {
      console.error("[contacts] save failed", err);
      setSaveError(
        err instanceof Error && err.message.trim()
          ? err.message
          : "שמירת איש הקשר נכשלה. נסו שוב.",
      );
    }
    // Reached only when the save failed: re-arm so the user can correct and
    // retry. (Deliberately not a `finally` — that would also run on the
    // success path, which must stay latched.)
    inFlightRef.current = false;
    setSubmitting(false);
  };

  const inputCls = NC_INPUT_CLS;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? "עריכת איש קשר" : "הוספת איש קשר חדש"}
      onClick={onClose}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--color-border-soft)] px-6 py-5">
          <h2 className="text-[20px] font-bold text-[var(--color-fg)]">
            {isEdit ? "עריכת איש קשר" : "הוספת איש קשר חדש"}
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

        {/* Scrollable body */}
        <div className="scrollbar-modern flex-1 space-y-8 overflow-y-auto px-6 py-6">
          {/* General */}
          <CollapsibleSection title="פרטים כלליים">
            <div className="grid grid-cols-2 gap-4">
              <Field label="שם מלא" required error={touched.fullName ? errors.fullName : ""}>
                <input
                  className={inputCls}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  onBlur={() => markTouched("fullName")}
                  placeholder="ישראל ישראלי"
                />
              </Field>
              {/* Company is OPTIONAL per the spec (a contact may be
                  a freelancer with no employer). The asterisk is
                  removed and the field no longer blocks `valid`. */}
              <Field label="שם העסק">
                <input
                  className={inputCls}
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="שם העסק (אופציונלי)"
                />
              </Field>
              <Field label="טלפון" required error={touched.phone ? errors.phone : ""}>
                <input
                  dir="ltr"
                  inputMode="tel"
                  className={`${inputCls} text-right`}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  onBlur={() => markTouched("phone")}
                  placeholder="050-1234657"
                />
              </Field>
              <Field label="מייל" required error={touched.email ? errors.email : ""}>
                <input
                  dir="ltr"
                  type="email"
                  className={`${inputCls} text-right`}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onBlur={() => markTouched("email")}
                  placeholder="mymail@mail.com"
                />
              </Field>
            </div>
            <div className="mt-4">
              <label className="mb-2 block text-right text-[13px] font-medium text-[var(--color-fg)]">
                סוג איש קשר<span className="text-[#FF2056]">*</span>
              </label>
              <div className="flex gap-1 rounded-xl bg-[var(--color-bg-soft)] p-1">
                {TYPE_OPTIONS.map((o, i) => (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => setTypeIdx(i)}
                    className={[
                      "flex-1 rounded-lg px-1 py-2.5 text-[12px] leading-tight font-medium transition-colors sm:text-[13px]",
                      i === typeIdx
                        ? "bg-white text-[var(--color-primary-strong)] shadow-[0_1px_3px_rgba(15,17,21,0.08)]"
                        : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
                    ].join(" ")}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          </CollapsibleSection>

          {/* Address */}
          <CollapsibleSection title="פרטי הכתובת" defaultOpen={false}>
            <div className="grid grid-cols-2 gap-4">
              <Field label="עיר / ישוב">
                <input
                  className={inputCls}
                  value={extendedInfo.city}
                  onChange={(e) => setExtended("city", e.target.value)}
                  placeholder="תל אביב"
                />
              </Field>
              <Field label="כתובת (רחוב ומספר)">
                <input
                  className={inputCls}
                  value={extendedInfo.street}
                  onChange={(e) => setExtended("street", e.target.value)}
                  placeholder="החשמונאים 100"
                />
              </Field>
              <Field label="מיקוד">
                <input
                  className={inputCls}
                  value={extendedInfo.zip}
                  onChange={(e) => setExtended("zip", e.target.value)}
                  placeholder="1234657"
                />
              </Field>
              <Field label="פקס">
                <input
                  className={inputCls}
                  value={extendedInfo.fax}
                  onChange={(e) => setExtended("fax", e.target.value)}
                  placeholder="פקס"
                />
              </Field>
            </div>
          </CollapsibleSection>

          {/* Financial */}
          <CollapsibleSection title="הגדרות מערכת פיננסיות" defaultOpen={false}>
            <label className="mb-2 block text-right text-[13px] font-medium text-[var(--color-fg)]">
              פרטי חשבון בנק
            </label>
            <div className="grid grid-cols-3 gap-3">
              <input
                className={inputCls}
                value={extendedInfo.bankName}
                onChange={(e) => setExtended("bankName", e.target.value)}
                placeholder="בנק הפועלים (12)"
              />
              <input
                className={inputCls}
                value={extendedInfo.bankBranch}
                onChange={(e) => setExtended("bankBranch", e.target.value)}
                placeholder="סניף 334"
              />
              <input
                className={inputCls}
                value={extendedInfo.bankAccount}
                onChange={(e) => setExtended("bankAccount", e.target.value)}
                placeholder="חשבון 123465"
              />
            </div>
          </CollapsibleSection>

          {/* UTM — like every section, stays MOUNTED when collapsed so
              collapsing does not clear values (per dev punch-list).
              Spec 8 §8 — labels come from CONTACT_UTM_COLUMNS (Hebrew only),
              so this form, the table headers and the drawer cannot drift. */}
          <CollapsibleSection title="מידע שיווקי ומקורות הגעה" defaultOpen={false}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {CONTACT_UTM_COLUMNS.map((c) => (
                <Field key={c.key} label={c.label}>
                  <input
                    className={inputCls}
                    value={utm[c.field]}
                    onChange={(e) => {
                      const v = e.target.value;
                      setUtm((u) => ({ ...u, [c.field]: v }));
                    }}
                    placeholder={UTM_PLACEHOLDERS[c.field]}
                  />
                </Field>
              ))}
            </div>
          </CollapsibleSection>

          {/* Custom */}
          <CollapsibleSection title="שדות מותאמים אישית" defaultOpen={false}>
            <div className="grid grid-cols-2 gap-4">
              <Field label="תאריך יום הולדת">
                <DatePickerTrigger
                  value={birthday}
                  triggerRef={birthdayTriggerRef}
                  onOpen={() => {
                    setBirthdayAnchor(
                      birthdayTriggerRef.current?.getBoundingClientRect() ??
                        null,
                    );
                    setBirthdayPickerOpen(true);
                  }}
                />
                {birthdayPickerOpen && (
                  <DatePicker
                    value={(birthday ?? "").split("T")[0] || null}
                    time={((birthday ?? "").split("T")[1] ?? "09:00").slice(
                      0,
                      5,
                    )}
                    initialWithTime={(birthday ?? "").includes("T")}
                    anchorRect={birthdayAnchor}
                    onChange={(d, t) =>
                      setBirthday(d ? (t ? `${d}T${t}` : d) : null)
                    }
                    onClose={() => setBirthdayPickerOpen(false)}
                  />
                )}
              </Field>
              {customFields.map((cf) => (
                <Field key={cf.id} label={cf.label}>
                  <CustomFieldInput
                    field={cf}
                    value={customValues[cf.id] ?? null}
                    onChange={(v) =>
                      setCustomValues((prev) => ({ ...prev, [cf.id]: v }))
                    }
                  />
                </Field>
              ))}
            </div>
          </CollapsibleSection>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between border-t border-[var(--color-border-soft)] px-6 py-4">
          <div className="flex min-w-0 items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ALLOWED_ATTACHMENT_ACCEPT}
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files
                  ? Array.from(e.target.files)
                  : [];
                // Spec 8 — accept= is only a UI hint, so also run the
                // post-pick validator before queueing the upload. We
                // silently drop invalid picks here (no toast surface in
                // this dialog); the server upload action rejects them
                // anyway, and the OS file picker already filtered via
                // `accept=` for most users.
                const valid = picked.filter(
                  (f) => validateAttachmentFile(f) === null,
                );
                if (valid.length)
                  setAttachments((prev) => [...prev, ...valid]);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl border border-[var(--color-border)] bg-white px-5 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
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
                <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
              </svg>
              <span>צרף קבצים</span>
            </button>
            {attachments.length > 0 && (
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {attachments.map((f, i) => (
                  <span
                    key={`${f.name}-${i}`}
                    className="inline-flex max-w-[160px] items-center gap-1 rounded-full bg-[var(--color-bg-soft)] py-1 ps-2.5 pe-1 text-[12px] text-[var(--color-fg)]"
                  >
                    <span className="truncate">{f.name}</span>
                    <button
                      type="button"
                      aria-label={`הסר ${f.name}`}
                      onClick={() =>
                        setAttachments((prev) =>
                          prev.filter((_, idx) => idx !== i),
                        )
                      }
                      className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-[var(--color-fg-subtle)] transition-colors hover:bg-white hover:text-[#FF2056]"
                    >
                      <svg
                        width="9"
                        height="9"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <path d="M18 6 6 18M6 6l12 12" />
                      </svg>
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
          {/* A failed save says so here rather than vanishing into an
              unhandled rejection, which is what made a stuck dialog look
              like a stuck button. */}
          {saveError && (
            <p
              role="alert"
              className="me-3 flex-1 text-[13px] font-medium text-[#E11D48]"
            >
              {saveError}
            </p>
          )}
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!valid || submitting}
            aria-busy={submitting || undefined}
            className="relative h-11 rounded-xl bg-[var(--color-fg)] px-6 text-[14px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className={submitting ? "invisible" : ""}>
              {isEdit ? "שמור שינויים" : "שמור איש קשר"}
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

function ConfirmDeleteDialog({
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

function CalendarGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="18" height="16" rx="2.5" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  );
}

function DatePickerTrigger({
  value,
  onOpen,
  triggerRef,
}: {
  value: string | null;
  onOpen: () => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
}) {
  return (
    <button
      ref={triggerRef}
      type="button"
      onClick={onOpen}
      className="flex h-11 w-full items-center justify-between rounded-xl bg-[var(--color-bg-soft)] px-3 text-right text-[14px] transition-colors"
    >
      <span
        className={
          value
            ? "text-[var(--color-fg)]"
            : "text-[var(--color-fg-subtle)]"
        }
      >
        {value ? fmtTriggerDate(value) : "בחר תאריך"}
      </span>
      <span
        aria-hidden="true"
        className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)]"
      >
        <CalendarGlyph />
      </span>
    </button>
  );
}

function CustomFieldInput({
  field,
  value,
  onChange,
}: {
  field: CustomFieldDef;
  value: CustomFieldValue;
  onChange: (v: CustomFieldValue) => void;
}) {
  const inputCls = NC_INPUT_CLS;
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [anchor, setAnchor] = React.useState<DOMRect | null>(null);
  const [numericError, setNumericError] = React.useState("");

  if (field.type === "date") {
    const raw = value ? String(value) : "";
    const [datePart, timePart] = raw.split("T");
    return (
      <>
        <DatePickerTrigger
          value={raw || null}
          triggerRef={triggerRef}
          onOpen={() => {
            setAnchor(triggerRef.current?.getBoundingClientRect() ?? null);
            setPickerOpen(true);
          }}
        />
        {pickerOpen && (
          <DatePicker
            value={datePart || null}
            time={timePart || "09:00"}
            initialWithTime={!!timePart}
            anchorRect={anchor}
            onChange={(d, t) =>
              onChange(d ? (t ? `${d}T${t}` : d) : null)
            }
            onClose={() => setPickerOpen(false)}
          />
        )}
      </>
    );
  }

  if (field.type === "number") {
    return (
      <>
        <input
          inputMode="decimal"
          className={inputCls}
          value={value === null || value === undefined ? "" : String(value)}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === "") {
              setNumericError("");
              onChange(null);
              return;
            }
            const n = Number(raw);
            if (Number.isNaN(n)) {
              setNumericError("חובה להזין מספר תקין");
              return;
            }
            setNumericError("");
            onChange(n);
          }}
          placeholder="הכנס מספר"
        />
        {numericError && (
          <p className="mt-1 text-right text-[12px] font-medium text-[#FF2056]">
            {numericError}
          </p>
        )}
      </>
    );
  }

  // text
  return (
    <input
      className={inputCls}
      value={value === null || value === undefined ? "" : String(value)}
      onChange={(e) => onChange(e.target.value)}
      placeholder="הכנס ערך"
    />
  );
}

const NO_CONTACTS: Contact[] = [];
const NO_ITEMS: PipelineItem[] = [];
const NO_TASKS: Task[] = [];

/** Exported so other views (PipelinesView, DocumentsView, TasksView)
 *  can mount the same full contact drawer as an overlay on top of their
 *  own page, instead of navigating to the contacts route. */
export function ContactDrawer({
  contact,
  allContacts = NO_CONTACTS,
  pipelines = [],
  opportunities,
  tasks,
  customFields = [],
  onClose,
  onDelete,
  onSave,
  onUploadFiles,
  undoRef,
  onSuccessToast,
  onErrorToast,
  childrenRefreshKey,
  onMentionContactClick,
  initialSection,
}: {
  contact: Contact;
  allContacts?: Contact[];
  pipelines?: Pipeline[];
  opportunities?: PipelineItem[];
  tasks?: Task[];
  customFields?: CustomFieldDef[];
  onClose: () => void;
  onDelete: () => void;
  onSave: (patch: Partial<ContactInput>) => void;
  onUploadFiles: (contactId: string, files: File[]) => Promise<boolean>;
  undoRef: React.MutableRefObject<(() => void) | null>;
  onSuccessToast: (message: string, undoable?: boolean) => void;
  onErrorToast: (message: string) => void;
  childrenRefreshKey: number;
  onMentionContactClick?: (id: string) => boolean | void;
  /** Spec 8 §14 — a ContactDrawerPanel `data-section-key` ("tasks",
   *  "documents", …) to open on: expanded and scrolled into view once the
   *  panel has rendered it. WhatsApp's "N משימות" badge lands on "tasks". */
  initialSection?: string;
}) {
  const canEdit = useCanEdit("contacts");

  // Spec 8 §21 — the team's projects + tasks (for the @-mentions and the
  // panel's sections) come from the shared browser cache when the host
  // doesn't hand them in — and no host does any more. Loaded when a drawer
  // first opens, then reused by every later drawer.
  const lazyItemList = useLazyList(
    lazyProjectItems,
    opportunities === undefined,
  );
  const lazyTaskList = useLazyList(lazyTasks, tasks === undefined);
  const drawerOpportunities = opportunities ?? lazyItemList ?? NO_ITEMS;
  const drawerTasks = tasks ?? lazyTaskList ?? NO_TASKS;
  const mentionOptions = React.useMemo(
    () =>
      buildMentionOptions({
        contacts: allContacts,
        opportunities: drawerOpportunities,
        tasks: drawerTasks,
      }),
    [allContacts, drawerOpportunities, drawerTasks],
  );

  // Spec 8 §14 — open on a given section. The panel shows a skeleton until
  // the contact's children load, so the section may not exist yet: watch the
  // drawer until it appears, expand it if collapsed, bring it into view. Once
  // per contact.
  const panelRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const root = panelRef.current;
    if (!initialSection || !root) return;
    const land = () => {
      const section = root.querySelector<HTMLElement>(
        `[data-section-key="${initialSection}"]`,
      );
      if (!section) return false;
      section
        .querySelector<HTMLElement>('[role="button"][aria-expanded="false"]')
        ?.click();
      section.scrollIntoView({ behavior: "smooth", block: "start" });
      return true;
    };
    if (land()) return;
    const observer = new MutationObserver(() => {
      if (land()) observer.disconnect();
    });
    observer.observe(root, { childList: true, subtree: true });
    const giveUp = window.setTimeout(() => observer.disconnect(), 8000);
    return () => {
      observer.disconnect();
      window.clearTimeout(giveUp);
    };
  }, [initialSection, contact.id]);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  // Strip everything but digits/leading '+' so tel:/wa.me get clean values.
  const cleanPhone = contact.phone.replace(/[^0-9+]/g, "");
  const waPhone = contact.phone.replace(/[^0-9]/g, "");

  // User-controlled drawer width. Resets to default per open by design.
  const { width: drawerWidth, startResize } = useDrawerResize();

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const initial = (contact.fullName || "?").trim().charAt(0);
  // Mirrors Tasks / Documents header convention: first 4 chars of the
  // UUID surfaced as an "ID-" badge so users can reference the record
  // in conversations without exposing the full GUID. Optimistic temp
  // ids (e.g. `tmp_…`) render as "—" until the server hands us a real
  // id.
  const shortContactId = contact.id.startsWith("tmp_")
    ? "—"
    : contact.id.slice(0, 4);

  return (
    <>
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`כרטיס ${contact.fullName}`}
      onClick={onClose}
      className="dialog-anim-backdrop fixed inset-0 z-[80] bg-black/40 backdrop-blur-sm"
    >
      <div
        ref={panelRef}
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
            {/* Name + avatar (RTL start → right). */}
            <div className="flex min-w-0 items-start gap-3">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[var(--color-fg)] text-[18px] font-bold text-white">
                {initial}
              </span>
              <div className="min-w-0 text-right">
                <h2 className="truncate text-[20px] font-bold text-[var(--color-fg)]">
                  {contact.fullName}
                </h2>
                <p className="mt-0.5 truncate text-[13px] text-[var(--color-fg-muted)]">
                  {contact.company} - {contactTypeLabel(contact.type)}
                </p>
                {/* ID + creation date — same chrome the Tasks and
                    Documents drawer headers use, so the three modules
                    share one identity row pattern. Pipe separators in
                    a muted color keep the row readable on the narrow
                    drawer. */}
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--color-fg-muted)]">
                  <span className="text-[11px]">ID-{shortContactId}</span>
                  <span className="text-[var(--color-fg-subtle)]">|</span>
                  <span className="text-[11px]">
                    נוצר ב-{fmtDate(contact.createdAt)}
                  </span>
                </div>
              </div>
            </div>

            {/* Close / delete controls (RTL end → left). */}
            <div className="flex shrink-0 items-center gap-3">
              {canEdit && confirmDelete && (
                <div className="inline-flex h-9 shrink-0 items-center overflow-hidden whitespace-nowrap rounded-full border border-[var(--color-border)]">
                  <button
                    type="button"
                    onClick={onDelete}
                    className="inline-flex h-full items-center gap-1.5 bg-[#FF2056] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#e01b4c]"
                  >
                    <span>אישור מחיקה</span>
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
                      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="h-full bg-white px-3.5 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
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
                    aria-label="מחק איש קשר"
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] transition-colors hover:text-[#FF2056]"
                  >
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
                      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                    </svg>
                  </button>
                  <span className="h-6 w-px bg-[var(--color-border)]" />
                </>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="סגור"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
              >
                <svg
                  width="15"
                  height="15"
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
          </div>

          {/* Missing-required notice. The card is where someone lands after
              spotting the marker in the grid, so it has to say the same thing
              — and offer the fix, rather than leaving them to hunt for it. */}
          {missingRequiredLabels(contact).length > 0 && (
            <div className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-[#FFF1F3] px-3.5 py-2.5 text-[13px] text-[#9F1239] shadow-[inset_0_0_0_1px_#FDA4AF]">
              <span className="flex items-center gap-2">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" className="shrink-0">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 8v4.5M12 16h.01" />
                </svg>
                <span>
                  חסרים שדות חובה: {missingRequiredLabels(contact).join(", ")}
                </span>
              </span>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="shrink-0 font-semibold underline underline-offset-2"
                >
                  השלמה
                </button>
              )}
            </div>
          )}

          {/* Contact action chips — DOM reversed for RTL so screen order is email → phone → WhatsApp */}
          <div className="mt-4 flex items-center gap-2 pr-[60px]">
            <a
              href={waPhone ? `https://wa.me/${waPhone}` : "#"}
              target="_blank"
              rel="noopener noreferrer"
              aria-disabled={!waPhone}
              onClick={(e) => {
                if (!waPhone) e.preventDefault();
              }}
              className={[
                "inline-flex h-9 shrink-0 items-center gap-2 rounded-full bg-[#E8F9F1] px-4 text-[13px] font-medium text-[#25D366] transition-opacity",
                waPhone ? "hover:opacity-90" : "cursor-not-allowed opacity-50",
              ].join(" ")}
            >
              <WhatsappGlyph />
              <span>וואטסאפ</span>
            </a>
            <a
              href={cleanPhone ? `tel:${cleanPhone}` : "#"}
              aria-label="טלפון"
              aria-disabled={!cleanPhone}
              onClick={(e) => {
                if (!cleanPhone) e.preventDefault();
              }}
              className={[
                "grid h-9 w-9 shrink-0 place-items-center rounded-[12px] bg-[#F1F5F9] text-[var(--color-fg)] transition-colors",
                cleanPhone ? "hover:bg-[#E8EBEF]" : "cursor-not-allowed opacity-50",
              ].join(" ")}
            >
              <PhoneGlyph size={16} />
            </a>
            <a
              href={contact.email ? `mailto:${contact.email}` : "#"}
              aria-label="מייל"
              aria-disabled={!contact.email}
              onClick={(e) => {
                if (!contact.email) e.preventDefault();
              }}
              className={[
                "grid h-9 w-9 shrink-0 place-items-center rounded-[12px] bg-[#F1F5F9] text-[var(--color-fg)] transition-colors",
                contact.email
                  ? "hover:bg-[#E8EBEF]"
                  : "cursor-not-allowed opacity-50",
              ].join(" ")}
            >
              <MailIcon size={16} />
            </a>
          </div>
        </div>

        {/* Body — fixed frame; the activity feed inside scrolls on its own. */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-4">
          <ContactDrawerPanel
            key={contact.id}
            contact={contact}
            customFields={customFields}
            onSave={onSave}
            onEdit={() => setEditing(true)}
            mentionOptions={mentionOptions}
            undoRef={undoRef}
            onSuccessToast={onSuccessToast}
            onErrorToast={onErrorToast}
            childrenRefreshKey={childrenRefreshKey}
            onMentionContactClick={onMentionContactClick}
            allContacts={allContacts}
            pipelines={pipelines}
            tasks={drawerTasks}
            opportunities={drawerOpportunities}
          />

        </div>
      </div>
    </div>

    {editing && (
      <NewContactDialog
        initial={contact}
        onClose={() => setEditing(false)}
        onSave={async (patch, files) => {
          onSave(patch);
          if (files?.length) {
            try {
              const ok = await onUploadFiles(contact.id, files);
              if (ok) onSuccessToast("הפעולה בוצעה בהצלחה");
            } catch (err) {
              // The edit itself is already applied — a failed attachment must
              // not keep the dialog open and invite a second save.
              console.error("[contacts] attachment upload failed", err);
              onErrorToast("השינויים נשמרו, אך העלאת הקובץ נכשלה");
            }
          }
          setEditing(false);
        }}
      />
    )}
    </>
  );
}

/**
 * Styling for a cell whose required value is missing.
 *
 * A thin border plus a wash — deliberately quiet. This state is common and
 * usually transient (a lead arrives from a webhook with no email, someone is
 * still typing the row), so it has to read as "outstanding", not "error".
 * `inset` ring rather than a border so the table's grid lines stay aligned.
 */
const MISSING_CELL_CLS =
  "bg-[#FFF1F3] shadow-[inset_0_0_0_1px_#FDA4AF] rounded-[6px]";

/** Placeholder shown instead of an empty value in a missing required cell. */
function MissingFieldMarker({ colKey }: { colKey: string }) {
  const label = CONTACT_TABLE_COLUMN_LABELS[colKey] ?? "";
  return (
    <span
      className="flex items-center gap-1.5 text-[13px] font-medium text-[#E11D48]"
      title={`${label} הוא שדה חובה וטרם מולא`}
    >
      <svg
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        aria-hidden="true"
        className="shrink-0"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v4.5M12 16h.01" />
      </svg>
      <span>חסר {label}</span>
    </span>
  );
}

type CellEdit = {
  editingCell: { id: string; col: string } | null;
  start: (c: Contact, col: string) => void;
  commit: (c: Contact, col: string, raw: string) => void;
  cancel: () => void;
};

/**
 * The "type a new contact straight into the grid" row.
 *
 * Sits under the last row and starts as a single "+ הוספת איש קשר" affordance.
 * Activating it turns the row into editable cells that behave exactly like the
 * inline editors above, so there is nothing new to learn — the difference is
 * that nothing is persisted until the row is explicitly saved.
 *
 * Saving is explicit (the ✓ button / Enter on a filled row) rather than
 * autosaving on the first typed cell: a grid that creates records as a
 * side-effect of clicking around produces junk contacts, and a half-row the
 * user abandons should cost nothing.
 *
 * Required fields are surfaced but never block the save — the same rule the
 * rest of the app follows. A row saved without a phone number keeps its
 * marker in the grid until someone fills it in.
 */
function DraftContactRow({
  visibleColumns,
  customFields,
  selectionMode,
  saving,
  onSave,
  onCancel,
}: {
  visibleColumns: { key: string; label: string }[];
  customFields: CustomFieldDef[];
  selectionMode: boolean;
  saving: boolean;
  onSave: (values: Record<string, string>) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [editingCol, setEditingCol] = React.useState<string | null>(
    // Open the name for typing immediately — the row exists because the user
    // asked to add a contact, so making them click once more is friction.
    visibleColumns[0]?.key ?? null,
  );
  // Spec 8 §10 — the team's statuses, not the six original names.
  const teamStatuses = useContactStatuses();
  const statusOptions = React.useMemo(
    () => (teamStatuses ?? []).map((s) => ({ value: s.name, label: s.name })),
    [teamStatuses],
  );

  // Same rule the importer applies: a row is a contact once it carries
  // anything that could identify a person.
  const identified = ["fullName", "company", "phone", "email"].some((k) =>
    (values[k] ?? "").trim(),
  );

  const commit = (colKey: string, raw: string) => {
    setEditingCol(null);
    setValues((v) => ({ ...v, [colKey]: raw }));
  };

  return (
    <tr
      className="bg-[var(--color-primary-bg)]/25 text-[14px]"
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
    >
      {selectionMode && <Td />}
      <Td className="whitespace-nowrap text-center">
        <span className="flex items-center justify-center gap-1">
          <button
            type="button"
            onClick={() => identified && onSave(values)}
            disabled={!identified || saving}
            aria-label="שמירת איש הקשר"
            title={
              identified
                ? "שמירה"
                : "יש למלא שם, טלפון, מייל או שם עסק כדי לשמור"
            }
            className="grid h-7 w-7 place-items-center rounded-full bg-[var(--color-primary)] text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </button>
          <button
            type="button"
            onClick={onCancel}
            aria-label="ביטול"
            className="grid h-7 w-7 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </span>
      </Td>

      {visibleColumns.map((col) => {
        const value = values[col.key] ?? "";
        // Read-only in the grid: `createdAt` is stamped by the server on save,
        // and a project link cannot be made before the contact exists — typing
        // one here only stored a string that linked nothing. Link the project
        // from the contact's card once it is saved.
        const inert =
          col.key === "createdAt" || col.key === "linkedProcesses";
        const missing = isRequiredFieldMissing(values, col.key);
        const ltr = col.key === "email" || col.key === "phone";
        return (
          <Td
            key={col.key}
            className={[
              ltr && !missing ? "text-left" : "",
              missing ? MISSING_CELL_CLS : "",
            ].join(" ")}
            dir={ltr && !missing ? "ltr" : undefined}
          >
            {inert ? (
              <span className="text-[var(--color-fg-subtle)]">—</span>
            ) : (
              <InlineEditCell
                editing={editingCol === col.key}
                editable
                display={
                  value ? (
                    <span className="truncate">{value}</span>
                  ) : missing ? (
                    <MissingFieldMarker colKey={col.key} />
                  ) : (
                    <span className="text-[var(--color-fg-subtle)]">
                      {col.label}
                    </span>
                  )
                }
                value={value}
                kind={
                  col.key === "status"
                    ? "select"
                    : contactColKind(col.key, customFields)
                }
                options={
                  col.key === "type"
                    ? CONTACT_TYPE_OPTIONS
                    : col.key === "status"
                      ? statusOptions
                      : undefined
                }
                dir={ltr ? "ltr" : undefined}
                placeholder={col.label}
                onStart={() => setEditingCol(col.key)}
                onCommit={(raw) => commit(col.key, raw)}
                onCancel={() => setEditingCol(null)}
              />
            )}
          </Td>
        );
      })}
    </tr>
  );
}

function renderContactRow(
  c: Contact,
  idx: number,
  isSelected: boolean,
  selectionMode: boolean,
  visibleColumns: { key: string; label: string }[],
  customFields: CustomFieldDef[],
  toggleOne: (id: string) => void,
  setOpenContact: (c: Contact) => void,
  setContactStatus: (id: string, s: ContactStatus) => void,
  cellEdit: CellEdit,
  query: string,
  statusOptions: { value: string; label: string }[],
  statusColorsOf: (s: string) => StatusColors,
  projectOptions: ProjectOption[],
  onToggleProject: (
    projectId: string,
    nextContactId: string | null,
  ) => Promise<void>,
): React.ReactNode {
  return (
    <tr
      key={c.id}
      onClick={(e) => {
        // Selection mode: clicking anywhere on the row (outside an interactive
        // control) toggles selection. Otherwise the row itself does nothing —
        // the name cell opens the drawer and other cells edit inline.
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
            ariaLabel={`בחר ${c.fullName}`}
          />
        </Td>
      )}
      <Td className="text-center text-[var(--color-fg-subtle)]">{idx + 1}</Td>
      {visibleColumns.map((col) => (
        <BodyCell
          key={col.key}
          colKey={col.key}
          contact={c}
          customFields={customFields}
          selectionMode={selectionMode}
          editing={
            cellEdit.editingCell?.id === c.id &&
            cellEdit.editingCell?.col === col.key
          }
          statusOptions={statusOptions}
          statusColorsOf={statusColorsOf}
          onStatusChange={(s) => setContactStatus(c.id, s as ContactStatus)}
          onOpenDrawer={() => setOpenContact(c)}
          onEditStart={() => cellEdit.start(c, col.key)}
          onEditCommit={(raw) => cellEdit.commit(c, col.key, raw)}
          onEditCancel={cellEdit.cancel}
          query={query}
          projectOptions={projectOptions}
          onToggleProject={onToggleProject}
        />
      ))}
    </tr>
  );
}

const CONTACT_TYPE_OPTIONS: EditOption[] = CONTACT_TYPES.map((t) => ({
  value: t.value,
  label: t.label,
}));

function contactColKind(
  colKey: string,
  customFields: CustomFieldDef[],
): EditKind {
  if (colKey === "type") return "select";
  if (colKey === "phone") return "tel";
  if (colKey === "birthday") return "date";
  const cf = customFields.find((f) => f.id === colKey);
  if (cf) return cf.type === "number" ? "number" : cf.type === "date" ? "date" : "text";
  return "text";
}

function contactColEditValue(c: Contact, colKey: string): string {
  if (colKey === "type") return c.type;
  if (colKey === "birthday") return c.birthday ?? "";
  return contactColumnValue(c, colKey);
}

function buildContactPatch(
  c: Contact,
  colKey: string,
  raw: string,
  customFields: CustomFieldDef[],
): Partial<ContactInput> | null {
  switch (colKey) {
    case "company":
    case "email":
    case "phone":
    case "linkedProcesses":
      return { [colKey]: raw } as Partial<ContactInput>;
    case "type":
      return isContactType(raw) ? { type: raw } : null;
    case "birthday":
      return { birthday: raw || null };
    case "fullName":
      // Editable inline now that the table is a first-class entry surface;
      // `updateContact` has always accepted it.
      return { fullName: raw };
    case "createdAt":
    case "status":
      return null;
    default: {
      const ext = CONTACT_EXTENDED_COLUMNS.find((x) => x.key === colKey);
      if (ext) return { extendedInfo: { ...c.extendedInfo, [ext.field]: raw } };
      const utm = CONTACT_UTM_COLUMNS.find((x) => x.key === colKey);
      if (utm) return { utm: { ...c.utm, [utm.field]: raw } };
      const cf = customFields.find((f) => f.id === colKey);
      if (cf) {
        const val: CustomFieldValue =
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
  selectionMode,
  editing,
  statusOptions,
  statusColorsOf,
  onStatusChange,
  onOpenDrawer,
  onEditStart,
  onEditCommit,
  onEditCancel,
  query,
  projectOptions,
  onToggleProject,
}: {
  colKey: string;
  contact: Contact;
  customFields: CustomFieldDef[];
  selectionMode: boolean;
  editing: boolean;
  statusOptions: { value: string; label: string }[];
  statusColorsOf: (s: string) => StatusColors;
  onStatusChange: (status: string) => void;
  onOpenDrawer: () => void;
  onEditStart: () => void;
  onEditCommit: (raw: string) => void;
  onEditCancel: () => void;
  query: string;
  /** Every project available to link, with its current owner. */
  projectOptions: ProjectOption[];
  onToggleProject: (
    projectId: string,
    nextContactId: string | null,
  ) => Promise<void>;
}) {
  const hl = (t: string) => highlightMatch(t, query);
  // Created date is derived; status keeps its own dropdown. Everything else —
  // the name included, now that the table is a real entry surface — edits
  // inline (but not while selecting rows).
  const editable =
    !selectionMode &&
    colKey !== "createdAt" &&
    colKey !== "status" &&
    // "פרויקטים מקושרים" is a RELATIONSHIP, not text. It used to edit inline
    // as a free string that was stored on the contact and had nothing to do
    // with `pipeline_items.contact_id` — the link the rest of the app reads.
    // So typing a project name here linked nothing, and a project genuinely
    // attached to the contact never showed up. The column is now read-only and
    // reflects the real links; adding one happens in the contact drawer, which
    // has a project picker that writes the actual relationship.
    colKey !== "linkedProcesses";

  // A required field left empty. Flagged on the cell alone, never the row:
  // a whole red row reads as "this record is broken" when the truth is "one
  // detail is outstanding".
  const missing = !editing && isRequiredFieldMissing(c, colKey);

  const wrap = (display: React.ReactNode, dir?: "ltr" | "rtl") => (
    <InlineEditCell
      editing={editing}
      editable={editable}
      display={missing ? <MissingFieldMarker colKey={colKey} /> : display}
      value={contactColEditValue(c, colKey)}
      kind={contactColKind(colKey, customFields)}
      options={colKey === "type" ? CONTACT_TYPE_OPTIONS : undefined}
      dir={dir}
      onStart={onEditStart}
      onCommit={onEditCommit}
      onCancel={onEditCancel}
    />
  );

  switch (colKey) {
    case "fullName":
      return (
        <Td
          className={[
            "group font-bold text-[var(--color-fg)]",
            missing ? MISSING_CELL_CLS : "",
          ].join(" ")}
        >
          {/* The name text edits in place like every other cell; the pill
              opens the card.

              Deliberately NOT `OpenItemIndicator`, whose arrow is `opacity-0`
              until the row is hovered. That was fine while the whole cell
              opened the drawer and the arrow was a hint. Now it is the only
              way in, and a hover-only control does not exist at all on
              touch — so this one is always visible. */}
          <span className="flex items-center justify-between gap-2">
            <span className="min-w-0 flex-1 truncate">
              {wrap(hl(c.fullName))}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenDrawer();
              }}
              title="פתיחת כרטיס"
              aria-label={`פתיחת כרטיס ${c.fullName || "איש קשר"}`}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] ring-1 ring-[var(--color-border-soft)] transition-colors hover:bg-[var(--color-primary-bg)] hover:text-[var(--color-primary-strong)]"
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M3 21V11M3 21h10M3 21l8-8M14 3h7v7M21 3l-8 8" />
              </svg>
            </button>
          </span>
        </Td>
      );
    case "company":
      return <Td className="text-[var(--color-fg)]">{wrap(hl(c.company))}</Td>;
    case "type":
      return (
        <Td className="text-[var(--color-fg-muted)]">
          {wrap(hl(contactTypeLabel(c.type)))}
        </Td>
      );
    case "email":
      return (
        <Td
          className={[
            "group/cell text-left text-[var(--color-fg-muted)]",
            missing ? MISSING_CELL_CLS : "",
          ].join(" ")}
          dir={missing ? "rtl" : "ltr"}
        >
          {wrap(
            <span className="flex items-center justify-between gap-2">
              <span>{hl(c.email)}</span>
              {c.email && (
                <a
                  href={`mailto:${c.email}`}
                  aria-label="שלח אימייל"
                  className="grid h-5 w-5 shrink-0 place-items-center rounded-[8px] bg-[#F1F5F9] text-[var(--color-fg-muted)] opacity-0 transition-opacity group-hover/cell:opacity-100"
                >
                  <MailIcon size={12} />
                </a>
              )}
            </span>,
            "ltr",
          )}
        </Td>
      );
    case "phone":
      return (
        <Td
          className={[
            "group/cell text-left text-[var(--color-fg-muted)]",
            missing ? MISSING_CELL_CLS : "",
          ].join(" ")}
          dir={missing ? "rtl" : "ltr"}
        >
          {wrap(
            <span className="flex items-center justify-between gap-2">
              <span>{hl(c.phone)}</span>
              {c.phone && (
                <span className="flex shrink-0 items-center gap-1.5 opacity-0 transition-opacity group-hover/cell:opacity-100">
                  <a
                    href={`https://wa.me/${c.phone.replace(/[^0-9]/g, "")}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="פתח וואטסאפ"
                    className="grid h-5 w-5 place-items-center rounded-[8px] bg-[#E8F9F1]"
                  >
                    <WhatsappGlyph />
                  </a>
                  <a
                    href={`tel:${c.phone.replace(/[^0-9+]/g, "")}`}
                    aria-label="התקשר"
                    className="grid h-5 w-5 place-items-center rounded-[8px] bg-[#F1F5F9] text-[var(--color-fg-muted)]"
                  >
                    <PhoneGlyph />
                  </a>
                </span>
              )}
            </span>,
            "ltr",
          )}
        </Td>
      );
    case "status":
      return (
        <Td className="text-center">
          <StatusCell
            status={c.status}
            options={statusOptions}
            colorsOf={statusColorsOf}
            onChange={onStatusChange}
          />
        </Td>
      );
    case "linkedProcesses":
      // A picker, not an inline text edit: this column is a relationship to a
      // pipeline item, and the old free-text value linked nothing. Rendered
      // outside `wrap()` because InlineEditCell is for text/select fields.
      return (
        <Td className="text-[var(--color-fg-muted)]">
          <LinkedProjectsCell
            contactId={c.id}
            projects={projectOptions}
            onToggle={onToggleProject}
            disabled={selectionMode}
          />
        </Td>
      );
    case "createdAt":
      return (
        <Td className="text-[var(--color-fg-muted)]">
          {hl(fmtIsoDate(c.createdAt))}
        </Td>
      );
    case "birthday":
      return (
        <Td className="text-[var(--color-fg-muted)]">
          {wrap(hl(fmtTriggerDate(c.birthday)) || "—")}
        </Td>
      );
    default: {
      const cf = customFields.find((f) => f.id === colKey);
      if (cf) {
        const raw = c.customFields?.[cf.id];
        const empty = raw === null || raw === undefined || raw === "";
        const text = empty
          ? "—"
          : cf.type === "date"
            ? fmtTriggerDate(String(raw))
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
      if (
        colKey in CONTACT_TABLE_COLUMN_LABELS ||
        (CONTACT_FORM_FIELD_KEYS as readonly string[]).includes(colKey)
      ) {
        const text = contactColumnValue(c, colKey, fmtIsoDate);
        const ltr = colKey.startsWith("utm_") || colKey === "bankAccount";
        return (
          <Td
            className={[
              text.trim()
                ? "text-[var(--color-fg-muted)]"
                : "text-[var(--color-fg-subtle)]",
              ltr ? "text-left" : "",
            ].join(" ")}
            dir={ltr ? "ltr" : undefined}
          >
            {wrap(text.trim() ? hl(text) : "—", ltr ? "ltr" : undefined)}
          </Td>
        );
      }
      return <Td />;
    }
  }
}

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
        <ColumnDragHandleGlyph />
      </span>

      <button
        type="button"
        onClick={onToggle}
        aria-label={visible ? "הסתר עמודה" : "הצג עמודה"}
        aria-pressed={visible}
        className="shrink-0"
      >
        <ColumnVisibilityToggle visible={visible} />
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
          <PencilGlyph />
        </button>
        <button
          type="button"
          onClick={onDelete}
          aria-label="מחק שדה"
          className="grid h-7 w-7 place-items-center rounded-full border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
        >
          <TrashGlyph />
        </button>
      </div>
    </div>
  );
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
        <ColumnDragHandleGlyph />
      </span>

      <button
        type="button"
        onClick={onToggle}
        aria-label={visible ? "הסתר עמודה" : "הצג עמודה"}
        aria-pressed={visible}
        className="shrink-0"
      >
        <ColumnVisibilityToggle visible={visible} />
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

function ColumnDragHandleGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="9" cy="6" r="1.5" />
      <circle cx="9" cy="12" r="1.5" />
      <circle cx="9" cy="18" r="1.5" />
      <circle cx="15" cy="6" r="1.5" />
      <circle cx="15" cy="12" r="1.5" />
      <circle cx="15" cy="18" r="1.5" />
    </svg>
  );
}

function ColumnVisibilityToggle({ visible }: { visible: boolean }) {
  return (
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
  );
}

function PencilGlyph() {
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
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function TrashGlyph() {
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
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M10 11v6M14 11v6" />
    </svg>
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

function StatusBadge({
  status,
  colors,
}: {
  status: string;
  colors: StatusColors;
}) {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold"
      style={{ backgroundColor: colors.bg, color: colors.fg }}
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

function StatusCell({
  status,
  options,
  colorsOf,
  onChange,
}: {
  status: string;
  /** Configured statuses — dropdown options, in configured order. */
  options: { value: string; label: string }[];
  colorsOf: (s: string) => StatusColors;
  onChange: (status: string) => void;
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
        <StatusBadge status={status} colors={colorsOf(status)} />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            dir="rtl"
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-[70] w-[200px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            {options.map((opt) => (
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
                  style={{ backgroundColor: colorsOf(opt.value).dot }}
                />
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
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

function TableGlyph() {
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

/** Sliders glyph for the status-management entry point. */
function StatusSettingsGlyph() {
  return (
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
      <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3" />
      <path d="M1 14h6M9 8h6M17 16h6" />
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

function PhoneGlyph({ size = 12 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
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
