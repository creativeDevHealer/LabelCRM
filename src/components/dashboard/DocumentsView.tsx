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
import {
  InlineEditCell,
  type EditKind,
} from "@/components/dashboard/InlineEditCell";
import { ExcelImportExportDialog } from "@/components/dashboard/ExcelImportExportDialog";
import {
  type OpenTool as SharedOpenTool,
  ToolbarPopover,
  PanelHeader,
  PanelItem,
  FilterGlyph,
  SortGlyph,
  HideColumnsGlyph,
} from "@/components/dashboard/Toolbar";
import { FilterChainPanel } from "@/components/dashboard/FilterChainPanel";
import { SortPanel, GroupPanel } from "@/components/dashboard/SortGroupPanels";
import { ActiveFiltersBar } from "@/components/dashboard/ActiveFiltersBar";
import { Th, Td } from "@/components/dashboard/DataTableCells";
import {
  FILTER_OPERATORS,
  type FilterConditionBase,
  type FilterLogic,
  type FilterOp,
  computeAutofitWidth,
  fmtDate,
  fmtDateWithTime,
  normalizeFilters as normalizeFiltersShared,
} from "@/lib/dashboard-utils";
import type { Contact } from "@/lib/db/contact-types";
import {
  type CrmDocument,
  type DocColKey,
  type DocumentInput,
  type DocumentRecipient,
  type DocumentStatus,
  type SignatureBox,
  DOCUMENT_COLUMNS,
  DOCUMENT_STATUSES,
  DOCUMENT_STATUS_CONFIG,
  documentColumnValue,
  documentMatchesTextSearch,
  documentRecipients,
} from "@/lib/db/document-types";
import { evaluateFilterChain } from "@/lib/evaluate-filter-chain";
import { saveSegments } from "@/lib/segments-storage";

type FilterCondition = FilterConditionBase<DocColKey>;

// Columns that group meaningfully. Everything else is too granular to bucket.
const GROUPABLE: DocColKey[] = ["status", "expiresAt", "createdAt"];
import {
  createDocumentAction,
  updateDocumentAction,
  deleteDocumentsAction,
  setDocumentsStatusAction,
  uploadDocumentPdfAction,
  attachPdfToDocumentAction,
} from "@/app/dashboard/documents/actions";
import { DocumentDrawerPanel } from "@/components/dashboard/DocumentDrawerPanel";
import { NewDocumentDialog } from "@/components/dashboard/NewDocumentDialog";

const TABS: { value: "הכל" | DocumentStatus; label: string }[] = [
  { value: "הכל", label: "הכל" },
  { value: "טיוטה", label: "טיוטה" },
  { value: "נשלח ללקוח", label: "נשלח" },
  { value: "ממתין לחתימה", label: "ממתין לחתימה" },
  { value: "חתום", label: "חתום" },
];

const DEFAULT_COL_WIDTH: Record<DocColKey, number> = {
  docNumber: 180,
  status: 160,
  recipient: 220,
  linkedPipeline: 200,
  expiresAt: 170,
  createdAt: 160,
};
const FALLBACK_COL_WIDTH = 170;
const MIN_COL_WIDTH = 64;
const MAX_COL_WIDTH = 640;

const COLWIDTHS_STORAGE_KEY = "labelcrm-doc-colwidths";
const WRAP_STORAGE_KEY = "labelcrm-doc-wrap";
const TOOLBAR_STORAGE_KEY = "labelcrm-doc-toolbar-collapsed";
const SEGMENTS_STORAGE_KEY = "labelcrm-doc-segments";
const SEGMENTS_COLLAPSED_STORAGE_KEY = "labelcrm-doc-segments-collapsed";
const DEFAULT_DOC_SEGMENTS = ["כל המסמכים"] as const;
const DEFAULT_COLUMN_ORDER: DocColKey[] = DOCUMENT_COLUMNS.map((c) => c.key);

type SavedSegment = {
  name: string;
  filters: FilterCondition[];
  hiddenCols: string[];
  groupKey: DocColKey | null;
  sortKey: DocColKey | null;
  sortDir: "asc" | "desc";
  columnOrder: DocColKey[];
};

const normalizeFilters = (raw: unknown): FilterCondition[] =>
  normalizeFiltersShared<DocColKey>(raw, "docNumber");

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
  currentUser = "אני",
}: {
  initialDocuments?: CrmDocument[];
  linkableContacts?: Contact[];
  currentUser?: string;
}) {
  // SSR-safe defaults — every state seeded with the same value the server
  // produces. After mount, a single useEffect below replays the persisted
  // values from localStorage. This keeps the first client render identical
  // to the server-rendered HTML so React doesn't bail out on hydration.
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
  const [openDoc, setOpenDoc] = React.useState<CrmDocument | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);
  const [excelOpen, setExcelOpen] = React.useState(false);
  const [editingCell, setEditingCell] = React.useState<{
    id: string;
    col: DocColKey;
  } | null>(null);
  const [toolbarCollapsed, setToolbarCollapsed] = React.useState(false);
  const [wrapText, setWrapText] = React.useState(false);
  const [colWidths, setColWidths] = React.useState<Record<string, number>>({});
  const tableRef = React.useRef<HTMLTableElement>(null);
  const [openTool, setOpenTool] = React.useState<
    "filter" | "sort" | "group" | "columns" | null
  >(null);

  const widthOf = (key: string) =>
    colWidths[key] ?? DEFAULT_COL_WIDTH[key as DocColKey] ?? FALLBACK_COL_WIDTH;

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

  const toggleToolbar = () =>
    setToolbarCollapsed((on) => {
      const next = !on;
      try {
        localStorage.setItem(TOOLBAR_STORAGE_KEY, next ? "1" : "0");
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
  const [filters, setFilters] = React.useState<FilterCondition[]>([]);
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
      filters: [],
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
        setFilters([]);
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
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (w) setColWidths(JSON.parse(w));
      setWrapText(localStorage.getItem(WRAP_STORAGE_KEY) === "1");
      setToolbarCollapsed(localStorage.getItem(TOOLBAR_STORAGE_KEY) === "1");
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
        cur.filters.length > 0 ||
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
    () =>
      columnOrder
        .map((k) => DOCUMENT_COLUMNS.find((c) => c.key === k))
        .filter((c): c is (typeof DOCUMENT_COLUMNS)[number] => !!c),
    [columnOrder],
  );
  const visibleColumns = orderedColumns.filter((c) => !hiddenCols.has(c.key));

  const labelOf = (key: string) =>
    DOCUMENT_COLUMNS.find((c) => c.key === key)?.label ?? key;

  const addFilter = () =>
    setFilters((prev) => [
      ...prev,
      {
        id: `f_${Date.now()}_${Math.random().toString(36).slice(2)}`,
        column: "docNumber",
        op: "מכיל",
        value: "",
        logic: "AND",
      },
    ]);
  const updateFilter = (id: string, patch: Partial<FilterCondition>) =>
    setFilters((prev) =>
      prev.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    );
  const removeFilter = (id: string) =>
    setFilters((prev) => prev.filter((f) => f.id !== id));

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

  const showToast = React.useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2400);
  }, []);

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

    if (filters.length > 0) {
      rows = rows.filter((d) =>
        evaluateFilterChain(filters, (f) => {
          const v = documentColumnValue(d, f.column, fmtDate).toLowerCase();
          const needle = (f.value ?? "").toLowerCase();
          if (f.op === "לא ריק") return v.trim().length > 0;
          if (f.op === "שווה ל") return v === needle;
          if (f.op === "מתחיל ב") return v.startsWith(needle);
          return v.includes(needle);
        }),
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
    signatureBox: SignatureBox | null,
    sendImmediately: boolean,
  ) => {
    const status: DocumentStatus = sendImmediately ? "נשלח ללקוח" : "טיוטה";
    const res = await createDocumentAction({
      ...input,
      status,
      signatureBox,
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
          signatureBox,
        );
        if (att.data) created = att.data;
      }
    }
    setDocuments((prev) => [created, ...prev]);
    showToast(sendImmediately ? "המסמך נשלח לחתימה" : "המסמך נשמר כטיוטה");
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
    const res = await updateDocumentAction(id, patch);
    if (res.error || !res.data) {
      showToast(res.error ?? "שמירה נכשלה");
      return null;
    }
    setDocuments((prev) => prev.map((d) => (d.id === id ? res.data! : d)));
    return res.data;
  };

  const handleDelete = async (ids: string[]) => {
    if (ids.length === 0) return;
    const ok = window.confirm(
      ids.length === 1
        ? "האם למחוק את המסמך?"
        : `האם למחוק ${ids.length} מסמכים?`,
    );
    if (!ok) return;
    const res = await deleteDocumentsAction(ids);
    if (res.error) {
      showToast(res.error);
      return;
    }
    setDocuments((prev) => prev.filter((d) => !ids.includes(d.id)));
    setSelected(new Set());
    if (openDoc && ids.includes(openDoc.id)) setOpenDoc(null);
    showToast(ids.length === 1 ? "המסמך נמחק" : "המסמכים נמחקו");
  };

  const handleBulkStatus = async (status: DocumentStatus) => {
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    const res = await setDocumentsStatusAction(ids, status);
    if (res.error) {
      showToast(res.error);
      return;
    }
    setDocuments((prev) =>
      prev.map((d) => (ids.includes(d.id) ? { ...d, status } : d)),
    );
    showToast("הסטטוס עודכן");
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
      <div className="flex items-start justify-between gap-4 px-8 pb-6 pt-8">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-[var(--color-fg)]">
            ניהול מסמכים
          </h1>
          <p className="mt-1 text-[14px] text-[var(--color-fg-muted)]">
            ניהול מעקב ובקרה על כל המסמכים המופקים במערכת
          </p>
        </div>
        <button
          type="button"
          onClick={() => setNewDocOpen(true)}
          className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-medium text-white transition-opacity hover:opacity-90"
        >
          <span>מסמך חדש</span>
          <span className="text-[16px] leading-none">+</span>
        </button>
      </div>

      <div className="border-t border-[var(--color-border-soft)]" />

      {/* Status tabs + search */}
      <div className="flex items-center justify-between gap-4 px-8 py-4">
        <div className="flex items-center gap-1 rounded-xl bg-[var(--color-bg-soft)] p-1">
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

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleToolbar}
            aria-expanded={!toolbarCollapsed}
            aria-label={toolbarCollapsed ? "הצג סרגל סינון" : "הסתר סרגל סינון"}
            title={toolbarCollapsed ? "הצג סרגל סינון" : "הסתר סרגל סינון"}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className={[
                "transition-transform",
                toolbarCollapsed ? "" : "rotate-180",
              ].join(" ")}
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          <label className="flex h-10 w-[280px] items-center gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-3">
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

      {/* Toolbar — collapses entirely via the toggle next to the search. */}
      <div
        className={
          toolbarCollapsed
            ? "hidden"
            : "flex items-center justify-between gap-4 px-8 py-4"
        }
      >
        <div className="flex items-center gap-5">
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

          <div className="flex items-center gap-5">
            {/* Filter */}
            <ToolbarPopover
              id="filter"
              openTool={openTool}
              setOpenTool={setOpenTool}
              icon={<FilterGlyph />}
              label="סינון נתונים"
              width={280}
              active={filters.length > 0}
            >
              <FilterChainPanel<DocColKey>
                filters={filters}
                columnOptions={DOCUMENT_COLUMNS.map((c) => ({
                  value: c.key as string,
                  label: c.label,
                }))}
                onAdd={addFilter}
                onUpdate={updateFilter}
                onRemove={removeFilter}
                onClear={() => setFilters([])}
              />
            </ToolbarPopover>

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
              />
            </ToolbarPopover>

            {/* Group */}
            <ToolbarPopover
              id="group"
              openTool={openTool}
              setOpenTool={setOpenTool}
              icon={<LayersIcon size={16} />}
              label="קיבוץ שורות"
              width={220}
              scrollable
              active={!!groupKey}
            >
              <GroupPanel
                options={GROUPABLE.map((key) => {
                  const col = DOCUMENT_COLUMNS.find((c) => c.key === key)!;
                  return { key, label: col.label };
                })}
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
                <div className="py-1.5">
                  <SortableContext
                    items={columnOrder}
                    strategy={verticalListSortingStrategy}
                  >
                    {columnOrder.map((key) => (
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

      <ActiveFiltersBar<DocColKey>
        filters={filters}
        labelOf={(k) => labelOf(k as string)}
        onRemove={removeFilter}
        onClear={() => setFilters([])}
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
                      />
                    ))}
                  </tr>
                );
              };

              const out: React.ReactNode[] = [];
              if (groupKey) {
                const groups = new Map<string, CrmDocument[]>();
                for (const d of filtered) {
                  const k = documentColumnValue(d, groupKey, fmtDate) || "—";
                  const arr = groups.get(k) ?? [];
                  arr.push(d);
                  groups.set(k, arr);
                }
                let i = 0;
                const groupLabel =
                  DOCUMENT_COLUMNS.find((c) => c.key === groupKey)?.label ?? "";
                for (const [name, items] of groups) {
                  out.push(
                    <tr
                      key={`g-${name}`}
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
      <div className="flex items-stretch border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]">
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

      {/* Bulk-actions bar */}
      {selected.size > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
          <div className="pointer-events-auto flex items-center gap-4 rounded-2xl bg-white px-5 py-3 shadow-[0_12px_32px_rgba(15,17,21,0.18)] ring-1 ring-[var(--color-border-soft)]">
            <span className="text-[13px] font-bold text-[var(--color-fg)]">
              {selected.size} נבחרו
            </span>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className="h-9 rounded-xl border border-[var(--color-border)] bg-white px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              בטל בחירה
            </button>
            <Dropdown
              value=""
              onChange={(v) => handleBulkStatus(v as DocumentStatus)}
              options={DOCUMENT_STATUSES.map((s) => ({ value: s, label: s }))}
              placeholder="שינוי סטטוס"
              size="sm"
            />
            <button
              type="button"
              onClick={() => handleDelete(Array.from(selected))}
              className="h-9 rounded-xl border border-[#FF2056]/30 bg-white px-4 text-[13px] font-semibold text-[#FF2056] transition-colors hover:bg-[#FF2056]/8"
            >
              מחק
            </button>
          </div>
        </div>
      )}

      {excelOpen && (
        <ExcelImportExportDialog
          items={filtered}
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
          onClose={() => setNewDocOpen(false)}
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
          onDelete={() => handleDelete([openDocLive.id])}
          onToast={showToast}
        />
      )}

      {toast && (
        <div className="pointer-events-none fixed inset-x-0 top-20 z-[100] flex justify-center px-4">
          <div className="pointer-events-auto rounded-xl bg-[var(--color-fg)] px-5 py-3 text-[13px] font-medium text-white shadow-[0_12px_32px_rgba(15,17,21,0.18)]">
            {toast}
          </div>
        </div>
      )}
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
}) {
  // docNumber opens the drawer; createdAt is read-only; status uses its own
  // pill menu. Everything else is editable inline (except while bulk-selecting).
  const editable =
    !selectionMode &&
    colKey !== "docNumber" &&
    colKey !== "createdAt" &&
    colKey !== "status";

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
      return (
        <Td className="group font-mono font-medium text-[var(--color-fg)]">
          <span
            className={[
              "line-clamp-1",
              selectionMode ? "" : "group-hover:underline",
            ].join(" ")}
          >
            {doc.docNumber}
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
          {wrap(fmtDateWithTime(doc.expiresAt), "ltr")}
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
                      <span
                        dir="ltr"
                        className="block truncate text-right text-[11px] text-[var(--color-fg-muted)]"
                      >
                        {c.phone || c.email || (c.company ?? "")}
                      </span>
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


