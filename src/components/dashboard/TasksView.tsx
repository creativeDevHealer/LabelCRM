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
  CheckIcon,
  LayersIcon,
  MailIcon,
  SearchIcon,
} from "@/components/icons";
import { DatePicker } from "@/components/ui/DatePicker";
import { Dropdown } from "@/components/ui/Dropdown";
import type {
  Task,
  TaskStatus,
  TaskPriority,
  TaskInput,
  TaskActivity,
} from "@/lib/db/tasks";
import {
  createTaskAction,
  updateTaskAction,
  deleteTasksAction,
  setTasksStatusAction,
  getTaskActivitiesAction,
  createTaskActivityAction,
  deleteTaskActivityAction,
} from "@/app/dashboard/tasks/actions";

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
  גבוהה: { bg: "#FFE4EC", fg: "#C81E4E", dot: "#F0357E" },
  בינונית: { bg: "#FFEAD5", fg: "#B45309", dot: "#F59E0B" },
  נמוכה: { bg: "#EEF0FF", fg: "#475467", dot: "#8B9BFF" },
};
const PRIORITIES: TaskPriority[] = ["גבוהה", "בינונית", "נמוכה"];

const TABS = ["הכל", "היום", "מחר", "השבוע", "באיחור"] as const;
type Tab = (typeof TABS)[number];

type ColKey =
  | "title"
  | "description"
  | "dueDate"
  | "createdAt"
  | "status"
  | "assignee"
  | "linkedEntity";

const COLUMNS: { key: ColKey; label: string }[] = [
  { key: "title", label: "כותרת משימה" },
  { key: "description", label: "תיאור משימה" },
  { key: "dueDate", label: "תאריך יעד" },
  { key: "createdAt", label: "תאריך יצירה" },
  { key: "status", label: "סטטוס משימה" },
  { key: "assignee", label: "אחראי משימה" },
  { key: "linkedEntity", label: "יישות מקושרת" },
];

const COLUMN_LABEL = Object.fromEntries(
  COLUMNS.map((c) => [c.key, c.label]),
) as Record<ColKey, string>;

const DEFAULT_COLUMN_ORDER = COLUMNS.map((c) => c.key);

// Columns offered for grouping (subset that makes sense to group by).
const GROUPABLE: ColKey[] = ["status", "assignee", "linkedEntity"];

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("he-IL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}
function fmtDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${fmtDate(iso)}, ${d.toLocaleTimeString("he-IL", {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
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

const FILTER_OPERATORS = ["מכיל", "שווה ל", "מתחיל ב", "לא ריק"] as const;
type FilterOp = (typeof FILTER_OPERATORS)[number];

type FilterCondition = {
  id: string;
  column: ColKey;
  op: FilterOp;
  value: string;
};

type OpenTool = "filter" | "sort" | "group" | "columns" | null;

// Spreadsheet feel: start with enough empty rows to fill the viewport;
// more are appended as the user scrolls toward the bottom (≈ infinite).
const INITIAL_EMPTY_ROWS = 25;
const EMPTY_ROWS_STEP = 20;
// Distance (px) from the bottom at which we append the next batch.
const SCROLL_THRESHOLD = 280;

export function TasksView({
  initialTasks = [],
  currentUser = "אני",
}: {
  initialTasks?: Task[];
  currentUser?: string;
}) {
  // Local aliases let the rest of this file — copied verbatim from
  // ContactsView — keep using the original variable names.
  const initialContacts = initialTasks;
  const [activeTab, setActiveTab] = React.useState<Tab>("הכל");
  const [query, setQuery] = React.useState("");
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [selectionMode, setSelectionMode] = React.useState(false);
  const [contacts, setContacts] = React.useState<Contact[]>(initialContacts);
  const [emptyRows, setEmptyRows] = React.useState(INITIAL_EMPTY_ROWS);
  const scrollRef = React.useRef<HTMLDivElement>(null);

  // Toolbar state.
  const [openTool, setOpenTool] = React.useState<OpenTool>(null);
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
  const [filters, setFilters] = React.useState<FilterCondition[]>([]);
  const [columnOrder, setColumnOrder] =
    React.useState<string[]>(DEFAULT_COLUMN_ORDER);
  const labelOf = (key: string) => COLUMN_LABEL[key as ColKey] ?? key;

  const [newContactOpen, setNewContactOpen] = React.useState(false);
  const [openContact, setOpenContact] = React.useState<Contact | null>(null);

  const [excelOpen, setExcelOpen] = React.useState(false);
  const [bulkStatusOpen, setBulkStatusOpen] = React.useState(false);
  const [toast, setToast] = React.useState<string | null>(null);
  const [errorToast, setErrorToast] = React.useState<string | null>(null);
  const undoRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [toast]);

  React.useEffect(() => {
    if (!errorToast) return;
    const t = window.setTimeout(() => setErrorToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [errorToast]);

  // Optimistic create: show the row immediately with a temp id, then swap in
  // the persisted row (real id) — or roll it back if the server rejects.
  const addContact = (input: ContactInput) => {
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
      createdAt: new Date().toISOString(),
    };
    setContacts((prev) => [optimistic, ...prev]);
    void createTaskAction(input).then((res) => {
      if (res.error || !res.data) {
        setContacts((prev) => prev.filter((c) => c.id !== tempId));
        setErrorToast(res.error ?? "יצירת משימה נכשלה");
        return;
      }
      const saved = res.data;
      setContacts((prev) =>
        prev.map((c) => (c.id === tempId ? saved : c)),
      );
    });
  };

  // Persist an edit made from the contact drawer.
  const editContact = (id: string, patch: Partial<ContactInput>) => {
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
      setToast("הפעולה בוצעה בהצלחה");
    });
  };

  const clearSelection = () => setSelected(new Set());

  const deleteContactsById = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const removed = contacts.filter((c) => idSet.has(c.id));
    setContacts((prev) => prev.filter((c) => !idSet.has(c.id)));
    void deleteTasksAction(ids).then((res) => {
      if (res.error) {
        setContacts((prev) => {
          const have = new Set(prev.map((c) => c.id));
          return [...removed.filter((r) => !have.has(r.id)), ...prev];
        });
        setErrorToast(res.error);
      }
    });
  };

  const deleteSelected = () => {
    const ids = [...selected];
    const removed = contacts.filter((c) => selected.has(c.id));
    deleteContactsById(ids);
    setSelected(new Set());
    // Undo recreates the rows server-side (new ids) and restores them locally.
    undoRef.current = () => {
      removed.forEach((r) => {
        void createTaskAction({
          title: r.title,
          description: r.description,
          dueDate: r.dueDate,
          reminderAt: r.reminderAt,
          status: r.status,
          priority: r.priority,
          assignee: r.assignee,
          linkedEntity: r.linkedEntity,
        }).then((res) => {
          if (res.data) setContacts((prev) => [res.data!, ...prev]);
        });
      });
    };
    setToast("הפעולה בוצעה בהצלחה");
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
    setBulkStatusOpen(false);
    setToast("הפעולה בוצעה בהצלחה");
  };
  // Segmentation tabs.
  const [segments, setSegments] = React.useState<string[]>(["כל המשימות"]);
  const [activeSegment, setActiveSegment] = React.useState(0);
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
    if (name) {
      const idx = editingSegment;
      setSegments((prev) =>
        prev.map((s, i) => (i === idx ? name : s)),
      );
    }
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
  const [namePrompt, setNamePrompt] = React.useState<"tab" | null>(null);
  const [nameValue, setNameValue] = React.useState("");

  const addSegment = () => {
    setNameValue("");
    setNamePrompt("tab");
  };

  const confirmNamePrompt = () => {
    const name = nameValue.trim();
    if (!name) return;
    if (namePrompt === "tab") {
      setSegments((prev) => {
        const next = [...prev, name];
        setActiveSegment(next.length - 1);
        return next;
      });
    }
    setNamePrompt(null);
  };

  const deleteSegment = (index: number) => {
    setSegments((prev) => {
      if (prev.length <= 1) return prev; // keep at least one
      const next = prev.filter((_, i) => i !== index);
      setActiveSegment((a) => Math.min(a, next.length - 1));
      return next;
    });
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

  const handleColumnDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setColumnOrder((prev) => {
      const from = prev.indexOf(active.id as string);
      const to = prev.indexOf(over.id as string);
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

  const addFilter = () => {
    setFilters((prev) => [
      ...prev,
      {
        // Not crypto.randomUUID() — that throws in non-secure contexts
        // (HTTP over a LAN IP), which would silently abort this handler
        // and the filter would never get added.
        id: `f_${Date.now()}_${Math.random().toString(36).slice(2)}`,
        column: "title",
        op: "מכיל",
        value: "",
      },
    ]);
  };

  const updateFilter = (id: string, patch: Partial<FilterCondition>) => {
    setFilters((prev) =>
      prev.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    );
  };

  const removeFilter = (id: string) => {
    setFilters((prev) => prev.filter((f) => f.id !== id));
  };

  const handleScroll = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom =
      el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < SCROLL_THRESHOLD) {
      setEmptyRows((n) => n + EMPTY_ROWS_STEP);
    }
  }, []);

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

  const matchesFilter = (c: Contact, f: FilterCondition) => {
    const field = String(c[f.column] ?? "");
    const v = f.value.trim();
    switch (f.op) {
      case "לא ריק":
        return field.trim().length > 0;
      case "שווה ל":
        return field === v;
      case "מתחיל ב":
        return field.startsWith(v);
      case "מכיל":
      default:
        return v === "" ? true : field.includes(v);
    }
  };

  const filtered = contacts
    .filter((c) => {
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
      if (query) {
        const q = query.trim();
        if (
          !c.title.includes(q) &&
          !c.description.includes(q) &&
          !c.assignee.includes(q) &&
          !c.linkedEntity.includes(q)
        )
          return false;
      }
      // All active filter conditions must pass (AND).
      return filters.every((f) => matchesFilter(c, f));
    })
    .sort((a, b) => {
      // Custom columns have no contact data — field() returns "".
      const field = (c: Contact, key: string) =>
        String((c as Record<string, unknown>)[key] ?? "");
      if (groupKey) {
        const g = field(a, groupKey).localeCompare(field(b, groupKey), "he");
        if (g !== 0) return g;
      }
      if (sortKey) {
        const cmp = field(a, sortKey).localeCompare(field(b, sortKey), "he");
        return sortDir === "asc" ? cmp : -cmp;
      }
      return 0;
    });

  const allSelected =
    filtered.length > 0 && filtered.every((c) => selected.has(c.id));

  const toggleAll = () => {
    setSelected((prev) => {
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
      <div className="flex items-start justify-between gap-4 px-8 pb-6 pt-8">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-[var(--color-fg)]">
            ניהול משימות
          </h1>
          <p className="mt-1 text-[14px] text-[var(--color-fg-muted)]">
            מעקב שוטף וניהול כלל המשימות במערכת
          </p>
        </div>
        <button
          type="button"
          onClick={() => setNewContactOpen(true)}
          className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-medium text-white transition-opacity hover:opacity-90"
        >
          <span>משימה חדשה</span>
          <PlusGlyph />
        </button>
      </div>

      <div className="border-t border-[var(--color-border-soft)]" />

      {/* Tabs + search */}
      <div className="flex items-center justify-between gap-4 px-8 py-4">
        <div className="flex items-center gap-1 rounded-xl bg-[var(--color-bg-soft)] p-1">
          {TABS.map((tab) => {
            const active = tab === activeTab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={[
                  "h-9 rounded-lg px-4 text-[14px] font-medium transition-colors",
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

        <label className="flex h-10 w-[280px] items-center gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-3">
          <SearchIcon size={16} className="shrink-0 text-[var(--color-fg-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="חיפוש חופשי..."
            className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--color-fg-muted)]"
          />
        </label>
      </div>

      <div className="border-t border-[var(--color-border-soft)]" />

      {/* Toolbar — action group on the right (RTL start), Excel I/O on the
          left (RTL end). */}
      <div className="flex items-center justify-between gap-4 px-8 py-4">
        <div className="flex items-center gap-5">
          <button
            type="button"
            onClick={() => {
              setSelectionMode((m) => {
                // Leaving selection mode clears any current selection.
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
          {/* Filter */}
          <ToolbarPopover
            id="filter"
            openTool={openTool}
            setOpenTool={setOpenTool}
            icon={<FilterGlyph />}
            label="סינון נתונים"
            width={280}
          >
            <PanelHeader
              title="סינון נתונים"
              action="נקה הכל"
              onAction={() => setFilters([])}
            />
            <div className="flex flex-col gap-3 p-3">
              {filters.length === 0 && (
                <p className="px-1 py-2 text-center text-[13px] text-[var(--color-fg-muted)]">
                  אין תנאי סינון פעיל
                </p>
              )}
              {filters.map((f, idx) => (
                <div
                  key={f.id}
                  className="rounded-xl border border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/40 p-3"
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[12px] font-semibold text-[var(--color-fg-muted)]">
                      תנאי {idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeFilter(f.id)}
                      aria-label="הסר תנאי"
                      className="grid h-5 w-5 place-items-center rounded-full text-[#FF2056] transition-colors hover:bg-[#FF2056]/10"
                    >
                      <svg
                        width="11"
                        height="11"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <path d="M18 6 6 18M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                  <div className="flex flex-col gap-2">
                    <PanelSelect
                      value={f.column}
                      onChange={(v) =>
                        updateFilter(f.id, { column: v as ColKey })
                      }
                      options={COLUMNS.map((c) => ({
                        value: c.key,
                        label: c.label,
                      }))}
                    />
                    <PanelSelect
                      value={f.op}
                      onChange={(v) =>
                        updateFilter(f.id, { op: v as FilterOp })
                      }
                      options={FILTER_OPERATORS.map((o) => ({
                        value: o,
                        label: o,
                      }))}
                    />
                    <input
                      value={f.value}
                      onChange={(e) =>
                        updateFilter(f.id, { value: e.target.value })
                      }
                      placeholder="ערך לסינון..."
                      disabled={f.op === "לא ריק"}
                      className="h-9 rounded-lg border border-[var(--color-border-soft)] bg-white px-3 text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)] disabled:opacity-50"
                    />
                  </div>
                </div>
              ))}
              <button
                type="button"
                onClick={addFilter}
                className="h-10 rounded-xl border border-dashed border-[var(--color-border)] text-[13px] font-medium text-[var(--color-fg-muted)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary-strong)]"
              >
                + הוסף תנאי חדש
              </button>
            </div>
          </ToolbarPopover>

          {/* Sort */}
          <ToolbarPopover
            id="sort"
            openTool={openTool}
            setOpenTool={setOpenTool}
            icon={<SortGlyph />}
            label="מיון לפי"
            width={220}
          >
            <PanelHeader title="בחר עמודה למיון" />
            <div className="py-1.5">
              {orderedColumns.map((col) => (
                <PanelItem
                  key={col.key}
                  active={sortKey === col.key}
                  onClick={() => {
                    setSortKey((k) => (k === col.key ? null : col.key));
                    setOpenTool(null);
                  }}
                >
                  {col.label}
                </PanelItem>
              ))}
            </div>
          </ToolbarPopover>

          {/* Group */}
          <ToolbarPopover
            id="group"
            openTool={openTool}
            setOpenTool={setOpenTool}
            icon={<LayersIcon size={16} />}
            label="קיבוץ שורות"
            width={220}
          >
            <PanelHeader title="קבץ לפי" />
            <div className="py-1.5">
              {GROUPABLE.map((key) => {
                const col = COLUMNS.find((c) => c.key === key)!;
                return (
                  <PanelItem
                    key={key}
                    active={groupKey === key}
                    onClick={() => {
                      setGroupKey((g) => (g === key ? null : key));
                      setOpenTool(null);
                    }}
                  >
                    {col.label}
                  </PanelItem>
                );
              })}
            </div>
          </ToolbarPopover>

          {/* Hide columns */}
          <ToolbarPopover
            id="columns"
            openTool={openTool}
            setOpenTool={setOpenTool}
            icon={<HideColumnsGlyph />}
            label="הסתר עמודות"
            width={240}
          >
            <PanelHeader
              title="עמודות פעילות"
              action="הצג הכל"
              onAction={() => setHiddenCols(new Set())}
            />
            <div className="py-1.5">
              <DndContext
                collisionDetection={closestCenter}
                onDragEnd={handleColumnDragEnd}
              >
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
              </DndContext>
            </div>
          </ToolbarPopover>
        </div>
        <button
          type="button"
          onClick={() => setExcelOpen(true)}
          aria-label="ייבוא/ייצוא אקסל"
          title="ייבוא/ייצוא אקסל"
          className="grid h-9 w-9 place-items-center rounded-lg text-[var(--color-fg-subtle)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
        >
          <UploadGlyph />
        </button>
      </div>

      {/* Active filters bar — only when there are filter conditions. */}
      {filters.length > 0 && (
        <div className="flex items-center gap-3 border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/50 px-8 py-3">
          <span className="shrink-0 text-[13px] font-medium text-[var(--color-fg-muted)]">
            סינונים פעילים:
          </span>
          <div className="scrollbar-modern -my-1 flex min-w-0 items-center gap-2.5 overflow-x-auto py-2">
            {filters.map((f) => (
              <span
                key={f.id}
                className="flex shrink-0 items-stretch overflow-hidden rounded-[12px] bg-white text-[13px] shadow-[0px_1px_3px_rgba(0,0,0,0.1),0px_1px_2px_-1px_rgba(0,0,0,0.1)]"
              >
                {/* Column — gray segment, rightmost (RTL start). */}
                <span className="flex items-center bg-[#EBEEF3] px-4 py-2 font-bold text-[var(--color-fg-muted)]">
                  {COLUMN_LABEL[f.column]}
                </span>
                {/* Operator + value, on white. */}
                <span className="flex items-center gap-1 px-3">
                  <span className="font-bold text-[var(--color-fg)]">
                    {f.op}
                  </span>
                  {f.op !== "לא ריק" && (
                    <span className="font-bold text-[var(--color-primary-strong)]">
                      &quot;{f.value || "..."}&quot;
                    </span>
                  )}
                </span>
                {/* × close — leftmost (RTL end). */}
                <button
                  type="button"
                  onClick={() => removeFilter(f.id)}
                  aria-label="הסר סינון"
                  className="flex items-center pl-3 pr-1 text-[var(--color-fg-subtle)] transition-colors hover:text-[var(--color-fg)]"
                >
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </span>
            ))}
          </div>

          <button
            type="button"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-[12px] border border-dashed border-[var(--color-primary)] bg-white px-3.5 py-1.5 text-[13px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-primary-bg)]"
          >
            <span>שמור כסגמנט</span>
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
              <path d="M12 17v5" />
              <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => setFilters([])}
            className="shrink-0 text-[13px] font-medium text-[var(--color-primary-strong)] hover:underline"
          >
            נקה הכל
          </button>
        </div>
      )}

      {/* Table */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="scrollbar-modern flex-1 overflow-auto border-t border-[var(--color-border-soft)]"
      >
        <table className="w-full border-collapse text-right">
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
                  <Th key={col.key}>
                    <button
                      type="button"
                      onClick={() => cycleSort(col.key)}
                      className="group/th flex w-full items-center justify-between gap-2"
                    >
                      <span>{col.label}</span>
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
                  </Th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {filtered.map((c, idx) => {
              const isSelected = selected.has(c.id);
              return (
                <tr
                  key={c.id}
                  onClick={(e) => {
                    // Don't open the drawer when clicking an interactive
                    // control inside the row (status dropdown, action
                    // buttons, checkbox, etc.).
                    if (
                      (e.target as HTMLElement).closest(
                        "button, a, input, select, [role='menu']",
                      )
                    ) {
                      return;
                    }
                    setOpenContact(c);
                  }}
                  className={[
                    "cursor-pointer text-[14px] transition-colors hover:bg-[var(--color-bg-soft)]/60",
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
                      onStatusChange={(s) => setContactStatus(c.id, s)}
                    />
                  ))}
                </tr>
              );
            })}

            {/* "Add new contact" prompt row — opens the new-contact dialog. */}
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

            {/* Empty spreadsheet rows */}
            {Array.from({ length: emptyRowCount }).map((_, i) => (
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

      {/* Bottom segmentation tab strip */}
      <div className="flex items-stretch border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]">
        {segments.map((seg, i) => {
          const active = i === activeSegment;
          const editing = editingSegment === i;
          return (
            <div
              key={i}
              onClick={() => !editing && setActiveSegment(i)}
              onDoubleClick={() => startRenameSegment(i)}
              onContextMenu={(e) => {
                e.preventDefault();
                setSegMenu({ x: e.clientX, y: e.clientY, index: i });
              }}
              className={[
                "flex cursor-pointer items-center border-b-[3px] px-10 py-3.5 text-[14px] transition-colors",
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
                seg
              )}
            </div>
          );
        })}
        {/* Add-segment button. */}
        <button
          type="button"
          onClick={addSegment}
          aria-label="הוסף פילוח"
          className="grid w-14 place-items-center border-b-[3px] border-transparent text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
        >
          <PlusGlyph />
        </button>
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
        <ExcelDialog
          contacts={contacts}
          columns={orderedColumns}
          onClose={() => setExcelOpen(false)}
        />
      )}

      {newContactOpen && (
        <NewContactDialog
          onClose={() => setNewContactOpen(false)}
          onSave={(c) => {
            addContact(c);
            setNewContactOpen(false);
          }}
        />
      )}

      {openContact && (
        <ContactDrawer
          contact={openContact}
          onClose={() => setOpenContact(null)}
          onDelete={() => {
            deleteContactsById([openContact.id]);
            setOpenContact(null);
            setToast("הפעולה בוצעה בהצלחה");
          }}
          onSave={(patch) => editContact(openContact.id, patch)}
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
      {selected.size > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
          <div
            dir="rtl"
            className="pointer-events-auto flex items-center gap-5 rounded-[8px] bg-white px-6 py-3 shadow-[0_12px_32px_rgba(15,17,21,0.18)] ring-1 ring-[var(--color-border-soft)]"
          >
            <div className="flex items-center gap-3 pl-10">
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-lg bg-white text-[var(--color-primary-strong)] ring-1 ring-[var(--color-primary-soft)]">
                <CheckIcon size={13} strokeWidth={2.5} />
              </span>
              <div className="flex flex-col text-right leading-tight">
                <span className="text-[13px]">
                  <span className="font-bold text-[var(--color-fg)]">
                    {selected.size}
                  </span>{" "}
                  <span className="font-semibold text-[var(--color-primary-strong)]">
                    פריטים
                  </span>
                </span>
                <span className="text-[12px] text-[var(--color-fg-muted)]">
                  נבחרו לביצוע פעולה
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={clearSelection}
              className="h-9 rounded-[8px] border border-[var(--color-border)] bg-white px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              בטל בחירה
            </button>

            {/* Divider between "cancel" and "change status". */}
            <span
              aria-hidden="true"
              className="h-9 w-px shrink-0 bg-[var(--color-border)]"
            />

            <div className="relative">
              <button
                type="button"
                onClick={() => setBulkStatusOpen((o) => !o)}
                aria-expanded={bulkStatusOpen}
                className="inline-flex h-9 items-center gap-2 rounded-[8px] border border-[var(--color-border)] bg-white px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span>שינוי סטטוס</span>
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
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
              {bulkStatusOpen && (
                <div
                  role="menu"
                  className="absolute bottom-full right-0 mb-2 w-[180px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
                >
                  {STATUS_MENU.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setStatusForSelected(opt.value)}
                      className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-right text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
                    >
                      <span>{opt.label}</span>
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{
                          backgroundColor: STATUS_CONFIG[opt.value].dot,
                        }}
                      />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Divider between the status/cancel actions and delete. */}
            <span
              aria-hidden="true"
              className="h-9 w-px shrink-0 bg-[var(--color-border)]"
            />

            <button
              type="button"
              onClick={deleteSelected}
              className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[#FF2056] px-4 text-[13px] font-semibold text-white transition-opacity hover:opacity-90"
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
                aria-hidden="true"
              >
                <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
              </svg>
              <span>מחיקה</span>
            </button>
          </div>
        </div>
      )}

      {/* Success toast with undo — top center. */}
      {toast && (
        <div className="pointer-events-none fixed inset-x-0 top-6 z-[80] flex justify-center px-4">
          <div
            dir="rtl"
            className="dialog-anim-card pointer-events-auto flex min-w-[380px] items-center gap-3 rounded-[10px] bg-[#B8FFD9] px-4 py-2 shadow-[0_8px_24px_rgba(15,17,21,0.16)]"
          >
            {/* Check — green ring circle, rightmost (RTL start). */}
            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border-[1.5px] border-[#1FC77A] bg-white text-[#1FC77A]">
              <CheckIcon size={11} strokeWidth={3} />
            </span>
            <span className="text-[13px] font-bold text-[var(--color-fg)]">
              {toast}
            </span>

            {/* Push the undo + close to the left edge. */}
            <div className="flex-1" />

            <button
              type="button"
              onClick={() => {
                undoRef.current?.();
                undoRef.current = null;
                setToast(null);
              }}
              className="rounded-[8px] border border-[#3F8F63]/40 bg-transparent px-3 py-1 text-[12px] font-medium text-[var(--color-fg)] transition-colors hover:bg-white/40"
            >
              ביטל הפעולה
            </button>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="סגור"
              className="grid h-5 w-5 shrink-0 place-items-center text-[var(--color-fg)] transition-opacity hover:opacity-60"
            >
              <svg
                width="12"
                height="12"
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
      )}

      {errorToast && (
        <div className="pointer-events-none fixed inset-x-0 top-6 z-[90] flex justify-center px-4">
          <div
            dir="rtl"
            className="dialog-anim-card pointer-events-auto flex min-w-[380px] items-center gap-3 rounded-[10px] bg-[#FFE0E2] px-4 py-2 shadow-[0_8px_24px_rgba(15,17,21,0.16)]"
          >
            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border-[1.5px] border-[#FF2056] bg-white text-[#FF2056]">
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </span>
            <span className="text-[13px] font-bold text-[var(--color-fg)]">
              {errorToast}
            </span>
            <div className="flex-1" />
            <button
              type="button"
              onClick={() => setErrorToast(null)}
              aria-label="סגור"
              className="grid h-5 w-5 shrink-0 place-items-center text-[var(--color-fg)] transition-opacity hover:opacity-60"
            >
              <svg
                width="12"
                height="12"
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
      )}
    </div>
  );
}

function ExcelDialog({
  contacts,
  columns,
  onClose,
}: {
  contacts: Contact[];
  columns: { key: string; label: string }[];
  onClose: () => void;
}) {
  const [tab, setTab] = React.useState<"import" | "export">("export");
  const [fileName, setFileName] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const exportCsv = () => {
    const esc = (v: string) =>
      /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    const header = columns.map((c) => esc(c.label)).join(",");
    const rows = contacts.map((c) =>
      columns
        .map((col) =>
          esc(String((c as Record<string, unknown>)[col.key] ?? "")),
        )
        .join(","),
    );
    // BOM so Excel reads Hebrew/UTF-8 correctly.
    const csv = "﻿" + [header, ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "contacts.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabClass = (active: boolean) =>
    [
      "flex-1 rounded-xl py-2.5 text-[14px] font-semibold transition-colors",
      active
        ? "bg-white text-[var(--color-primary-strong)] shadow-[0_1px_3px_rgba(15,17,21,0.08)]"
        : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
    ].join(" ");

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ניהול נתוני אקסל"
      onClick={onClose}
      className="dialog-anim-backdrop fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 p-6">
          <div>
            <h2 className="text-[20px] font-bold text-[var(--color-fg)]">
              ניהול נתוני אקסל
            </h2>
            <p className="mt-1 text-[14px] text-[var(--color-fg-muted)]">
              ייבוא או ייצוא של רשימת אנשי הקשר
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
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

        <div className="h-px bg-[var(--color-border-soft)]" />

        <div className="p-6">
          {/* Tabs — import on the right (RTL start), export on the left. */}
          <div className="flex gap-1 rounded-2xl bg-[var(--color-bg-soft)] p-1">
            <button
              type="button"
              onClick={() => setTab("import")}
              className={tabClass(tab === "import")}
            >
              העלאת קובץ
            </button>
            <button
              type="button"
              onClick={() => setTab("export")}
              className={tabClass(tab === "export")}
            >
              ייצוא נתונים
            </button>
          </div>

          {/* Content */}
          <div className="mt-5 flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-[var(--color-border)] px-6 py-10 text-center">
            <img
              src={
                tab === "export"
                  ? "/assets/export.svg"
                  : "/assets/import.svg"
              }
              alt=""
              width={120}
              height={98}
              className="select-none"
              draggable={false}
            />
            {tab === "export" ? (
              <>
                <p className="text-[18px] font-bold text-[var(--color-fg)]">
                  ייצוא [נתוני הטבלה של העמוד] לקובץ Excel / CSV
                </p>
                <p className="text-[14px] text-[var(--color-fg-muted)]">
                  ייצוא של כל הנתונים הקיימים במערכת לקובץ אקסל מסודר.
                </p>
                <button
                  type="button"
                  onClick={exportCsv}
                  className="mt-2 inline-flex h-12 items-center gap-2 rounded-full bg-[var(--color-fg)] px-6 text-[14px] font-medium text-white transition-opacity hover:opacity-90"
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
                    <path d="M7 10l5 5 5-5" />
                    <path d="M12 15V3" />
                  </svg>
                  <span>הורדת הנתונים לאקסל</span>
                </button>
              </>
            ) : (
              <>
                <p className="text-[18px] font-bold text-[var(--color-fg)]">
                  לחץ להעלאת קובץ Excel / CSV
                </p>
                <p className="text-[14px] text-[var(--color-fg-muted)]">
                  גרור את הקובץ לכאן כדי לייבא את כל הלקוחות והלידים
                </p>
                <input
                  ref={inputRef}
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  className="hidden"
                  onChange={(e) =>
                    setFileName(e.target.files?.[0]?.name ?? null)
                  }
                />
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="mt-2 h-11 rounded-full border border-[var(--color-border)] bg-white px-6 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
                >
                  עיון במחשב
                </button>
                {fileName && (
                  <p className="text-[12px] text-[var(--color-fg-muted)]">
                    נבחר: {fileName}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// Hoisted to module scope: defining these inside NewContactDialog made them
// fresh component identities on every keystroke, so React remounted each
// <input> and focus was lost after one character.
const NC_INPUT_CLS =
  "h-11 w-full rounded-xl bg-[var(--color-bg-soft)] px-4 text-[14px] text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)] focus:ring-1 focus:ring-[var(--color-primary)]";

function Field({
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

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="mb-4 text-[16px] font-bold text-[var(--color-fg)]">
      {children}
    </h3>
  );
}


function NewContactDialog({
  onClose,
  onSave,
  initial,
}: {
  onClose: () => void;
  onSave: (c: ContactInput) => void;
  initial?: Contact;
}) {
  const isEdit = !!initial;
  const [title, setTitle] = React.useState(initial?.title ?? "");
  const [description, setDescription] = React.useState(
    initial?.description ?? "",
  );
  const [dueDate, setDueDate] = React.useState(initial?.dueDate ?? "");
  const [assignee, setAssignee] = React.useState(initial?.assignee ?? "");
  const [linkedEntity, setLinkedEntity] = React.useState(
    initial?.linkedEntity ?? "",
  );
  const [priority, setPriority] = React.useState<TaskPriority>(
    initial?.priority ?? "גבוהה",
  );
  const [status] = React.useState<ContactStatus>(initial?.status ?? "פתוח");
  const [reminderTime, setReminderTime] = React.useState("09:00");
  const dateTriggerRef = React.useRef<HTMLButtonElement>(null);
  const [datePickerOpen, setDatePickerOpen] = React.useState(false);
  const [dateAnchor, setDateAnchor] = React.useState<DOMRect | null>(null);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const valid = title.trim().length > 0;
  const submit = () => {
    if (!valid) return;
    onSave({
      title: title.trim(),
      description: description.trim(),
      dueDate: dueDate || null,
      reminderAt: initial?.reminderAt ?? null,
      priority,
      status,
      assignee: assignee.trim(),
      linkedEntity: linkedEntity.trim(),
    });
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
        className="dialog-anim-card flex max-h-[92vh] w-full max-w-[640px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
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
              <Dropdown
                value={assignee}
                onChange={setAssignee}
                placeholder="בחר אחראי"
                options={[
                  { value: "עומר אדם", label: "עומר אדם" },
                  { value: "דנה לוי", label: "דנה לוי" },
                  { value: "שירה גבאי", label: "שירה גבאי" },
                  { value: "אדיר כהן", label: "אדיר כהן" },
                ]}
              />
            </NTField>

            <NTField label="תאריך יעד">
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
                  {dueDate ? fmtDate(dueDate) : "שנה / חודש / יום"}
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
                  value={dueDate || null}
                  time={reminderTime}
                  anchorRect={dateAnchor}
                  onChange={(d, t) => {
                    if (d !== null) setDueDate(d);
                    if (t) setReminderTime(t);
                  }}
                  onClose={() => setDatePickerOpen(false)}
                />
              )}
            </NTField>

            <NTField label="רמת דחיפות">
              <div className="flex h-11 items-center gap-2">
                {(["נמוכה", "בינונית", "גבוהה"] as TaskPriority[]).map((p) => {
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

            <NTField label="קישור ללקוח / ישות">
              <div className="relative">
                <span className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-[var(--color-fg-muted)]">
                  <SearchIcon size={15} />
                </span>
                <input
                  className={`${fieldCls} pr-9`}
                  value={linkedEntity}
                  onChange={(e) => setLinkedEntity(e.target.value)}
                  placeholder="חפש לקוח או משימה..."
                />
              </div>
            </NTField>
          </div>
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
            disabled={!valid}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#5C4DFF] px-6 text-[14px] font-semibold text-white shadow-[0_8px_20px_rgba(92,77,255,0.35)] transition-opacity hover:opacity-95 disabled:cursor-not-allowed"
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


function DrawerSection({
  title,
  count,
  icon,
  iconBg,
  defaultOpen = true,
  children,
}: {
  title: string;
  count?: number;
  icon: React.ReactNode;
  iconBg: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--color-border-soft)] bg-white">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3.5"
      >
        <span className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="grid h-8 w-8 place-items-center rounded-xl"
            style={{ backgroundColor: iconBg }}
          >
            {icon}
          </span>
          <span className="text-[15px] font-bold text-[var(--color-fg)]">
            {title}
            {count !== undefined && ` (${count})`}
          </span>
        </span>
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
      {open && (
        <div className="border-t border-[var(--color-border-soft)] p-4">
          {children}
        </div>
      )}
    </div>
  );
}

function DrawerItemCard({
  title,
  subtitle,
  action = "expand",
}: {
  title: string;
  subtitle: string;
  action?: "expand" | "edit";
}) {
  const boxCls =
    "grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-[var(--color-border-soft)] text-[var(--color-fg-subtle)] transition-colors hover:bg-[var(--color-bg-soft)]";
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--color-border-soft)] px-4 py-3">
      <div className="min-w-0 flex-1 text-right">
        <p className="truncate text-[14px] font-bold text-[var(--color-primary-strong)]">
          {title}
        </p>
        <p className="mt-0.5 truncate text-[13px] text-[var(--color-fg-muted)]">
          {subtitle}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <span className={boxCls} aria-hidden="true">
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M21 12a9 9 0 1 1-6.2-8.5" />
            <path d="M21 3v6h-6" />
          </svg>
        </span>
        <span className={boxCls} aria-hidden="true">
          {action === "edit" ? (
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" />
            </svg>
          ) : (
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          )}
        </span>
      </div>
    </div>
  );
}


function ContactDrawer({
  contact: task,
  onClose,
  onDelete,
  onSave,
}: {
  contact: Contact;
  onClose: () => void;
  onDelete: () => void;
  onSave: (patch: ContactInput) => void;
}) {
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [acts, setActs] = React.useState<TaskActivity[] | null>(null);
  const [draft, setDraft] = React.useState("");
  const [actErr, setActErr] = React.useState<string | null>(null);
  const composerRef = React.useRef<HTMLTextAreaElement>(null);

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
    setDraft("");
    void createTaskActivityAction(task.id, body, "אני", "צוות").then((r) => {
      if (r.error || !r.data) {
        setActErr(r.error ?? "הוספה נכשלה");
        return;
      }
      setActs((p) => [r.data!, ...(p ?? [])]);
    });
  };
  const removeActivity = (id: string) =>
    deleteTaskActivityAction(id).then((r) => {
      if (r.error) setActErr(r.error);
      else setActs((p) => (p ? p.filter((a) => a.id !== id) : p));
    });

  const sc = STATUS_CONFIG[task.status];
  const pc = PRIORITY_CONFIG[task.priority];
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
          className="drawer-anim-left absolute left-0 top-0 flex h-full w-full max-w-[640px] flex-col overflow-hidden bg-[var(--color-bg-soft)] shadow-[8px_0_40px_rgba(15,17,21,0.25)]"
        >
          {/* Header */}
          <div className="shrink-0 bg-white px-5 pb-4 pt-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[var(--color-primary)] text-white">
                  <BriefcaseGlyph />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-[19px] font-bold text-[var(--color-fg)]">
                    {task.title}
                  </h2>
                  <div className="mt-1 flex items-center gap-2 text-[12px] text-[var(--color-fg-muted)]">
                    <span
                      className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                      style={{ backgroundColor: sc.bg, color: sc.fg }}
                    >
                      {task.status}
                    </span>
                    <span className="rounded-md bg-[var(--color-bg-soft)] px-2 py-0.5 text-[11px]">
                      #ID-{shortId}
                    </span>
                    <span dir="ltr">נוצרה {fmtDate(task.createdAt)}</span>
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {confirmDelete && (
                  <div className="inline-flex h-9 items-center overflow-hidden whitespace-nowrap rounded-full border border-[var(--color-border)]">
                    <button
                      type="button"
                      onClick={onDelete}
                      className="inline-flex h-full items-center gap-1.5 bg-[#FF2056] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#e01b4c]"
                    >
                      <TrashGlyphSmall />
                      אישור מחיקה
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
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  aria-label="מחק משימה"
                  className="grid h-9 w-9 place-items-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] transition-colors hover:text-[#FF2056]"
                >
                  <TrashGlyphSmall />
                </button>
                <span className="h-6 w-px bg-[var(--color-border)]" />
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

            {/* Quick actions — RTL order: סמן כבוצע (right) → תאום (mid) → דחה (left) */}
            <div className="mt-4 grid grid-cols-3 gap-3">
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
              <button
                type="button"
                onClick={() => composerRef.current?.focus()}
                className="flex flex-col items-center gap-2 rounded-2xl border border-[var(--color-border-soft)] bg-white py-4 transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span className="grid h-9 w-9 place-items-center rounded-full bg-[var(--color-primary-bg)] text-[var(--color-primary)]">
                  <PlusBigGlyph />
                </span>
                <span className="text-[12px] font-medium text-[var(--color-fg)]">
                  תאום פגישה/פולואו-אפ
                </span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onSave({ ...patchOf(task), dueDate: tomorrowISO() })
                }
                className="flex flex-col items-center gap-2 rounded-2xl border border-[var(--color-border-soft)] bg-white py-4 transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span className="grid h-9 w-9 place-items-center text-[var(--color-fg-muted)]">
                  <CalGlyph />
                </span>
                <span className="text-[12px] font-medium text-[var(--color-fg)]">
                  דחה למחר
                </span>
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="scrollbar-modern flex-1 space-y-4 overflow-y-auto p-4">
            <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white p-4">
              <h3 className="flex items-center gap-2 text-[15px] font-bold text-[var(--color-fg)]">
                <TagGlyph />
                תיאור
              </h3>
              <p className="mt-3 text-right text-[14px] leading-relaxed text-[var(--color-fg)]">
                {task.description || "—"}
              </p>

              <div className="mt-4 grid grid-cols-2 gap-y-4 border-t border-[var(--color-border-soft)] pt-4 text-[13px]">
                <Meta
                  icon={<ClockGlyph />}
                  label="דדליין"
                  value={fmtDate(task.dueDate)}
                />
                <Meta
                  icon={<PersonGlyph />}
                  label="מוקצה ל"
                  value={
                    task.assignee ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="grid h-5 w-5 place-items-center rounded-full bg-[var(--color-primary-bg)] text-[10px] font-bold text-[var(--color-primary-strong)]">
                          {task.assignee.trim().charAt(0)}
                        </span>
                        <span className="font-bold">{task.assignee}</span>
                      </span>
                    ) : (
                      "—"
                    )
                  }
                />
                <Meta
                  icon={<BellGlyph />}
                  label="תזכורת"
                  value={fmtDateTime(task.reminderAt)}
                />
                <Meta
                  icon={<InfoGlyph />}
                  label="דחיפות"
                  value={
                    <span
                      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold"
                      style={{ backgroundColor: pc.bg, color: pc.fg }}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: pc.dot }}
                      />
                      {task.priority}
                    </span>
                  }
                />
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-[var(--color-border-soft)] pt-4">
                <span className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--color-fg-muted)]">
                  <LinkGlyph />
                  קשור ל
                </span>
                {task.linkedEntity ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border-soft)] bg-white px-3 py-1 text-[13px] font-bold text-[var(--color-fg)]">
                    <LinkGlyph />
                    {task.linkedEntity}
                    <button
                      type="button"
                      onClick={() =>
                        onSave({ ...patchOf(task), linkedEntity: "" })
                      }
                      aria-label="הסר קישור"
                      className="grid h-5 w-5 place-items-center rounded text-[var(--color-fg-subtle)] hover:text-[#FF2056]"
                    >
                      <TrashGlyphSmall />
                    </button>
                  </span>
                ) : (
                  <span className="text-[13px] text-[var(--color-fg-subtle)]">
                    —
                  </span>
                )}
              </div>

              {/* Contact action chips — whatsapp / mail / phone */}
              <div className="mt-4 flex items-center justify-start gap-2">
                <button
                  type="button"
                  aria-label="WhatsApp"
                  className="grid h-9 w-9 place-items-center rounded-full bg-[#25D366] text-white transition-opacity hover:opacity-90"
                >
                  <WhatsappGlyph />
                </button>
                <button
                  type="button"
                  aria-label="מייל"
                  className="grid h-9 w-9 place-items-center rounded-full border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
                >
                  <MailGlyph />
                </button>
                <button
                  type="button"
                  aria-label="טלפון"
                  className="grid h-9 w-9 place-items-center rounded-full border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
                >
                  <PhoneGlyph />
                </button>
              </div>
            </div>

            {/* Activity log */}
            <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white p-4">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-[15px] font-bold text-[var(--color-fg)]">
                  <HistoryGlyph />
                  תיעוד ופעילות
                </h3>
                <span className="grid h-6 min-w-6 place-items-center rounded-full bg-[var(--color-bg-soft)] px-1.5 text-[12px] font-bold text-[var(--color-fg-muted)]">
                  {acts?.length ?? 0}
                </span>
              </div>

              {actErr && (
                <p className="mt-3 rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px] font-medium text-[var(--color-fg)]">
                  {actErr}
                </p>
              )}

              <div className="mt-4 space-y-3">
                {acts === null && (
                  <p className="py-4 text-center text-[13px] text-[var(--color-fg-subtle)]">
                    טוען…
                  </p>
                )}
                {acts?.length === 0 && (
                  <p className="py-4 text-center text-[13px] text-[var(--color-fg-subtle)]">
                    אין תיעוד עדיין
                  </p>
                )}
                {acts?.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-xl border border-[var(--color-border-soft)] p-3"
                  >
                    <div className="flex items-center justify-between">
                      <span
                        dir="ltr"
                        className="text-[12px] text-[var(--color-fg-subtle)]"
                      >
                        {fmtDateTime(a.occurredAt)}
                      </span>
                      <span className="flex items-center gap-2">
                        {a.role && (
                          <span className="rounded-md bg-[var(--color-bg-soft)] px-2 py-0.5 text-[11px] text-[var(--color-fg-muted)]">
                            {a.role}
                          </span>
                        )}
                        <span className="text-[13px] font-bold text-[var(--color-fg)]">
                          {a.author || "—"}
                        </span>
                      </span>
                    </div>
                    <p className="mt-2 text-right text-[13px] text-[var(--color-fg)]">
                      {a.body}
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="מחיקה"
                        onClick={() => removeActivity(a.id)}
                        className="grid h-6 w-6 place-items-center rounded-md text-[var(--color-fg-subtle)] transition-colors hover:bg-[#FF2056]/10 hover:text-[#FF2056]"
                      >
                        <TrashGlyphSmall />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-4 rounded-2xl border border-[var(--color-border-soft)] bg-white p-3">
                <textarea
                  ref={composerRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="הקלד עדכון חדש..."
                  className="h-16 w-full resize-none bg-transparent text-right text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)]"
                />
                <div className="mt-2 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={addActivity}
                    disabled={!draft.trim()}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--color-fg)] px-4 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <PaperPlaneGlyph />
                    <span>הוספת תיעוד</span>
                  </button>
                  <div className="flex items-center gap-3 text-[var(--color-fg-subtle)]">
                    <button
                      type="button"
                      aria-label="הקלטה"
                      className="grid place-items-center hover:text-[var(--color-fg)]"
                    >
                      <MicGlyph />
                    </button>
                    <span
                      dir="ltr"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--color-bg-soft)] px-2 py-1 text-[11px]"
                    >
                      <CalGlyph />
                      {fmtDateTime(new Date().toISOString())}
                    </span>
                    <button
                      type="button"
                      aria-label="אימוג'י"
                      className="grid place-items-center hover:text-[var(--color-fg)]"
                    >
                      <SmileGlyph />
                    </button>
                    <button
                      type="button"
                      aria-label="אזכור"
                      className="grid place-items-center hover:text-[var(--color-fg)]"
                    >
                      <AtGlyph />
                    </button>
                    <button
                      type="button"
                      aria-label="צירוף קובץ"
                      className="grid place-items-center hover:text-[var(--color-fg)]"
                    >
                      <PaperclipGlyph />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {editing && (
        <NewContactDialog
          initial={task}
          onClose={() => setEditing(false)}
          onSave={(patch) => {
            onSave(patch);
            setEditing(false);
          }}
        />
      )}
    </>
  );
}

function Meta({
  icon,
  label,
  value,
}: {
  icon?: React.ReactNode;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2 pe-3">
      <span className="flex items-center gap-1.5 text-[var(--color-fg-muted)]">
        {icon}
        {label}
      </span>
      <span className="font-bold text-[var(--color-fg)]">{value}</span>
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
function PencilGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" />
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
function LinkGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" />
      <path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />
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
function HistoryGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="text-[var(--color-primary)]" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5M12 7v5l3 2" />
    </svg>
  );
}
function PaperPlaneGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" />
    </svg>
  );
}
function MicGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="12" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}
function SmileGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01" />
    </svg>
  );
}
function AtGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" />
    </svg>
  );
}


function FileTextGlyph() {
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
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M9 13h6M9 17h6" />
    </svg>
  );
}


function PaperclipGlyph() {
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
      <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </svg>
  );
}

function ChatGlyph() {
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
      <path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.7a8.5 8.5 0 0 1-.9-3.8 8.38 8.38 0 0 1 8.5-8.5 8.5 8.5 0 0 1 8.5 8.5z" />
    </svg>
  );
}

function BodyCell({
  colKey,
  contact: c,
  onStatusChange,
}: {
  colKey: string;
  contact: Contact;
  onStatusChange: (status: ContactStatus) => void;
}) {
  switch (colKey) {
    case "title":
      return (
        <Td className="font-bold text-[var(--color-fg)]">
          <span className="line-clamp-1">{c.title}</span>
        </Td>
      );
    case "description":
      return (
        <Td className="text-[var(--color-fg-muted)]">
          <span className="line-clamp-1">{c.description || "—"}</span>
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
          {fmtDate(c.dueDate)}
        </Td>
      );
    case "createdAt":
      return (
        <Td className="text-center text-[var(--color-fg-muted)]" dir="ltr">
          {fmtDate(c.createdAt)}
        </Td>
      );
    case "status":
      return (
        <Td className="text-center">
          <StatusCell status={c.status} onChange={onStatusChange} />
        </Td>
      );
    case "assignee":
      return (
        <Td className="text-[var(--color-fg)]">
          {c.assignee ? (
            <span className="inline-flex items-center gap-2">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--color-fg)] text-[11px] font-bold text-white">
                {c.assignee.trim().charAt(0)}
              </span>
              <span className="line-clamp-1">{c.assignee}</span>
            </span>
          ) : (
            <span className="text-[var(--color-fg-subtle)]">—</span>
          )}
        </Td>
      );
    case "linkedEntity":
      return (
        <Td className="text-[var(--color-fg-muted)]">
          {c.linkedEntity ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border-soft)] bg-white px-2.5 py-1 text-[12px]">
              <LayersIcon size={13} className="shrink-0 text-[#8B9BFF]" />
              {c.linkedEntity}
            </span>
          ) : (
            <span className="text-[var(--color-fg-subtle)]">—</span>
          )}
        </Td>
      );
    default:
      return <Td />;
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

function ToolbarPopover({
  id,
  openTool,
  setOpenTool,
  icon,
  label,
  width,
  children,
}: {
  id: OpenTool;
  openTool: OpenTool;
  setOpenTool: (t: OpenTool) => void;
  icon: React.ReactNode;
  label: string;
  width: number;
  children: React.ReactNode;
}) {
  const open = openTool === id;
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpenTool(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenTool(null);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, setOpenTool]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpenTool(open ? null : id)}
        aria-expanded={open}
        className={[
          "inline-flex items-center gap-2 text-[13px] font-medium transition-colors",
          open
            ? "text-[var(--color-primary-strong)]"
            : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
        ].join(" ")}
      >
        <span
          className={
            open
              ? "text-[var(--color-primary-strong)]"
              : "text-[var(--color-fg-subtle)]"
          }
        >
          {icon}
        </span>
        <span>{label}</span>
      </button>

      {open && (
        <div
          role="dialog"
          style={{ width }}
          className="absolute right-0 top-full z-50 mt-2 overflow-hidden rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
        >
          {children}
        </div>
      )}
    </div>
  );
}

function PanelHeader({
  title,
  action,
  onAction,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-4 py-3">
      <h4 className="text-[14px] font-bold text-[var(--color-fg)]">{title}</h4>
      {action && (
        <button
          type="button"
          onClick={onAction}
          className="text-[12px] font-medium text-[var(--color-primary-strong)] hover:underline"
        >
          {action}
        </button>
      )}
    </div>
  );
}

function PanelItem({
  active = false,
  onClick,
  children,
}: {
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "flex w-full items-center justify-between px-4 py-2.5 text-right text-[14px] transition-colors hover:bg-[var(--color-bg-soft)]",
        active
          ? "font-semibold text-[var(--color-primary-strong)]"
          : "text-[var(--color-fg)]",
      ].join(" ")}
    >
      <span>{children}</span>
      {active && <CheckIcon size={15} />}
    </button>
  );
}

function PanelSelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <Dropdown
      value={value}
      onChange={onChange}
      options={options}
      size="sm"
      className="border border-[var(--color-border-soft)] !bg-white"
    />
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

function Th({
  children,
  className = "",
}: {
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <th
      className={[
        // Spreadsheet header cell: full grid border, gray fill, bold.
        "select-none border border-[var(--color-border)] bg-[var(--color-bg-soft)] px-4 py-2.5 font-semibold",
        className,
      ].join(" ")}
    >
      {children}
    </th>
  );
}

function Td({
  children,
  className = "",
  dir,
}: {
  children?: React.ReactNode;
  className?: string;
  dir?: "ltr" | "rtl";
}) {
  return (
    <td
      dir={dir}
      className={[
        // Spreadsheet grid border on every side. No per-cell selection —
        // row selection is handled at the <tr> level.
        "relative h-[44px] border border-[var(--color-border)] px-4 transition-colors",
        className,
      ].join(" ")}
    >
      {children}
    </td>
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
            className="fixed z-[70] w-[200px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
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

/* ---------- Inline glyphs ---------- */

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

function UploadGlyph() {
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
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="M7 9l5-5 5 5" />
      <path d="M12 4v12" />
    </svg>
  );
}

function FilterGlyph() {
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
      <path d="M22 3H2l8 9.5V19l4 2v-8.5L22 3z" />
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

function SortGlyph() {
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
      <path d="M7 4v16M3 8l4-4 4 4M17 20V4M21 16l-4 4-4-4" />
    </svg>
  );
}

function HideColumnsGlyph() {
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
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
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
