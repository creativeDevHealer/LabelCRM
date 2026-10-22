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
import { CheckIcon, LayersIcon, SearchIcon } from "@/components/icons";
import { Dropdown } from "@/components/ui/Dropdown";
import { BulkActionBar } from "@/components/ui/BulkActionBar";
import { Toast, Toaster, useToast } from "@/components/ui/Toast";
import { restoreFromBin } from "@/lib/recycle-bin/client";
import {
  MOVED_TO_BIN_UNDO_LABEL,
  deletedMessage,
  restoredMessage,
} from "@/lib/recycle-bin/types";
import {
  InlineEditCell,
  type EditKind,
} from "@/components/dashboard/InlineEditCell";
import { ExcelImportExportDialog } from "@/components/dashboard/ExcelImportExportDialog";
import { useCanEdit } from "@/lib/permissions/PermissionsProvider";
import { fmtDocDateTime } from "@/lib/document-dates";
import {
  type OpenTool as SharedOpenTool,
  ToolbarPopover,
  PanelHeader,
  PanelItem,
  SortGlyph,
  HideColumnsGlyph,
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
import {
  addConditionToGroup,
  addGroupToGroup,
  countConditions,
  computeAutofitWidth,
  emptyTree,
  fmtDate,
  normalizeFilters as normalizeFiltersShared,
  removeNode,
  updateCondition as updateConditionInTree,
  updateGroupLogic as updateGroupLogicInTree,
  type FilterColumnDef,
  type FilterColumnType,
  type FilterCondition as FilterConditionT,
  type FilterTree,
} from "@/lib/dashboard-utils";
import type { Contact } from "@/lib/db/contact-types";
import {
  type CrmDocument,
  type DocColKey,
  type DocumentDeliveryMethod,
  type DocumentInput,
  type DocumentRecipient,
  type DocumentStatus,
  type SignatureField,
  DOCUMENT_COLUMNS,
  DOCUMENT_STATUSES,
  DOCUMENT_STATUS_CONFIG,
  documentColumnValue,
  documentMatchesTextSearch,
  documentRecipients,
} from "@/lib/db/document-types";
import { evaluateFilterTree } from "@/lib/evaluate-filter-chain";
import { saveSegments } from "@/lib/segments-storage";
import {
  categoryBucket,
  dateBucket,
  groupOptionsFromColumns,
  groupRows,
  resolveGroupKey,
  type GroupColumnKind,
} from "@/lib/grouping";

const DOC_COLUMN_TYPES: Record<DocColKey, FilterColumnType> = {
  docNumber: "text",
  status: "dropdown",
  recipient: "text",
  linkedPipeline: "text",
  expiresAt: "date",
  sentAt: "date",
  signedAt: "date",
  signatureProgress: "text",
  createdAt: "date",
  actions: "text",
};

const docColumnType = (key: string): FilterColumnType =>
  DOC_COLUMN_TYPES[key as DocColKey] ?? "text";

// Spec 8 §7 + §23 — "סדר לפי עמודה" options come from the Documents table's
// own columns, classified by the shared rule in lib/grouping: categories +
// dates, never the unique document number, the (multi-)recipient list or the
// computed columns. Exhaustive so a new column has to be classified.
const DOC_GROUP_KIND: Record<DocColKey, GroupColumnKind> = {
  docNumber: "none",
  status: "category",
  recipient: "none",
  linkedPipeline: "category",
  expiresAt: "date",
  sentAt: "date",
  signedAt: "date",
  signatureProgress: "none",
  createdAt: "date",
  actions: "none",
};
const DOC_GROUP_OPTIONS = groupOptionsFromColumns(
  DOCUMENT_COLUMNS.map((c) => ({ ...c, kind: DOC_GROUP_KIND[c.key] })),
);

/** Raw value behind a date column (grouping buckets the day, not the text). */
function docDateValue(d: CrmDocument, key: DocColKey): string | null {
  switch (key) {
    case "expiresAt":
      return d.expiresAt;
    case "sentAt":
      return d.sentAt;
    case "signedAt":
      return d.signedAt;
    case "createdAt":
      return d.createdAt;
    default:
      return null;
  }
}
import {
  createDocumentAction,
  updateDocumentAction,
  deleteDocumentsAction,
  setDocumentsStatusAction,
  uploadDocumentPdfAction,
  attachPdfToDocumentAction,
  createDocumentActivityAction,
  resetDocumentSignaturesAction,
} from "@/app/dashboard/documents/actions";
import { DocumentDrawerPanel } from "@/components/dashboard/DocumentDrawerPanel";
import { buildMentionOptions } from "@/lib/task-mentions";
import type { Pipeline, PipelineItem } from "@/lib/db/pipeline-types";
import type { Task } from "@/lib/db/task-types";
import { NewDocumentDialog } from "@/components/dashboard/NewDocumentDialog";
import { ConfirmDeleteDialog } from "@/components/dashboard/TasksView";

const TABS: { value: "הכל" | DocumentStatus; label: string }[] = [
  { value: "הכל", label: "הכל" },
  { value: "טיוטה", label: "טיוטה" },
  { value: "ממתין לחתימה", label: "ממתין לחתימה" },
  { value: "חתום", label: "חתום" },
];

const DEFAULT_COL_WIDTH: Record<DocColKey, number> = {
  docNumber: 180,
  status: 160,
  recipient: 220,
  linkedPipeline: 200,
  expiresAt: 170,
  sentAt: 160,
  signedAt: 160,
  signatureProgress: 120,
  createdAt: 160,
  actions: 160,
};
const DELETE_NO_PERMISSION_MESSAGE = "אין לך הרשאה למחוק מסמכים בצוות זה.";
const DELETE_FAILED_MESSAGE = "מחיקת המסמך נכשלה. בדקו את החיבור ונסו שוב.";

const FALLBACK_COL_WIDTH = 170;
const MIN_COL_WIDTH = 64;
const MAX_COL_WIDTH = 640;

const COLWIDTHS_STORAGE_KEY = "labelcrm-doc-colwidths";
const WRAP_STORAGE_KEY = "labelcrm-doc-wrap";
const SEGMENTS_STORAGE_KEY = "labelcrm-doc-segments";
const SEGMENTS_COLLAPSED_STORAGE_KEY = "labelcrm-doc-segments-collapsed";
const DEFAULT_DOC_SEGMENTS = ["כל המסמכים"] as const;
const DEFAULT_COLUMN_ORDER: DocColKey[] = DOCUMENT_COLUMNS.map((c) => c.key);

type SavedSegment = {
  name: string;
  filters: FilterTree<DocColKey>;
  hiddenCols: string[];
  groupKey: DocColKey | null;
  sortKey: DocColKey | null;
  sortDir: "asc" | "desc";
  columnOrder: DocColKey[];
};

const normalizeFilters = (raw: unknown): FilterTree<DocColKey> =>
  normalizeFiltersShared<DocColKey>(raw, "docNumber", DOC_COLUMN_TYPES);

function readJson<T = unknown>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function DocumentsView({
  initialDocuments = [],
  linkableContacts = [],
  pipelines = [],
  opportunities = [],
  tasks = [],
  currentUser = "אני",
}: {
  initialDocuments?: CrmDocument[];
  linkableContacts?: Contact[];
  /** Pipelines available for filter dropdowns / entity-link fields. */
  pipelines?: Pipeline[];
  /** Real PipelineItem rows surfaced as @-mention candidates. */
  opportunities?: PipelineItem[];
  /** Real Task rows surfaced as @-mention candidates. */
  tasks?: Task[];
  currentUser?: string;
}) {
  // SSR-safe defaults — every state seeded with the same value the server
  // produces. After mount, a single useEffect below replays the persisted
  // values from localStorage. This keeps the first client render identical
  // to the server-rendered HTML so React doesn't bail out on hydration.
  const canEdit = useCanEdit("documents");
  const [documents, setDocuments] = React.useState<CrmDocument[]>(initialDocuments);
  const [activeTab, setActiveTab] = React.useState<"הכל" | DocumentStatus>(
    "הכל",
  );
  const [query, setQuery] = React.useState("");
  const [sortKey, setSortKey] = React.useState<DocColKey | null>(null);
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("asc");
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [selectionMode, setSelectionMode] = React.useState(false);
  const [newDocOpen, setNewDocOpen] = React.useState(false);
  // Pre-selected initial recipient id for the new-document dialog. Set
  // by the `?new=1&contactId=<id>` URL coming from a Contact drawer's
  // "Create Document" quick action.
  const [newDocInitialRecipientId, setNewDocInitialRecipientId] =
    React.useState<string | undefined>();
  const [openDoc, setOpenDoc] = React.useState<CrmDocument | null>(null);
  // Auto-open the new-document dialog when arriving from a Contact
  // drawer's quick action.
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("new") !== "1") return;
    const cid = params.get("contactId") ?? undefined;
     
    if (cid) setNewDocInitialRecipientId(cid);
     
    setNewDocOpen(true);
    const url = new URL(window.location.href);
    url.searchParams.delete("new");
    url.searchParams.delete("contactId");
    window.history.replaceState({}, "", url.toString());
  }, []);
  // Deep-link from global search / notifications: `?openDoc=<id>` opens the
  // matching document drawer, then strips the param so a refresh won't
  // re-open it.
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const targetId = params.get("openDoc");
    if (!targetId) return;
    const found = documents.find((d) => d.id === targetId);
     
    if (found) setOpenDoc(found);
    const url = new URL(window.location.href);
    url.searchParams.delete("openDoc");
    window.history.replaceState({}, "", url.toString());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Ids pending deletion via the styled confirm dialog. Null when no
  // confirmation is open; a non-empty array while the user is deciding.
  const [pendingDeleteIds, setPendingDeleteIds] = React.useState<
    string[] | null
  >(null);
  // Unified toast — see src/components/ui/Toast.tsx.
  const { toast, showToast: showToastRaw, dismissToast } = useToast();
  const [excelOpen, setExcelOpen] = React.useState(false);
  const [editingCell, setEditingCell] = React.useState<{
    id: string;
    col: DocColKey;
  } | null>(null);
  // Spec 8 §6 — "סינונים מתקדמים": collapsed on every visit, not persisted.
  const advancedFilters = useAdvancedFilters();
  // Toolbar row hidden until opened (client request, 2026-10-01).
  const toolbar = useToolbarCollapsed();
  const [wrapText, setWrapText] = React.useState(false);
  const [colWidths, setColWidths] = React.useState<Record<string, number>>({});
  const tableRef = React.useRef<HTMLTableElement>(null);
  const [openTool, setOpenTool] = React.useState<
    "filter" | "sort" | "group" | "columns" | null
  >(null);

  // Spec 8 §12 — an unresized column is at least as wide as its header.
  const defaultWidth = useDefaultColumnWidth();
  const widthOf = (key: string) =>
    colWidths[key] ??
    defaultWidth(
      labelOf(key),
      DEFAULT_COL_WIDTH[key as DocColKey] ?? FALLBACK_COL_WIDTH,
      MAX_COL_WIDTH,
    );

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

  const [hiddenCols, setHiddenCols] = React.useState<Set<string>>(new Set());
  const [groupKey, setGroupKey] = React.useState<DocColKey | null>(null);
  const [filters, setFilters] = React.useState<FilterTree<DocColKey>>(() =>
    emptyTree<DocColKey>(),
  );
  const [columnOrder, setColumnOrder] =
    React.useState<DocColKey[]>(DEFAULT_COLUMN_ORDER);

  const [savedSegments, setSavedSegments] = React.useState<
    Record<string, SavedSegment>
  >({});
  const [segments, setSegments] = React.useState<string[]>([
    ...DEFAULT_DOC_SEGMENTS,
  ]);
  const [activeSegment, setActiveSegment] = React.useState(0);
  const [editingSegment, setEditingSegment] = React.useState<number | null>(
    null,
  );
  const [draftName, setDraftName] = React.useState("");
  const [segMenu, setSegMenu] = React.useState<{
    x: number;
    y: number;
    index: number;
  } | null>(null);
  const [namePrompt, setNamePrompt] = React.useState<"tab" | "segment" | null>(
    null,
  );
  const [nameValue, setNameValue] = React.useState("");
  const [segmentsCollapsed, setSegmentsCollapsed] = React.useState(false);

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

  const buildEmptySegmentSnapshot = React.useCallback(
    (name: string): SavedSegment => ({
      name,
      filters: emptyTree<DocColKey>(),
      hiddenCols: [],
      groupKey: null,
      sortKey: null,
      sortDir: "asc",
      columnOrder: DEFAULT_COLUMN_ORDER,
    }),
    [],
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

  const applySegmentState = React.useCallback(
    (seg: SavedSegment | undefined) => {
      if (!seg) {
        setFilters(emptyTree<DocColKey>());
        setHiddenCols(new Set());
        setGroupKey(null);
        setSortKey(null);
        setSortDir("asc");
        return;
      }
      setFilters(normalizeFilters(seg.filters));
      setHiddenCols(new Set(seg.hiddenCols ?? []));
      setGroupKey(seg.groupKey ?? null);
      setSortKey(seg.sortKey ?? null);
      setSortDir(seg.sortDir ?? "asc");
      if (seg.columnOrder?.length) setColumnOrder(seg.columnOrder);
    },
    [],
  );

  // Hydrate persisted view-prefs + active segment after mount. This effect
  // runs once on the client only — SSR keeps the defaults so the initial
  // hydration HTML matches.
  React.useEffect(() => {
    try {
      const w = localStorage.getItem(COLWIDTHS_STORAGE_KEY);
       
      if (w) setColWidths(JSON.parse(w));
      setWrapText(localStorage.getItem(WRAP_STORAGE_KEY) === "1");
      setSegmentsCollapsed(
        localStorage.getItem(SEGMENTS_COLLAPSED_STORAGE_KEY) === "1",
      );
    } catch {
      /* private mode / quota — fall back to defaults */
    }

    const stored = readJson<{
      segments?: string[];
      activeSegment?: number;
      saved?: Record<string, SavedSegment>;
    }>(SEGMENTS_STORAGE_KEY);
    if (!stored) return;
    const saved = stored.saved ?? {};
    const segs = stored.segments?.length
      ? stored.segments
      : [...DEFAULT_DOC_SEGMENTS];
    const active = stored.activeSegment ?? 0;
    const activeSeg = saved[segs[active]];
    setSegments(segs);
    setActiveSegment(active);
    setSavedSegments(saved);
    if (activeSeg) applySegmentState(activeSeg);
  }, [applySegmentState]);

  // Close segment context menu on Esc / scroll / resize.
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

  const addSegment = () => {
    setNameValue("");
    setNamePrompt("tab");
  };

  const createSegmentTab = (name: string, withCurrentFilters: boolean) => {
    if (segments.includes(name)) {
      showToast("שם הפילוח כבר קיים");
      return false;
    }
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

  const orderedColumns = React.useMemo(
    () => {
      const ordered = columnOrder
        .map((k) => DOCUMENT_COLUMNS.find((c) => c.key === k))
        .filter((c): c is (typeof DOCUMENT_COLUMNS)[number] => !!c);
      // Auto-append any registry column that's missing from the user's
      // stored order. Without this, columns introduced after a user
      // already saved a segment / column-order preference (sent date,
      // signed date, signature progress, actions) would silently stay
      // hidden until the user manually reset their layout.
      const seen = new Set(ordered.map((c) => c.key));
      for (const c of DOCUMENT_COLUMNS) {
        if (!seen.has(c.key)) ordered.push(c);
      }
      return ordered;
    },
    [columnOrder],
  );
  const visibleColumns = orderedColumns.filter((c) => !hiddenCols.has(c.key));

  const labelOf = (key: string) =>
    DOCUMENT_COLUMNS.find((c) => c.key === key)?.label ?? key;

  const handleAddCondition = (groupId: string, column: DocColKey) =>
    setFilters((prev) =>
      addConditionToGroup(prev, groupId, column, docColumnType(column)),
    );
  const handleAddGroup = (groupId: string) =>
    setFilters((prev) => addGroupToGroup(prev, groupId));
  const handleUpdateCondition = (
    conditionId: string,
    patch: Partial<FilterConditionT<DocColKey>>,
  ) => setFilters((prev) => updateConditionInTree(prev, conditionId, patch));
  const handleUpdateGroupLogic = (groupId: string, logic: "AND" | "OR") =>
    setFilters((prev) => updateGroupLogicInTree(prev, groupId, logic));
  const handleRemoveNode = (nodeId: string) =>
    setFilters((prev) => removeNode(prev, nodeId));

  const toggleColumn = (key: string) =>
    setHiddenCols((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const handleColumnDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setColumnOrder((items) => {
      const from = items.indexOf(active.id as DocColKey);
      const to = items.indexOf(over.id as DocColKey);
      if (from === -1 || to === -1) return items;
      return arrayMove(items, from, to);
    });
  };

  // Backward-compat shim: existing callers pass `showToast("msg")`.
  // Variant defaults to "info" (the light-neutral pill) since the
  // legacy implementation made no severity distinction. Real errors
  // can opt into variant: "error" by calling showToastRaw directly.
  const showToast = React.useCallback(
    // Same green pill the rest of the app uses for non-undo messages.
    (msg: string) => showToastRaw({ message: msg }),
    [showToastRaw],
  );

  const setErrorToast = React.useCallback(
    (msg: string) => showToastRaw({ message: msg, variant: "error" }),
    [showToastRaw],
  );

  // Drawer always reads from the latest row in state — derive on render so it
  // stays in sync without a prop-sync effect.
  const openDocLive = openDoc
    ? documents.find((d) => d.id === openDoc.id) ?? openDoc
    : null;

  const cycleSort = (key: DocColKey) => {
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

  const filtered = React.useMemo(() => {
    let rows =
      activeTab === "הכל"
        ? documents
        : documents.filter((d) => d.status === activeTab);
    rows = rows.filter((d) => documentMatchesTextSearch(d, query));

    if (countConditions(filters) > 0) {
      rows = rows.filter((d) =>
        evaluateFilterTree(
          filters,
          d,
          (item, col) => documentColumnValue(item, col, fmtDate),
          currentUser,
        ),
      );
    }

    if (!sortKey) return rows;
    const sign = sortDir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = documentColumnValue(a, sortKey, fmtDate).toLowerCase();
      const bv = documentColumnValue(b, sortKey, fmtDate).toLowerCase();
      if (av < bv) return -1 * sign;
      if (av > bv) return 1 * sign;
      return 0;
    });
  }, [documents, activeTab, query, sortKey, sortDir, filters]);

  const toggleRow = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCreate = async (
    input: DocumentInput,
    pdfFile: File | null,
    signatureFields: SignatureField[],
    sendImmediately: boolean,
    deliveryMethod: DocumentDeliveryMethod,
  ) => {
    const status: DocumentStatus = sendImmediately ? "ממתין לחתימה" : "טיוטה";
    const res = await createDocumentAction({
      ...input,
      status,
      signatureFields,
    });
    if (res.error || !res.data) {
      showToast(res.error ?? "שגיאה ביצירת מסמך");
      return;
    }
    let created = res.data;
    if (pdfFile) {
      const buf = await pdfFile.arrayBuffer();
      const base64 = arrayBufferToBase64(buf);
      const up = await uploadDocumentPdfAction(
        created.id,
        pdfFile.name,
        base64,
      );
      if (up.error || !up.path) {
        showToast(up.error ?? "העלאת PDF נכשלה");
      } else {
        const att = await attachPdfToDocumentAction(
          created.id,
          up.path,
          pdfFile.name,
          signatureFields,
        );
        if (att.error) {
          // PDF made it to storage but linking it to the row failed.
          // Surface the actual error — silently dropping it leaves the
          // user with a row that shows "no PDF" in the drawer and no clue
          // why. Common cause: a pending DB migration that adds the
          // signature_fields / password_hash columns hasn't been applied.
          showToast(`קישור ה-PDF נכשל: ${att.error}`);
        } else if (att.data) {
          created = att.data;
        }
      }
    }
    setDocuments((prev) => [created, ...prev]);
    if (!pdfFile || created.pdfPath) {
      // Fire the delivery channel only on actual send. Drafts skip this.
      if (sendImmediately) {
        await deliverSignLink(created, deliveryMethod, showToast, currentUser);
      } else {
        showToast("המסמך נשמר כטיוטה");
      }
    }
    setNewDocOpen(false);
  };

  // Map an inline-edit raw string back to a DocumentInput patch. Skips the
  // write when the value hasn't actually changed.
  const commitCellEdit = (doc: CrmDocument, col: DocColKey, raw: string) => {
    setEditingCell(null);
    const current = docColEditValue(doc, col, linkableContacts);
    if (current === raw) return;
    const patch = buildDocPatch(doc, col, raw, linkableContacts);
    if (!patch) return;
    handleUpdate(doc.id, patch);
  };

  const handleUpdate = async (
    id: string,
    patch: Partial<DocumentInput>,
  ): Promise<CrmDocument | null> => {
    // Optimistic update — apply the patch to local state BEFORE awaiting the
    // server. Chip pickers, status toggles etc. read from this state, so the
    // UI reflects the change immediately even if the round-trip is slow.
    // Capture `before` so we can roll back if the server rejects the patch.
    const before = documents.find((d) => d.id === id);
    if (!before) return null;
    // Refuse locally too. The server is the authority (see `updateDocument`),
    // but without this the row would flash the new value optimistically before
    // snapping back on rejection — which reads as a glitch rather than a rule.
    if (before.status === "חתום") {
      const EDITABLE_AFTER_SIGNING = new Set(["notes", "linkedPipeline"]);
      const touches = Object.entries(patch)
        .filter(([, v]) => v !== undefined)
        .map(([k]) => k);
      if (touches.some((k) => !EDITABLE_AFTER_SIGNING.has(k))) {
        showToast("לא ניתן לערוך מסמך חתום");
        return null;
      }
    }
    // Mirror the server's auto-clear of sent_at on draft transitions so
    // the optimistic state matches the row we'll get back. Without this,
    // toggling back to draft would briefly keep the stale "תאריך שליחה"
    // visible until the server round-trip lands.
    const optimisticPatch =
      patch.status === "טיוטה" && before.sentAt
        ? { ...patch, sentAt: null }
        : patch;
    setDocuments((prev) =>
      prev.map((d) =>
        d.id === id ? ({ ...d, ...optimisticPatch } as CrmDocument) : d,
      ),
    );
    const res = await updateDocumentAction(id, patch);
    if (res.error || !res.data) {
      setDocuments((prev) => prev.map((d) => (d.id === id ? before : d)));
      showToast(res.error ?? "שמירה נכשלה");
      return null;
    }
    setDocuments((prev) => prev.map((d) => (d.id === id ? res.data! : d)));
    // Audit-log a status change. Other field edits aren't logged at this
    // level — the drawer's activity composer covers explicit notes.
    if (patch.status !== undefined && patch.status !== before.status) {
      void createDocumentActivityAction(
        id,
        `סטטוס המסמך עודכן מ-"${before.status}" ל-"${patch.status}" על ידי ${currentUser}.`,
      );
    }
    return res.data;
  };

  // Bulk delete from the table opens the styled confirm dialog; the actual
  // deletion runs from `executeDelete` only after the user confirms.
  const handleDelete = (ids: string[]) => {
    if (ids.length === 0) return;
    if (!canEdit) {
      setErrorToast(DELETE_NO_PERMISSION_MESSAGE);
      return;
    }
    setPendingDeleteIds(ids);
  };

  // QA BUG-013 — the delete used to be a 3-second client-side timer that
  // only THEN called the server (an "undo window"). The success toast showed
  // immediately, but a refresh, a hard navigation or closing the tab inside
  // the window dropped the request — and a second delete inside the window
  // cancelled the first one's timer — so the document was back on the next
  // load. The request now goes out on confirm and the list changes only for
  // the ids the server reports as deleted.
  const deletingRef = React.useRef(false);
  const executeDelete = async (ids: string[]): Promise<boolean> => {
    if (ids.length === 0 || deletingRef.current) return false;
    if (!canEdit) {
      setErrorToast(DELETE_NO_PERMISSION_MESSAGE);
      return false;
    }
    deletingRef.current = true;
    try {
      const res = await deleteDocumentsAction(ids).catch(() => ({
        error: DELETE_FAILED_MESSAGE,
        deletedIds: [] as string[],
        binIds: [] as string[],
      }));
      const gone = new Set(res.deletedIds ?? []);
      if (gone.size > 0) {
        setDocuments((prev) => prev.filter((d) => !gone.has(d.id)));
        setSelected((prev) => {
          const next = new Set(prev);
          for (const id of gone) next.delete(id);
          return next;
        });
        setOpenDoc((cur) => (cur && gone.has(cur.id) ? null : cur));
      }
      if (res.error) {
        setErrorToast(
          gone.size > 0
            ? `${gone.size} מתוך ${ids.length} מסמכים נמחקו. ${res.error}`
            : res.error,
        );
        return false;
      }
      // Recycle Bin — "ביטול" restores the documents (same ids, PDFs and
      // activity log). Neither the delete nor the restore touches the
      // monthly document allowance.
      const binIds = res.binIds ?? [];
      const restored = documents.filter((d) => gone.has(d.id));
      showToastRaw({
        message: deletedMessage("document", gone.size),
        variant: "success",
        ...(binIds.length > 0
          ? {
              undoLabel: MOVED_TO_BIN_UNDO_LABEL,
              onUndo: () => {
                setDocuments((prev) => {
                  const have = new Set(prev.map((d) => d.id));
                  return [...restored.filter((d) => !have.has(d.id)), ...prev];
                });
                void restoreFromBin(binIds).then((r) => {
                  if (r.error) {
                    setDocuments((prev) => prev.filter((d) => !gone.has(d.id)));
                    setErrorToast(r.error);
                    return;
                  }
                  showToastRaw({ message: restoredMessage("document", gone.size) });
                });
              },
            }
          : {}),
      });
      return true;
    } finally {
      deletingRef.current = false;
    }
  };

  const handleBulkStatus = async (status: DocumentStatus) => {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    // Snapshot the affected rows' prior status before mutating so we can
    // roll back cleanly if the server rejects the change.
    const idSet = new Set(ids);
    const priorStatus = new Map<string, DocumentStatus>();
    for (const d of documents) {
      if (idSet.has(d.id)) priorStatus.set(d.id, d.status);
    }
    setDocuments((prev) =>
      prev.map((d) => (idSet.has(d.id) ? { ...d, status } : d)),
    );
    const res = await setDocumentsStatusAction(ids, status);
    if (res.error) {
      setDocuments((prev) =>
        prev.map((d) =>
          idSet.has(d.id) && priorStatus.has(d.id)
            ? { ...d, status: priorStatus.get(d.id)! }
            : d,
        ),
      );
      showToast(res.error);
      return;
    }
    // Undo: restore each affected row's prior status via the same
    // server action, then patch local state on success.
    showToastRaw({
      message: "הסטטוס עודכן",
      variant: "success",
      onUndo: async () => {
        // Group prior statuses by value so we can revert in one call
        // per status (avoids N round-trips for N rows).
        const byStatus = new Map<DocumentStatus, string[]>();
        for (const [id, prev] of priorStatus.entries()) {
          const arr = byStatus.get(prev) ?? [];
          arr.push(id);
          byStatus.set(prev, arr);
        }
        for (const [prev, idsForStatus] of byStatus.entries()) {
          const r = await setDocumentsStatusAction(idsForStatus, prev);
          if (r.error) {
            showToast(r.error);
            return;
          }
        }
        setDocuments((prev) =>
          prev.map((d) =>
            priorStatus.has(d.id)
              ? { ...d, status: priorStatus.get(d.id)! }
              : d,
          ),
        );
      },
    });
  };

  const allSelected =
    filtered.length > 0 && filtered.every((d) => selected.has(d.id));
  const toggleAll = () =>
    setSelected(() =>
      allSelected ? new Set() : new Set(filtered.map((d) => d.id)),
    );

  // Spreadsheet feel — top up with blank rows after the real data.
  const EMPTY_ROW_COUNT = 14;
  const totalWidth =
    (selectionMode ? 48 : 0) +
    48 +
    visibleColumns.reduce((sum, c) => sum + widthOf(c.key), 0);
  const colSpan = visibleColumns.length + 1 + (selectionMode ? 1 : 0);

  return (
    <div className="flex h-full flex-col">
      {/* Page header */}
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 pb-6 pt-8 sm:gap-4 sm:px-8">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-[var(--color-fg)]">
            ניהול מסמכים
          </h1>
          <p className="mt-1 text-[14px] text-[var(--color-fg-muted)]">
            ניהול מעקב ובקרה על כל המסמכים המופקים במערכת
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setNewDocOpen(true)}
            data-tour="documents-new"
            className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-medium text-white transition-opacity hover:opacity-90"
          >
            <span>מסמך חדש</span>
            <span className="text-[16px] leading-none">+</span>
          </button>
        )}
      </div>

      <div className="border-t border-[var(--color-border-soft)]" />

      {/* Status tabs + search */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:gap-4 sm:px-8">
        <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-xl bg-[var(--color-bg-soft)] p-1">
          {TABS.map((tab) => {
            const active = activeTab === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                onClick={() => setActiveTab(tab.value)}
                className={[
                  "h-9 rounded-lg px-4 text-[14px] font-medium transition-colors",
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

        <div className="flex w-full items-center gap-2 sm:w-auto">
          <label className="flex h-10 w-full min-w-0 flex-1 items-center gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-3 sm:w-[280px] sm:flex-none">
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
              countConditions(filters) > 0 ||
              !!resolveGroupKey(groupKey, DOC_GROUP_OPTIONS)
            }
          />
        </div>
      </div>

      <div className="border-t border-[var(--color-border-soft)]" />

      {/* Toolbar — collapsed by default behind "סינון ומיון" in the search
          row; "סינונים מתקדמים" inside it opens as a popover. */}
      {toolbar.open && (
        <div id={toolbar.rowId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:gap-4 sm:px-8">
          <div className="flex flex-wrap items-center gap-3 sm:gap-5">
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setSelectionMode((m) => {
                    if (m) setSelected(new Set());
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

            <div className="flex flex-wrap items-center gap-3 sm:gap-5">
              {/* Filter — opens as a popover, like sort / group / columns. */}
              <AdvancedFiltersButton
                state={advancedFilters}
                count={countConditions(filters)}
              >
                <FilterChainPanel<DocColKey>
                  tree={filters}
                  currentUserName={currentUser}
                  columnDefs={DOCUMENT_COLUMNS.map<FilterColumnDef<DocColKey>>(
                    (c) => ({
                      value: c.key,
                      label: c.label,
                      type: docColumnType(c.key),
                      options:
                        c.key === "status"
                          ? DOCUMENT_STATUSES.map((s) => ({
                              value: s,
                              label: s,
                            }))
                          : undefined,
                    }),
                  )}
                  onAddCondition={(gid, col) =>
                    handleAddCondition(gid, col as DocColKey)
                  }
                  onAddGroup={handleAddGroup}
                  onUpdateCondition={handleUpdateCondition}
                  onUpdateGroupLogic={handleUpdateGroupLogic}
                  onRemoveNode={handleRemoveNode}
                  onClear={() => setFilters(emptyTree<DocColKey>())}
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
                active={sortKey !== null}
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

              {/* Group */}
              <ToolbarPopover
                id="group"
                openTool={openTool}
                setOpenTool={setOpenTool}
                icon={<LayersIcon size={16} />}
                label="סדר לפי עמודה"
                width={220}
                scrollable
                active={!!groupKey}
              >
                <GroupPanel
                  options={DOC_GROUP_OPTIONS}
                  value={groupKey}
                  onChange={(k) => setGroupKey(k as typeof groupKey)}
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
                width={260}
                scrollable
                active={hiddenCols.size > 0}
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
                  {/* Iterate `orderedColumns` (the merged set) rather than
                      `columnOrder` (the raw stored order) so any registry
                      columns auto-appended for new features are also listed
                      here. Otherwise users with an old saved column order
                      would never see the toggle for newly-added columns. */}
                  <div className="py-1.5">
                    <SortableContext
                      items={orderedColumns.map((c) => c.key)}
                      strategy={verticalListSortingStrategy}
                    >
                      {orderedColumns.map((c) => (
                        <SortableColumnRow
                          key={c.key}
                          colKey={c.key}
                          label={labelOf(c.key)}
                          visible={!hiddenCols.has(c.key)}
                          onToggle={() => toggleColumn(c.key)}
                        />
                      ))}
                    </SortableContext>
                  </div>
                </DndContext>
              </ToolbarPopover>
            </div>
          </div>
          <div className="flex items-center gap-1">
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
          </div>
        </div>
      )}

      <ActiveFiltersBar<DocColKey>
        tree={filters}
        labelOf={(k) => labelOf(k as string)}
        onRemove={handleRemoveNode}
        onClear={() => setFilters(emptyTree<DocColKey>())}
        onSave={saveCurrentSegment}
        onSaveAs={saveAsNewSegment}
        saveDisabled={!isDirty}
        saveTitle={
          isDirty ? "שמור שינויים לפילוח הנוכחי" : "אין שינויים לשמור"
        }
      />

      {/* Table */}
      <div className="scrollbar-modern flex-1 overflow-auto border-t border-[var(--color-border-soft)]">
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
          style={{ width: totalWidth }}
        >
          <colgroup>
            {selectionMode && <col style={{ width: 48 }} />}
            <col style={{ width: 48 }} />
            {visibleColumns.map((c) => (
              <col key={c.key} style={{ width: widthOf(c.key) }} />
            ))}
          </colgroup>
          <thead className="sticky top-0 z-10">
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
              const renderDocRow = (doc: CrmDocument, idx: number) => {
                const isSelected = selected.has(doc.id);
                return (
                  <tr
                    key={doc.id}
                    onClick={(e) => {
                      // Row clicks only act on empty space; cells own their own
                      // interaction (docNumber opens the drawer, others edit
                      // inline). Selection mode keeps the bulk-select toggle.
                      if (
                        (e.target as HTMLElement).closest(
                          "button, a, input, select, label, [role='menu']",
                        )
                      ) {
                        return;
                      }
                      if (selectionMode) toggleRow(doc.id);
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
                          onChange={() => toggleRow(doc.id)}
                          ariaLabel={`בחר ${doc.docNumber}`}
                        />
                      </Td>
                    )}
                    <Td className="text-center text-[var(--color-fg-subtle)]">
                      {idx + 1}
                    </Td>
                    {visibleColumns.map((col) => (
                      <DocBodyCell
                        key={col.key}
                        colKey={col.key}
                        doc={doc}
                        contacts={linkableContacts}
                        selectionMode={selectionMode}
                        editing={
                          editingCell?.id === doc.id &&
                          editingCell?.col === col.key
                        }
                        onOpenDrawer={() => setOpenDoc(doc)}
                        onStatusChange={(s) =>
                          handleUpdate(doc.id, { status: s })
                        }
                        onRecipientsChange={(recipients) =>
                          handleUpdate(doc.id, { recipients })
                        }
                        onEditStart={() =>
                          setEditingCell({ id: doc.id, col: col.key })
                        }
                        onEditCommit={(raw) => commitCellEdit(doc, col.key, raw)}
                        onEditCancel={() => setEditingCell(null)}
                        onCopyLink={() => quickCopyLink(doc, showToast)}
                        onSendEmail={() => {
                          // Sending the link auto-transitions a draft
                          // out into "ממתין לחתימה" — same behavior the
                          // drawer's email button has via markSent. Fires
                          // through handleUpdate so the optimistic patch +
                          // server save + status-change activity log all
                          // run through the regular pipeline.
                          if (doc.status === "טיוטה") {
                            void handleUpdate(doc.id, {
                              status: "ממתין לחתימה",
                            });
                          }
                          void quickSendEmail(doc, showToast, currentUser);
                        }}
                        onSendWhatsapp={() => {
                          if (doc.status === "טיוטה") {
                            void handleUpdate(doc.id, {
                              status: "ממתין לחתימה",
                            });
                          }
                          void quickSendWhatsapp(doc, showToast, currentUser);
                        }}
                      />
                    ))}
                  </tr>
                );
              };

              const out: React.ReactNode[] = [];
              // Spec 8 §23 — shared grouping rule (lib/grouping): statuses in
              // their workflow order, dates per day chronologically, empty last.
              const activeGroupKey = resolveGroupKey(groupKey, DOC_GROUP_OPTIONS);
              if (activeGroupKey) {
                const kind = DOC_GROUP_KIND[activeGroupKey];
                const groups = groupRows(
                  filtered,
                  (d) =>
                    kind === "date"
                      ? dateBucket(docDateValue(d, activeGroupKey), fmtDate)
                      : categoryBucket(documentColumnValue(d, activeGroupKey)),
                  kind,
                  activeGroupKey === "status" ? DOCUMENT_STATUSES : undefined,
                );
                let i = 0;
                const groupLabel =
                  DOCUMENT_COLUMNS.find((c) => c.key === activeGroupKey)
                    ?.label ?? "";
                for (const { key: gk, label: name, rows: items } of groups) {
                  out.push(
                    <tr
                      key={`g-${gk}`}
                      className="bg-[var(--color-bg-soft)] text-[13px]"
                    >
                      <td
                        colSpan={colSpan}
                        className="border border-[var(--color-border)] px-4 py-2 text-right"
                      >
                        <span className="font-bold text-[var(--color-fg)]">
                          {groupLabel}: {name}
                        </span>
                        <span className="mx-2 text-[var(--color-fg-muted)]">
                          ({items.length})
                        </span>
                      </td>
                    </tr>,
                  );
                  for (const d of items) out.push(renderDocRow(d, i++));
                }
              } else {
                filtered.forEach((d, i) => out.push(renderDocRow(d, i)));
              }
              return out;
            })()}

            {/* Add-new prompt row */}
            {canEdit && (
              <tr
                onClick={() => setNewDocOpen(true)}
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
                    {ci === 0 ? "הוסף מסמך חדש..." : null}
                  </Td>
                ))}
              </tr>
            )}

            {/* Empty spreadsheet rows */}
            {Array.from({ length: EMPTY_ROW_COUNT }).map((_, i) => (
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

      {/* Bottom segmentation tab strip — copied verbatim from Tasks. */}
      <div className="flex items-stretch overflow-x-auto border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]">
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
                    "flex cursor-pointer items-center gap-2 border-b-[3px] px-10 py-3.5 text-[14px] transition-colors",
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
            <button
              type="button"
              onClick={addSegment}
              aria-label="הוסף פילוח"
              className="grid w-14 place-items-center border-b-[3px] border-transparent text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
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

      {/* Segment tab right-click context menu. */}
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
                  saveCurrentSegment();
                  setSegMenu(null);
                }}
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

      {/* "New segment / new tab" name prompt. */}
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

      {/* Bulk-actions bar — unified Style B (matches Tasks / Contacts /
          Users). The old Style A markup was replaced by the shared
          BulkActionBar component so every view's selection toolbar
          has identical spacing, icons, and colors. */}
      <BulkActionBar
        count={selected.size}
        noun="מסמכים"
        onClearSelection={() => setSelected(new Set())}
        onDelete={() => handleDelete(Array.from(selected))}
        statusOptions={DOCUMENT_STATUSES.map((s) => ({
          value: s,
          label: s,
          dot: DOCUMENT_STATUS_CONFIG[s].dot,
        }))}
        onStatusChange={(v) => handleBulkStatus(v as DocumentStatus)}
      />

      {excelOpen && (
        <ExcelImportExportDialog
          items={filtered}
          totalCount={documents.length}
          columns={visibleColumns.map((c) => ({
            key: c.key,
            label: c.label,
          }))}
          getCellValue={(d, key) =>
            documentColumnValue(d, key as DocColKey, fmtDate)
          }
          fileName="documents.csv"
          subtitle="ייבוא או ייצוא של רשימת המסמכים"
          onClose={() => setExcelOpen(false)}
        />
      )}

      {newDocOpen && (
        <NewDocumentDialog
          linkableContacts={linkableContacts}
          opportunities={opportunities.map((o) => ({
            id: o.id,
            title: o.title,
            contactId: o.contactId,
          }))}
          initialRecipientId={newDocInitialRecipientId}
          onClose={() => {
            setNewDocOpen(false);
            setNewDocInitialRecipientId(undefined);
          }}
          onSave={handleCreate}
        />
      )}

      {openDocLive && (
        <DocumentDrawerPanel
          document={openDocLive}
          linkableContacts={linkableContacts}
          currentUser={currentUser}
          onClose={() => setOpenDoc(null)}
          onUpdate={handleUpdate}
          // The drawer's own "מחק מסמך" → "אישור מחיקה" pill is already the
          // double confirmation; a third modal on top of it read as "nothing
          // happened" (QA BUG-013).
          onDelete={() => executeDelete([openDocLive.id])}
          onToast={showToast}
          mentionOptions={buildMentionOptions({
            contacts: linkableContacts,
            opportunities,
            tasks,
          })}
          onResetSignatures={async (id) => {
            const res = await resetDocumentSignaturesAction(id);
            if (res.error || !res.data) {
              showToast(res.error ?? "איפוס נכשל");
              return;
            }
            setDocuments((prev) =>
              prev.map((d) => (d.id === id ? res.data! : d)),
            );
            showToast("החתימות אופסו בהצלחה");
            void createDocumentActivityAction(
              id,
              `החתימות אופסו על ידי ${currentUser}.`,
            );
          }}
        />
      )}

      {pendingDeleteIds && (
        <ConfirmDeleteDialog
          title={
            pendingDeleteIds.length === 1
              ? "מחיקת מסמך"
              : `מחיקת ${pendingDeleteIds.length} מסמכים`
          }
          message={
            pendingDeleteIds.length === 1
              ? "האם למחוק את המסמך? הוא יועבר לסל המחזור ויישמר בו 30 יום."
              : `האם למחוק ${pendingDeleteIds.length} מסמכים? הם יועברו לסל המחזור ויישמרו בו 30 יום.`
          }
          onCancel={() => setPendingDeleteIds(null)}
          onConfirm={() => {
            const ids = pendingDeleteIds;
            setPendingDeleteIds(null);
            void executeDelete(ids);
          }}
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
 * Cell display + inline-edit plumbing.
 *
 * The mapping is column → (display, kind, current-value, patch-builder).
 * `docNumber` is special: it opens the drawer instead of editing inline,
 * matching how Tasks/Contacts use the title column.
 * ----------------------------------------------------------------------- */

/** Editor kind per editable column. */
function docColKind(col: DocColKey): EditKind {
  if (col === "expiresAt") return "datetime";
  if (col === "status") return "select";
  return "text";
}

/** Raw string the editor opens with — must round-trip with the display. */
function docColEditValue(
  doc: CrmDocument,
  col: DocColKey,
  contacts: Contact[],
): string {
  switch (col) {
    case "status":
      return doc.status;
    case "recipient":
      return doc.recipientContactId ?? "";
    case "linkedPipeline":
      return doc.linkedPipeline;
    case "expiresAt":
      return doc.expiresAt ?? "";
    case "docNumber":
      return doc.docNumber;
    case "createdAt":
      return doc.createdAt;
    case "sentAt":
    case "signedAt":
    case "signatureProgress":
    case "actions":
      // Tracking + actions columns are never inline-edited.
      return "";
  }
  void contacts;
  return "";
}

/** Translate a raw editor commit into a DocumentInput patch. */
function buildDocPatch(
  doc: CrmDocument,
  col: DocColKey,
  raw: string,
  contacts: Contact[],
): Partial<DocumentInput> | null {
  const v = raw.trim();
  switch (col) {
    case "status": {
      const next = v as DocumentStatus;
      if (!DOCUMENT_STATUSES.includes(next)) return null;
      if (doc.status === next) return null;
      return { status: next };
    }
    case "recipient": {
      // empty → clear; otherwise look up the contact by id and copy snapshot.
      if (!v) {
        return {
          recipientContactId: null,
          recipientName: "",
          recipientEmail: "",
          recipientPhone: "",
        };
      }
      const c = contacts.find((x) => x.id === v);
      if (!c) return null;
      return {
        recipientContactId: c.id,
        recipientName: c.fullName,
        recipientEmail: c.email,
        recipientPhone: c.phone,
      };
    }
    case "linkedPipeline":
      return { linkedPipeline: v };
    case "expiresAt":
      return { expiresAt: v || null };
    default:
      return null;
  }
}

function DocBodyCell({
  colKey,
  doc,
  contacts,
  selectionMode,
  editing,
  onOpenDrawer,
  onStatusChange,
  onRecipientsChange,
  onEditStart,
  onEditCommit,
  onEditCancel,
  onCopyLink,
  onSendEmail,
  onSendWhatsapp,
}: {
  colKey: DocColKey;
  doc: CrmDocument;
  contacts: Contact[];
  selectionMode: boolean;
  editing: boolean;
  onOpenDrawer: () => void;
  onStatusChange: (s: DocumentStatus) => void;
  onRecipientsChange: (next: DocumentRecipient[]) => void;
  onEditStart: () => void;
  onEditCommit: (raw: string) => void;
  onEditCancel: () => void;
  onCopyLink: () => void;
  onSendEmail: () => void;
  onSendWhatsapp: () => void;
}) {
  // docNumber opens the drawer; the tracking + actions columns are
  // read-only; status uses its own pill menu. Everything else is editable
  // inline (except while bulk-selecting).
  const editable =
    !selectionMode &&
    colKey !== "docNumber" &&
    colKey !== "createdAt" &&
    colKey !== "status" &&
    colKey !== "sentAt" &&
    colKey !== "signedAt" &&
    colKey !== "signatureProgress" &&
    colKey !== "actions";

  const wrap = (display: React.ReactNode, dir?: "ltr" | "rtl") => (
    <InlineEditCell
      editing={editing}
      editable={editable}
      display={display}
      value={docColEditValue(doc, colKey, contacts)}
      kind={docColKind(colKey)}
      options={
        colKey === "status"
          ? DOCUMENT_STATUSES.map((s) => ({ value: s, label: s }))
          : undefined
      }
      dir={dir}
      onStart={onEditStart}
      onCommit={onEditCommit}
      onCancel={onEditCancel}
    />
  );

  switch (colKey) {
    case "docNumber":
      // Cell text in flow + full-cell transparent button on top so a click
      // anywhere in the cell opens the drawer (Tasks-style title column).
      // OpenItemIndicator sits on the visual left of the cell as the
      // explicit "open item" affordance.
      return (
        <Td className="group font-mono font-medium text-[var(--color-fg)]">
          <span className="flex items-center justify-between gap-2">
            <span
              className={[
                "min-w-0 truncate",
                selectionMode ? "" : "group-hover:underline",
              ].join(" ")}
            >
              {doc.docNumber}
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
              aria-label={`פתח ${doc.docNumber}`}
              onClick={onOpenDrawer}
              className="absolute inset-0 cursor-pointer"
            />
          )}
        </Td>
      );
    case "status":
      return (
        <Td className="text-center">
          <DocStatusInlineCell status={doc.status} onChange={onStatusChange} />
        </Td>
      );
    case "recipient":
      return (
        <Td className="text-[var(--color-fg)]">
          <DocRecipientsInlineCell
            doc={doc}
            contacts={contacts}
            disabled={selectionMode}
            onChange={onRecipientsChange}
          />
        </Td>
      );
    case "linkedPipeline":
      return (
        <Td className="text-[var(--color-fg)]">
          {wrap(
            doc.linkedPipeline ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-bg-soft)] px-3 py-1 text-[12px] font-medium">
                {doc.linkedPipeline}
              </span>
            ) : (
              <span className="text-[var(--color-fg-subtle)]">—</span>
            ),
          )}
        </Td>
      );
    case "expiresAt":
      return (
        <Td className="text-center text-[var(--color-fg-muted)]" dir="ltr">
          {wrap(fmtDocDateTime(doc.expiresAt), "ltr")}
        </Td>
      );
    case "sentAt":
      return (
        <Td className="text-center text-[var(--color-fg-muted)]" dir="ltr">
          {doc.sentAt ? fmtDocDateTime(doc.sentAt) : (
            <span className="text-[var(--color-fg-subtle)]">—</span>
          )}
        </Td>
      );
    case "signedAt":
      return (
        <Td className="text-center text-[var(--color-fg-muted)]" dir="ltr">
          {doc.signedAt ? fmtDocDateTime(doc.signedAt) : (
            <span className="text-[var(--color-fg-subtle)]">—</span>
          )}
        </Td>
      );
    case "signatureProgress": {
      const total = (doc.signatureFields ?? []).length;
      if (total === 0) {
        return (
          <Td className="text-center">
            <span className="text-[var(--color-fg-subtle)]">—</span>
          </Td>
        );
      }
      return (
        <Td className="text-center">
          <span
            className="inline-flex items-center rounded-full bg-[var(--color-bg-soft)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--color-fg-muted)]"
            translate="no"
          >
            {total}
          </span>
        </Td>
      );
    }
    case "actions":
      return (
        <Td className="text-center">
          <div data-tour="documents-send" className="inline-flex items-center gap-1">
            <DocActionButton
              label="העתק קישור"
              onClick={onCopyLink}
              icon={<DocLinkGlyph />}
            />
            <DocActionButton
              label="שליחה במייל"
              onClick={onSendEmail}
              icon={<DocMailGlyph />}
            />
            <DocActionButton
              label="שליחה בוואטסאפ"
              onClick={onSendWhatsapp}
              icon={<DocWhatsappGlyph />}
            />
          </div>
        </Td>
      );
    case "createdAt":
      return (
        <Td className="text-center text-[var(--color-fg-muted)]" dir="ltr">
          {fmtDate(doc.createdAt)}
        </Td>
      );
  }
}

/** Small icon button used in the table's Quick Actions cell. Keeps each
 *  action small (28×28) so a single row stays visually quiet; the tooltip
 *  exposes the label for both mouse-hover and screen readers. */
function DocActionButton({
  label,
  icon,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      title={label}
      aria-label={label}
      className="grid h-7 w-7 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
    >
      {icon}
    </button>
  );
}

function DocLinkGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

function DocMailGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </svg>
  );
}

function DocWhatsappGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 2.1.55 4.15 1.6 5.96L2 22l4.27-1.12a9.93 9.93 0 0 0 5.77 1.82h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.84 9.84 0 0 0 12.04 2zm5.78 13.95c-.24.69-1.42 1.32-1.96 1.4-.5.07-1.13.1-1.82-.12-.42-.13-.95-.31-1.64-.61-2.88-1.24-4.76-4.14-4.9-4.33-.14-.19-1.17-1.56-1.17-2.98 0-1.42.74-2.12 1.01-2.4.27-.28.59-.35.79-.35.2 0 .39 0 .56.01.18.01.43-.07.67.51.24.59.83 2.02.9 2.17.07.14.12.31.02.5-.1.19-.15.31-.29.48-.14.17-.3.38-.43.51-.14.13-.29.28-.13.55.16.27.72 1.18 1.54 1.91 1.06.94 1.95 1.23 2.22 1.37.27.14.43.12.59-.07.16-.19.69-.81.88-1.08.19-.27.38-.23.64-.14.27.1 1.69.8 1.98.94.29.14.49.21.55.33.07.12.07.69-.17 1.38z" />
    </svg>
  );
}

/** Two-letter initials from a display name. */
function chipInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return parts[0][0] + parts[1][0];
  return name.trim().slice(0, 2) || "?";
}

/** Deterministic avatar background from a name — keeps the same recipient
 *  the same color across rows. The palette echoes the design. */
const AVATAR_PALETTE = [
  "bg-[#9DD9B8] text-[#053B22]", // green
  "bg-[#F8A4A4] text-[#5E1D1D]", // coral
  "bg-[#1F2937] text-white", // navy
  "bg-[#F2C879] text-[#4B330B]", // amber
  "bg-[#A89BFB] text-white", // lilac
  "bg-[#7AB7E3] text-[#0B2D45]", // sky
];

function avatarTheme(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

/** Recipient chip with avatar + hover-popover card. Card pops below-left so
 *  it doesn't get clipped by the table's overflow. */
function RecipientChip({
  name,
  company,
  phone,
  email,
  badge,
}: {
  name: string;
  company: string;
  phone: string;
  email: string;
  /** Small overflow indicator on top of the avatar (e.g. "+2"). */
  badge?: string;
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
        right: window.innerWidth - rect.right, // RTL: anchor by physical-right edge
      });
    }
    setHover(true);
  };

  return (
    <>
      <span
        ref={wrapRef}
        onMouseEnter={openCard}
        onMouseLeave={() => setHover(false)}
        className="inline-flex cursor-default items-center gap-1.5 rounded-full border border-[var(--color-border-soft)] bg-white py-1 pl-2 pr-1 text-[12px] font-medium text-[var(--color-fg)]"
      >
        {badge && (
          <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[var(--color-bg-soft)] px-1 text-[10px] font-bold text-[var(--color-fg-muted)]">
            {badge}
          </span>
        )}
        <span className="line-clamp-1">{name}</span>
        <span
          className={[
            "grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10px] font-bold",
            avatarTheme(name),
          ].join(" ")}
        >
          {chipInitials(name)}
        </span>
      </span>

      {hover && coords &&
        createPortal(
          <div
            dir="rtl"
            onMouseEnter={() => setHover(true)}
            onMouseLeave={() => setHover(false)}
            style={{ top: coords.top, right: coords.right }}
            className="pointer-events-auto fixed z-[80] w-[280px] rounded-2xl bg-white p-4 shadow-[0_12px_32px_rgba(15,17,21,0.18)] ring-1 ring-[var(--color-border-soft)]"
          >
            <div className="flex items-center gap-3">
              <span
                className={[
                  "grid h-10 w-10 shrink-0 place-items-center rounded-full text-[13px] font-bold",
                  avatarTheme(name),
                ].join(" ")}
              >
                {chipInitials(name)}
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
                      <PhoneTinyGlyph />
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
                      <MailTinyGlyph />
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

function PhoneTinyGlyph() {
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
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.37 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.33 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />
    </svg>
  );
}

function MailTinyGlyph() {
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
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m4 7 8 6 8-6" />
    </svg>
  );
}

/** Build a DocumentRecipient from a contact (used when a row is toggled on
 *  from the multi-picker). */
function contactToRecipient(c: Contact): DocumentRecipient {
  return {
    contactId: c.id,
    name: c.fullName,
    email: c.email,
    phone: c.phone,
    company: c.company,
  };
}

/** Multi-recipient inline cell — renders a row of chip buttons and a "+N"
 *  overflow when there are more than 3. Clicking the cell opens a portal
 *  panel with a search field and per-row checkmarks; toggling adds/removes
 *  recipients on the document without auto-closing, so the user can pick
 *  several in a row. */
function DocRecipientsInlineCell({
  doc,
  contacts,
  disabled,
  onChange,
}: {
  doc: CrmDocument;
  contacts: Contact[];
  disabled: boolean;
  onChange: (next: DocumentRecipient[]) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);

  const recipients = documentRecipients(doc);
  const recipientIds = new Set(
    recipients.map((r) => r.contactId).filter((x): x is string => !!x),
  );
  const MAX_VISIBLE_CHIPS = 3;

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      setCoords({
        top: rect.bottom + 6,
        left: rect.left,
        width: Math.max(rect.width, 300),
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
    .slice(0, 40);

  const toggle = (c: Contact) => {
    if (recipientIds.has(c.id)) {
      onChange(recipients.filter((r) => r.contactId !== c.id));
    } else {
      onChange([...recipients, contactToRecipient(c)]);
    }
  };

  const removeAt = (idx: number) => {
    onChange(recipients.filter((_, i) => i !== idx));
  };

  const visible = recipients.slice(0, MAX_VISIBLE_CHIPS);
  const overflow = recipients.length - visible.length;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openMenu())}
        aria-expanded={open}
        className={[
          "-mx-1 flex w-full flex-wrap items-center justify-start gap-1.5 rounded-[8px] px-1 py-0.5 text-right transition-colors disabled:cursor-default",
          open ? "bg-[var(--color-bg-soft)]" : "hover:bg-[var(--color-bg-soft)]",
        ].join(" ")}
      >
        {recipients.length === 0 ? (
          <span className="text-[var(--color-fg-subtle)]">—</span>
        ) : (
          <>
            {visible.map((r, i) => {
              const linked = r.contactId
                ? contacts.find((c) => c.id === r.contactId)
                : null;
              const name =
                linked?.fullName || r.name || r.email || r.phone || "—";
              return (
                <RecipientChip
                  key={`${r.contactId ?? i}-${i}`}
                  name={name}
                  company={linked?.company ?? r.company ?? ""}
                  phone={linked?.phone ?? r.phone}
                  email={linked?.email ?? r.email}
                  badge={i === 0 && overflow > 0 ? `+${overflow}` : undefined}
                />
              );
            })}
          </>
        )}
      </button>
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
            {/* Selected chips row + clear-all */}
            {recipients.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--color-border-soft)] px-3 py-2">
                {recipients.map((r, i) => (
                  <span
                    key={`sel-${r.contactId ?? i}-${i}`}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--color-border-soft)] bg-white py-0.5 pl-1 pr-2 text-[12px] font-medium text-[var(--color-fg)]"
                  >
                    {r.name || r.email || r.phone || "—"}
                    <button
                      type="button"
                      onClick={() => removeAt(i)}
                      aria-label="הסר"
                      className="grid h-4 w-4 place-items-center rounded-full text-[var(--color-fg-subtle)] hover:bg-[#FFE0E2] hover:text-[#FF2056]"
                    >
                      <svg
                        width="9"
                        height="9"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <path d="M18 6 6 18M6 6l12 12" />
                      </svg>
                    </button>
                  </span>
                ))}
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="ms-auto text-[11px] font-medium text-[#FF2056] hover:underline"
                >
                  נקה הכל
                </button>
              </div>
            )}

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
                placeholder="חפש והוסף נמענים נוספים…"
                className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)]"
              />
            </div>
            <div className="max-h-[260px] overflow-y-auto py-1">
              {filtered.length === 0 && (
                <p className="px-3 py-4 text-center text-[12px] text-[var(--color-fg-muted)]">
                  אין תוצאות
                </p>
              )}
              {filtered.map((c) => {
                const checked = recipientIds.has(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => toggle(c)}
                    className={[
                      "flex w-full items-center gap-2 px-3 py-2 text-right transition-colors hover:bg-[var(--color-bg-soft)]",
                      checked ? "bg-[var(--color-bg-soft)]/60" : "",
                    ].join(" ")}
                  >
                    <span
                      aria-hidden="true"
                      className={[
                        "grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[4px] transition-colors",
                        checked
                          ? "bg-[var(--color-primary)] text-white"
                          : "border border-[var(--color-border)] bg-white",
                      ].join(" ")}
                    >
                      {checked && <CheckIcon size={11} strokeWidth={3} />}
                    </span>
                    <span
                      className={[
                        "grid h-9 w-9 shrink-0 place-items-center rounded-full text-[12px] font-bold",
                        avatarTheme(c.fullName),
                      ].join(" ")}
                    >
                      {chipInitials(c.fullName)}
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
            <div className="border-t border-[var(--color-border-soft)] px-3 py-2 text-left">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setSearch("");
                }}
                className="rounded-full bg-[var(--color-fg)] px-3 py-1 text-[12px] font-semibold text-white transition-opacity hover:opacity-90"
              >
                סגור
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/** Pill that opens a portaled status menu on click — matches the table
 * cell pattern Tasks/Contacts use. */
function DocStatusInlineCell({
  status,
  onChange,
}: {
  status: DocumentStatus;
  onChange: (s: DocumentStatus) => void;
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

  const cfg = DOCUMENT_STATUS_CONFIG[status];
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? setOpen(false) : openMenu())}
        className="cursor-pointer"
      >
        <span
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold"
          style={{ backgroundColor: cfg.bg, color: cfg.fg }}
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
            {DOCUMENT_STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                role="menuitem"
                onClick={() => {
                  onChange(s);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span>{s}</span>
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: DOCUMENT_STATUS_CONFIG[s].dot }}
                />
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

/* --------------------------------------------------------------------------
 * Table-level Quick Actions. Same channels as `deliverSignLink` but with
 * per-action audit-log entries written via the document_activities table.
 * Copy-link is intentionally NOT logged (per product spec — copying a link
 * isn't a customer-facing event).
 * ------------------------------------------------------------------------ */

function buildSignUrl(doc: CrmDocument): string | null {
  if (!doc.signToken || typeof window === "undefined") return null;
  return `${window.location.origin}/sign/${doc.signToken}`;
}

function buildRecipient(doc: CrmDocument): {
  name: string;
  email: string;
  phone: string;
} {
  const primary = doc.recipients?.[0] ?? null;
  return {
    name: primary?.name ?? doc.recipientName ?? "",
    email: primary?.email ?? doc.recipientEmail ?? "",
    phone: (primary?.phone ?? doc.recipientPhone ?? "").replace(/[^\d]/g, ""),
  };
}

/** Copy the public sign link to the clipboard. Intentionally NOT logged
 *  in the document activity feed — it's a private sender action. */
async function quickCopyLink(
  doc: CrmDocument,
  showToast: (m: string) => void,
): Promise<void> {
  const signUrl = buildSignUrl(doc);
  if (!signUrl) {
    showToast("חסר קישור חתימה למסמך");
    return;
  }
  try {
    await navigator.clipboard.writeText(signUrl);
    showToast("הקישור הועתק");
  } catch {
    showToast("ההעתקה נכשלה");
  }
}

/** Open the system mail client with the sign link + the doc's `emailNotes`
 *  prepended to the body. Logs an audit entry. */
async function quickSendEmail(
  doc: CrmDocument,
  showToast: (m: string) => void,
  currentUser: string,
): Promise<void> {
  const signUrl = buildSignUrl(doc);
  if (!signUrl) {
    showToast("חסר קישור חתימה למסמך");
    return;
  }
  const { name, email } = buildRecipient(doc);
  const subject = encodeURIComponent(
    `חתימה דיגיטלית: ${doc.title || doc.docNumber}`,
  );
  const intro = doc.emailNotes?.trim();
  const body = encodeURIComponent(
    `שלום ${name},\n\n${intro ? `${intro}\n\n` : ""}נשלח אליך מסמך לחתימה.\nליחצו כאן לחתימה: ${signUrl}\n`,
  );
  window.location.assign(`mailto:${email}?subject=${subject}&body=${body}`);
  showToast("פותח לקוח מייל…");
  void createDocumentActivityAction(
    doc.id,
    `המסמך נשלח במייל על ידי ${currentUser}.`,
  );
}

/** Open WhatsApp Web/desktop with a prefilled message + the doc's
 *  `emailNotes` prepended. Logs an audit entry. */
async function quickSendWhatsapp(
  doc: CrmDocument,
  showToast: (m: string) => void,
  currentUser: string,
): Promise<void> {
  const signUrl = buildSignUrl(doc);
  if (!signUrl) {
    showToast("חסר קישור חתימה למסמך");
    return;
  }
  const { name, phone } = buildRecipient(doc);
  const intro = doc.emailNotes?.trim();
  const text = encodeURIComponent(
    `שלום ${name},\n${intro ? `${intro}\n` : ""}נשלח אליך מסמך לחתימה: ${signUrl}`,
  );
  const url = phone
    ? `https://wa.me/${phone}?text=${text}`
    : `https://wa.me/?text=${text}`;
  window.open(url, "_blank", "noopener,noreferrer");
  showToast("פותח וואטסאפ…");
  void createDocumentActivityAction(
    doc.id,
    `המסמך נשלח בוואטסאפ על ידי ${currentUser}.`,
  );
}

/** Fire the chosen client-side delivery channel for a freshly-created
 *  document. Email opens the system handler with a prefilled body;
 *  WhatsApp opens wa.me with the recipient's phone if available. The
 *  document is already saved on the server with status "ממתין לחתימה".
 *  Audit-logs the delivery via the activity feed. */
async function deliverSignLink(
  doc: CrmDocument,
  method: DocumentDeliveryMethod,
  showToast: (m: string) => void,
  currentUser: string = "אני",
): Promise<void> {
  if (!doc.signToken) {
    showToast("חסר קישור חתימה למסמך");
    return;
  }
  if (typeof window === "undefined") return;
  const signUrl = `${window.location.origin}/sign/${doc.signToken}`;
  const primary = doc.recipients?.[0] ?? null;
  const name = primary?.name ?? doc.recipientName ?? "";
  const phone = (primary?.phone ?? doc.recipientPhone ?? "").replace(
    /[^\d]/g,
    "",
  );
  const email = primary?.email ?? doc.recipientEmail ?? "";
  const title = doc.title || doc.docNumber;

  const intro = doc.emailNotes?.trim();
  if (method === "email") {
    const subject = encodeURIComponent(`חתימה דיגיטלית: ${title}`);
    const body = encodeURIComponent(
      `שלום ${name},\n\n${intro ? `${intro}\n\n` : ""}נשלח אליך מסמך לחתימה.\nליחצו כאן לחתימה: ${signUrl}\n`,
    );
    window.location.assign(`mailto:${email}?subject=${subject}&body=${body}`);
    showToast("פותח לקוח מייל…");
    void createDocumentActivityAction(
      doc.id,
      `המסמך נשלח במייל על ידי ${currentUser}.`,
    );
    return;
  }
  // method === "whatsapp"
  const text = encodeURIComponent(
    `שלום ${name},\n${intro ? `${intro}\n` : ""}נשלח אליך מסמך לחתימה: ${signUrl}`,
  );
  const url = phone
    ? `https://wa.me/${phone}?text=${text}`
    : `https://wa.me/?text=${text}`;
  window.open(url, "_blank", "noopener,noreferrer");
  showToast("פותח וואטסאפ…");
  void createDocumentActivityAction(
    doc.id,
    `המסמך נשלח בוואטסאפ על ידי ${currentUser}.`,
  );
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  // Chunk to avoid hitting argument-length limits on very large PDFs.
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/* -------------------------------------------------------------------------
 * Shared spreadsheet cells — same look as Tasks/Contacts (cv-grid).
 * ----------------------------------------------------------------------- */

function ModernCheckbox({
  checked,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  onChange: () => void;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={(e) => {
        e.stopPropagation();
        onChange();
      }}
      className={[
        "grid h-4 w-4 place-items-center rounded-[5px] transition-colors",
        checked
          ? "bg-[var(--color-primary)] text-white"
          : "border border-[var(--color-border)] bg-white",
      ].join(" ")}
    >
      {checked && (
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
          <path d="M20 6 9 17l-5-5" />
        </svg>
      )}
    </button>
  );
}

function SortArrowsGlyph({ dir }: { dir: "asc" | "desc" | null }) {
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


/* -------------------------------------------------------------------------
 * Toolbar popover + panel primitives — copied verbatim from TasksView so the
 * filter / sort / group / hide-columns affordances look and behave identically
 * to Contacts and Tasks.
 * ----------------------------------------------------------------------- */

type OpenTool = SharedOpenTool;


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


