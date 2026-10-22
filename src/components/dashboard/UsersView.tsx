"use client";

import * as React from "react";
import { LayersIcon } from "@/components/icons";
import { BulkActionBar } from "@/components/ui/BulkActionBar";
import {
  ToolbarPopover,
  PanelHeader,
  SortGlyph,
  HideColumnsGlyph,
  AdvancedFiltersButton,
  ToolbarCollapseButton,
  useToolbarCollapsed,
  useAdvancedFilters,
  type OpenTool as SharedOpenTool,
} from "@/components/dashboard/Toolbar";
import { FilterChainPanel } from "@/components/dashboard/FilterChainPanel";
import { SortPanel, GroupPanel } from "@/components/dashboard/SortGroupPanels";
import {
  categoryBucket,
  dateBucket,
  groupOptionsFromColumns,
  groupRows,
  resolveGroupKey,
  type GroupColumnKind,
} from "@/lib/grouping";
import { ActiveFiltersBar } from "@/components/dashboard/ActiveFiltersBar";
import { Th, Td, useDefaultColumnWidth } from "@/components/dashboard/DataTableCells";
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
import { evaluateFilterTree } from "@/lib/evaluate-filter-chain";
import {
  PENDING_INVITE_LABEL,
  PERMISSION_MODULES,
  TEAM_MEMBER_STATUS_OPTIONS,
  TEAM_STATUS_LABEL,
  USER_COLUMNS,
  teamStatusMeta,
  formatLastLogin,
  userColumnValue,
  userMatchesTextSearch,
  type ModulePermission,
  type PermissionModuleKey,
  type TeamMember,
  type TeamMemberStatus,
  type TeamRole,
  type UserColKey,
} from "@/lib/db/team-types";
import { NewUserDialog } from "@/components/dashboard/NewUserDialog";
import { RoleManagementDialog } from "@/components/dashboard/RoleManagementDialog";
import {
  cancelInvitationAction,
  createMemberAction,
  deleteMembersAction,
  removeMemberAction,
  updateMemberAction,
} from "@/app/dashboard/users/actions";
import { usePermissions } from "@/lib/permissions/PermissionsProvider";
import { canManageTeamRoles } from "@/lib/permissions/types";
import { loadSegments, saveSegments } from "@/lib/segments-storage";
import { createPortal } from "react-dom";

/* ===========================================================================
 * Column configuration
 * ========================================================================= */

const USER_COLUMN_TYPES: Record<UserColKey, FilterColumnType> = {
  fullName: "text",
  email: "text",
  phone: "text",
  roleName: "dropdown",
  permissions: "text",
  lastLoginAt: "date",
  status: "dropdown",
  emailVerified: "dropdown",
  createdAt: "date",
  removedAt: "date",
};

const userColumnType = (key: string): FilterColumnType =>
  USER_COLUMN_TYPES[key as UserColKey] ?? "text";

// Spec 8 §7 + §23 — "סדר לפי עמודה" options come from the Users table's own
// columns, classified by the shared rule in lib/grouping: categories + dates,
// never names / contact details / the derived permissions list. Exhaustive so
// a new column has to be classified.
const USER_GROUP_KIND: Record<UserColKey, GroupColumnKind> = {
  fullName: "none",
  email: "none",
  phone: "none",
  roleName: "category",
  permissions: "none",
  lastLoginAt: "date",
  status: "category",
  emailVerified: "category",
  createdAt: "date",
  removedAt: "date",
};
const USER_GROUP_OPTIONS = groupOptionsFromColumns(
  USER_COLUMNS.map((c) => ({ ...c, kind: USER_GROUP_KIND[c.key] })),
);

/** Raw value behind a date column (grouping buckets the day, not the text). */
function userDateValue(m: TeamMember, key: UserColKey): string | null {
  if (key === "lastLoginAt") return m.lastLoginAt;
  if (key === "removedAt") return m.removedAt;
  if (key === "createdAt") return m.createdAt;
  return null;
}

const DEFAULT_COL_WIDTH: Record<UserColKey, number> = {
  fullName: 240,
  email: 220,
  phone: 160,
  roleName: 180,
  permissions: 260,
  lastLoginAt: 180,
  status: 160,
  emailVerified: 140,
  createdAt: 160,
  removedAt: 160,
};
const FALLBACK_COL_WIDTH = 180;
const MIN_COL_WIDTH = 80;
const MAX_COL_WIDTH = 640;

const COLWIDTHS_STORAGE_KEY = "labelcrm-users-colwidths";
const SEGMENTS_STORAGE_KEY = "labelcrm-users-segments";
const SEGMENTS_COLLAPSED_KEY = "labelcrm-users-segments-collapsed";
const WRAP_STORAGE_KEY = "labelcrm-users-wrap";
const DEFAULT_SEGMENTS = ["כל המשתמשים"];

type SavedSegment = {
  name: string;
  filters: FilterTree<UserColKey>;
  hiddenCols: string[];
  groupKey: UserColKey | null;
  sortKey: UserColKey | null;
  sortDir: "asc" | "desc";
  /** Column order is required by the shared SegmentViewState shape; we
   *  don't expose column-reorder UI yet, so this is just the default
   *  order persisted alongside the rest of the view state. */
  columnOrder: string[];
};

const DEFAULT_COLUMN_ORDER: UserColKey[] = USER_COLUMNS.map((c) => c.key);
const COLUMN_LABEL: Record<UserColKey, string> = Object.fromEntries(
  USER_COLUMNS.map((c) => [c.key, c.label]),
) as Record<UserColKey, string>;

/* ---------------- infinite scroll ---------------- */
// How many empty "spreadsheet" rows to render on mount, the step we grow
// by when the user reaches the bottom, and the distance-from-bottom (px)
// that triggers another growth. Mirrors ContactsView so the feel matches.
const INITIAL_EMPTY_ROWS = 25;
const EMPTY_ROWS_STEP = 20;
const SCROLL_THRESHOLD = 280;

/* ===========================================================================
 * Component
 * ========================================================================= */

export function UsersView({
  initialMembers,
  initialRoles,
  currentUserEmail = "",
}: {
  initialMembers: TeamMember[];
  initialRoles: TeamRole[];
  /** Signed-in user's auth email — passed through to NewUserDialog so
   *  it can detect when it's editing the workspace owner's own row
   *  and lock the role selector + sync changes to the profile. */
  currentUserEmail?: string;
}) {
  // Roster is readable by team members, but only the owner manages it.
  const permissions = usePermissions();
  const { isOwner } = permissions;
  // Roles ("ניהול תפקידים") — owner or admin (Ron, 2026-10-23). Enforced by
  // the role actions + team_roles RLS; this only decides what renders.
  const canManageRoles = canManageTeamRoles(permissions);
  /* ---------------- core state ---------------- */
  const [members, setMembers] = React.useState<TeamMember[]>(initialMembers);
  const [roles, setRoles] = React.useState<TeamRole[]>(initialRoles);
  const [query, setQuery] = React.useState("");

  /* ---------------- toolbar / view state ---------------- */
  const [openTool, setOpenTool] = React.useState<SharedOpenTool>(null);
  const [sortKey, setSortKey] = React.useState<UserColKey | null>(null);
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("asc");
  const [hiddenCols, setHiddenCols] = React.useState<Set<string>>(new Set());
  const [groupKey, setGroupKey] = React.useState<UserColKey | null>(null);
  const [filters, setFilters] = React.useState<FilterTree<UserColKey>>(() =>
    emptyTree<UserColKey>(),
  );
  const [columnOrder] = React.useState<UserColKey[]>(DEFAULT_COLUMN_ORDER);
  const [colWidths, setColWidths] = React.useState<Record<string, number>>({});
  const tableRef = React.useRef<HTMLTableElement>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [emptyRows, setEmptyRows] = React.useState(INITIAL_EMPTY_ROWS);
  // Cell-content wrap toggle — persists to localStorage so the user's
  // preference sticks across reloads, same pattern as Documents / Tasks.
  const [wrapText, setWrapText] = React.useState(false);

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

  /** Grow the empty-row tail when the user nears the bottom — gives the
   *  illusion of an infinite spreadsheet without forcing us to render
   *  thousands of rows up-front. */
  const handleScroll = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < SCROLL_THRESHOLD) {
      setEmptyRows((n) => n + EMPTY_ROWS_STEP);
    }
  }, []);

  /* ---------------- segments (saved views) ---------------- */
  const [segments, setSegments] = React.useState<string[]>(DEFAULT_SEGMENTS);
  const [activeSegment, setActiveSegment] = React.useState(0);
  const [savedSegments, setSavedSegments] = React.useState<
    Record<string, SavedSegment>
  >({});
  const [segmentsCollapsed, setSegmentsCollapsed] = React.useState(false);
  const [editingSegment, setEditingSegment] = React.useState<number | null>(
    null,
  );
  const [draftName, setDraftName] = React.useState("");
  const [segMenu, setSegMenu] = React.useState<{
    x: number;
    y: number;
    index: number;
  } | null>(null);

  /* ---------------- dialogs ---------------- */
  const [newUserOpen, setNewUserOpen] = React.useState(false);
  const [editingMember, setEditingMember] = React.useState<TeamMember | null>(
    null,
  );
  const [rolesDialogOpen, setRolesDialogOpen] = React.useState(false);

  /* ---------------- selection mode ---------------- */
  const [selectionMode, setSelectionMode] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = React.useState(false);
  const [bulkDeleteError, setBulkDeleteError] = React.useState<string | null>(
    null,
  );
  // BUG-005 — single-row "בטל הזמנה" / "הסר משתמש" confirmation.
  const [confirmRow, setConfirmRow] = React.useState<{
    member: TeamMember;
    kind: "cancel" | "remove";
  } | null>(null);
  const [rowBusy, setRowBusy] = React.useState(false);
  const [rowError, setRowError] = React.useState<string | null>(null);

  const clearSelection = () => setSelected(new Set());
  const toggleOne = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /* ---------------- restore persisted toolbar prefs ---------------- */
  React.useEffect(() => {
    try {
      const raw = localStorage.getItem(COLWIDTHS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, number>;
         
        if (parsed && typeof parsed === "object") setColWidths(parsed);
      }
       
      setWrapText(localStorage.getItem(WRAP_STORAGE_KEY) === "1");
    } catch {
      /* ignore */
    }
  }, []);

  /* ---------------- restore persisted segments ---------------- */
  React.useEffect(() => {
    const stored = loadSegments(SEGMENTS_STORAGE_KEY);
    if (stored) {
       
      setSegments(stored.segments?.length ? stored.segments : DEFAULT_SEGMENTS);
       
      setActiveSegment(stored.activeSegment ?? 0);
       
      setSavedSegments(
        (stored.saved as Record<string, SavedSegment>) ?? {},
      );
      // Apply the active segment's saved state on mount.
      const name = stored.segments?.[stored.activeSegment ?? 0];
      const seg = name
        ? (stored.saved?.[name] as SavedSegment | undefined)
        : undefined;
      if (seg) {
        if (seg.filters) {
           
          setFilters(
            normalizeFiltersShared<UserColKey>(
              seg.filters,
              "fullName",
              USER_COLUMN_TYPES,
            ),
          );
        }
         
        setHiddenCols(new Set(seg.hiddenCols ?? []));
         
        setGroupKey(seg.groupKey ?? null);
         
        setSortKey(seg.sortKey ?? null);
         
        setSortDir(seg.sortDir ?? "asc");
      }
    }
    try {
      if (localStorage.getItem(SEGMENTS_COLLAPSED_KEY) === "1") {
         
        setSegmentsCollapsed(true);
      }
    } catch {
      /* ignore */
    }
  }, []);

  /* ---------------- segment helpers ---------------- */
  const persistSegments = React.useCallback(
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

  const captureCurrentState = React.useCallback(
    (name: string): SavedSegment => ({
      name,
      filters,
      hiddenCols: Array.from(hiddenCols),
      groupKey,
      sortKey,
      sortDir,
      columnOrder: columnOrder as string[],
    }),
    [filters, hiddenCols, groupKey, sortKey, sortDir, columnOrder],
  );

  const applySegmentState = React.useCallback((seg: SavedSegment | undefined) => {
    if (!seg) {
      setFilters(emptyTree<UserColKey>());
      setHiddenCols(new Set());
      setGroupKey(null);
      setSortKey(null);
      setSortDir("asc");
      return;
    }
    setFilters(
      normalizeFiltersShared<UserColKey>(
        seg.filters,
        "fullName",
        USER_COLUMN_TYPES,
      ),
    );
    setHiddenCols(new Set(seg.hiddenCols ?? []));
    setGroupKey(seg.groupKey ?? null);
    setSortKey(seg.sortKey ?? null);
    setSortDir(seg.sortDir ?? "asc");
  }, []);

  const switchToSegment = (index: number) => {
    if (index === activeSegment) return;
    const name = segments[index];
    if (!name) return;
    setActiveSegment(index);
    applySegmentState(savedSegments[name]);
    persistSegments(segments, index, savedSegments);
  };

  const addSegment = () => {
    // Generate a default name not already in the list.
    let n = segments.length + 1;
    let suggested = `פילוח ${n}`;
    while (segments.includes(suggested)) {
      n += 1;
      suggested = `פילוח ${n}`;
    }
    const nextSegments = [...segments, suggested];
    const nextActive = nextSegments.length - 1;
    const snapshot = captureCurrentState(suggested);
    const nextSaved = { ...savedSegments, [suggested]: snapshot };
    setSegments(nextSegments);
    setActiveSegment(nextActive);
    setSavedSegments(nextSaved);
    persistSegments(nextSegments, nextActive, nextSaved);
    setEditingSegment(nextActive);
    setDraftName(suggested);
  };

  const startRenameSegment = (index: number) => {
    setEditingSegment(index);
    setDraftName(segments[index] ?? "");
  };

  const commitRenameSegment = () => {
    if (editingSegment === null) return;
    const idx = editingSegment;
    const name = draftName.trim() || segments[idx];
    if (!name) {
      setEditingSegment(null);
      return;
    }
    const oldName = segments[idx];
    if (name === oldName) {
      setEditingSegment(null);
      return;
    }
    const nextSegments = segments.map((s, i) => (i === idx ? name : s));
    const nextSaved: Record<string, SavedSegment> = { ...savedSegments };
    if (oldName && nextSaved[oldName]) {
      nextSaved[name] = { ...nextSaved[oldName], name };
      delete nextSaved[oldName];
    }
    setSegments(nextSegments);
    setSavedSegments(nextSaved);
    persistSegments(nextSegments, activeSegment, nextSaved);
    setEditingSegment(null);
  };

  const deleteSegment = (index: number) => {
    if (segments.length <= 1) return; // never delete the last one
    const name = segments[index];
    const nextSegments = segments.filter((_, i) => i !== index);
    const nextSaved = { ...savedSegments };
    if (name) delete nextSaved[name];
    const nextActive = Math.min(activeSegment, nextSegments.length - 1);
    setSegments(nextSegments);
    setSavedSegments(nextSaved);
    setActiveSegment(nextActive);
    applySegmentState(nextSaved[nextSegments[nextActive] ?? ""]);
    persistSegments(nextSegments, nextActive, nextSaved);
    setSegMenu(null);
  };

  const saveCurrentSegment = () => {
    const name = segments[activeSegment];
    if (!name) return;
    const snap = captureCurrentState(name);
    const nextSaved = { ...savedSegments, [name]: snap };
    setSavedSegments(nextSaved);
    persistSegments(segments, activeSegment, nextSaved);
  };

  const toggleSegmentsCollapsed = () => {
    setSegmentsCollapsed((v) => {
      const next = !v;
      try {
        localStorage.setItem(SEGMENTS_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  /** True when the current view diverges from the active segment's
   *  saved snapshot — surfaces the small "dot" on the tab. */
  const isDirty = React.useMemo(() => {
    const name = segments[activeSegment];
    const saved = name ? savedSegments[name] : undefined;
    if (!saved) {
      return (
        countConditions(filters) > 0 ||
        hiddenCols.size > 0 ||
        groupKey !== null ||
        sortKey !== null ||
        sortDir !== "asc"
      );
    }
    return (
      JSON.stringify(filters) !== JSON.stringify(saved.filters) ||
      JSON.stringify(Array.from(hiddenCols)) !==
        JSON.stringify(saved.hiddenCols) ||
      groupKey !== saved.groupKey ||
      sortKey !== saved.sortKey ||
      sortDir !== saved.sortDir
    );
  }, [
    segments,
    activeSegment,
    savedSegments,
    filters,
    hiddenCols,
    groupKey,
    sortKey,
    sortDir,
  ]);

  /* ---------------- helpers ---------------- */
  const labelOf = (key: string) =>
    COLUMN_LABEL[key as UserColKey] ?? key;

  // Spec 8 §6 — "סינונים מתקדמים": collapsed on every visit, not persisted.
  const advancedFilters = useAdvancedFilters();
  // Tools group hidden until opened (client request, 2026-10-01).
  const toolbar = useToolbarCollapsed();

  // Spec 8 §12 — an unresized column is at least as wide as its header.
  const defaultWidth = useDefaultColumnWidth();
  const widthOf = (key: UserColKey): number =>
    colWidths[key] ??
    defaultWidth(
      labelOf(key),
      DEFAULT_COL_WIDTH[key] ?? FALLBACK_COL_WIDTH,
      MAX_COL_WIDTH,
    );

  const persistColWidths = (next: Record<string, number>) => {
    try {
      localStorage.setItem(COLWIDTHS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  /** Column resize via the inline-end edge of each `<Th>`. Mirrors the
   *  pattern used by the other module tables. */
  const startColResize = (key: UserColKey, e: React.PointerEvent) => {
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
        persistColWidths(prev);
        return prev;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const autoFitColumn = (key: UserColKey) => {
    const table = tableRef.current;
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

  const toggleColumn = (key: string) =>
    setHiddenCols((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const cycleSort = (key: UserColKey) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir("asc");
    } else if (sortDir === "asc") setSortDir("desc");
    else {
      setSortKey(null);
      setSortDir("asc");
    }
  };

  /* ---------------- filter tree manipulators ---------------- */
  const handleAddCondition = (groupId: string, column: UserColKey) =>
    setFilters((prev) =>
      addConditionToGroup(prev, groupId, column, userColumnType(column)),
    );
  const handleAddGroup = (groupId: string) =>
    setFilters((prev) => addGroupToGroup(prev, groupId));
  const handleUpdateCondition = (
    conditionId: string,
    patch: Partial<FilterConditionT<UserColKey>>,
  ) => setFilters((prev) => updateConditionInTree(prev, conditionId, patch));
  const handleUpdateGroupLogic = (groupId: string, logic: "AND" | "OR") =>
    setFilters((prev) => updateGroupLogicInTree(prev, groupId, logic));
  const handleRemoveNode = (nodeId: string) =>
    setFilters((prev) => removeNode(prev, nodeId));

  /* ---------------- filtered / sorted / grouped rows ---------------- */
  const filterValueFor = React.useCallback(
    (m: TeamMember, key: UserColKey): string => {
      if (key === "permissions") {
        const role = roles.find((r) => r.id === m.roleId);
        if (!role) return "";
        return (Object.entries(role.modulePermissions) as [
          PermissionModuleKey,
          ModulePermission,
        ][])
          .filter(([, lvl]) => lvl !== "none")
          .map(([k]) => PERMISSION_MODULES.find((p) => p.key === k)?.label ?? k)
          .join(", ");
      }
      return userColumnValue(m, key, fmtDate);
    },
    [roles],
  );

  const filtered = React.useMemo(() => {
    let rows = members.filter((m) => userMatchesTextSearch(m, query));
    if (countConditions(filters) > 0) {
      rows = rows.filter((m) =>
        evaluateFilterTree(filters, m, (item, col) =>
          filterValueFor(item, col),
        ),
      );
    }
    if (sortKey) {
      const sign = sortDir === "asc" ? 1 : -1;
      rows = [...rows].sort((a, b) => {
        const av = filterValueFor(a, sortKey).toLowerCase();
        const bv = filterValueFor(b, sortKey).toLowerCase();
        if (av < bv) return -1 * sign;
        if (av > bv) return 1 * sign;
        return 0;
      });
    }
    return rows;
  }, [members, query, filters, sortKey, sortDir, filterValueFor]);

  // Spec 8 §23 — same grouping behaviour as every other module: groups in the
  // column's own order (statuses / roles as configured, dates chronological),
  // empty last, header "<column>: <value>".
  const grouped = React.useMemo(() => {
    const key = resolveGroupKey(groupKey, USER_GROUP_OPTIONS);
    if (!key) return [{ key: "", label: "", rows: filtered }];
    const kind = USER_GROUP_KIND[key];
    const order =
      key === "status"
        ? [...TEAM_MEMBER_STATUS_OPTIONS.map((o) => o.label), PENDING_INVITE_LABEL]
        : key === "roleName"
          ? roles.map((r) => r.name)
          : key === "emailVerified"
            ? ["התקבלה", "ממתינה"]
            : undefined;
    const columnLabel = COLUMN_LABEL[key];
    return groupRows(
      filtered,
      (m) =>
        kind === "date"
          ? dateBucket(userDateValue(m, key), fmtDate)
          : categoryBucket(filterValueFor(m, key)),
      kind,
      order,
    ).map((g) => ({ ...g, label: `${columnLabel}: ${g.label}` }));
  }, [filtered, groupKey, filterValueFor, roles]);

  /* ---------------- visible columns ---------------- */
  const orderedColumns = React.useMemo(
    () => {
      const ordered = columnOrder
        .map((k) => USER_COLUMNS.find((c) => c.key === k))
        .filter((c): c is (typeof USER_COLUMNS)[number] => !!c);
      for (const c of USER_COLUMNS)
        if (!ordered.some((o) => o.key === c.key)) ordered.push(c);
      return ordered;
    },
    [columnOrder],
  );
  const visibleColumns = orderedColumns.filter((c) => !hiddenCols.has(c.key));

  /* ---------------- CRUD ---------------- */
  const handleCreate = async (input: {
    fullName: string;
    email: string;
    phone: string;
    avatarUrl: string;
    roleId: string | null;
    roleName: string;
  }) => {
    const res = await createMemberAction(input);
    if (res.error || !res.data) return { error: res.error ?? "יצירה נכשלה" };
    setMembers((p) => [res.data!, ...p]);
    setNewUserOpen(false);
  };

  const handleUpdate = async (id: string, patch: Partial<TeamMember>) => {
    const res = await updateMemberAction(id, {
      fullName: patch.fullName,
      email: patch.email,
      phone: patch.phone,
      avatarUrl: patch.avatarUrl,
      roleId: patch.roleId ?? null,
      roleName: patch.roleName,
      status: patch.status,
    });
    if (res.error || !res.data) return { error: res.error ?? "עדכון נכשל" };
    setMembers((p) => p.map((m) => (m.id === id ? res.data! : m)));
    setEditingMember(null);
  };

  const handleBulkDelete = async () => {
    if (!isOwner) return;
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    setBulkDeleteError(null);
    const res = await deleteMembersAction(ids);
    if (res.error) {
      // Was swallowed — the modal just sat there. Say why.
      setBulkDeleteError(res.error);
      return;
    }
    setMembers((p) => p.filter((m) => !selected.has(m.id)));
    clearSelection();
    setConfirmBulkDelete(false);
    setSelectionMode(false);
  };

  /** The workspace owner's own row — never removable, never cancellable. */
  const isOwnerRow = React.useCallback(
    (m: TeamMember) =>
      !!currentUserEmail &&
      m.email.trim().toLowerCase() === currentUserEmail.trim().toLowerCase(),
    [currentUserEmail],
  );

  const askRowAction = (member: TeamMember, kind: "cancel" | "remove") => {
    if (!isOwner || isOwnerRow(member)) return;
    setRowError(null);
    setEditingMember(null);
    setConfirmRow({ member, kind });
  };

  /** BUG-005 — run the confirmed cancel / remove. The server re-syncs the
   *  billed seat count and revalidates the billing page; the row leaves the
   *  local list immediately. */
  const runRowAction = async () => {
    if (!confirmRow) return;
    setRowBusy(true);
    setRowError(null);
    const res =
      confirmRow.kind === "cancel"
        ? await cancelInvitationAction(confirmRow.member.id)
        : await removeMemberAction(confirmRow.member.id);
    setRowBusy(false);
    if (res.error) {
      setRowError(res.error);
      return;
    }
    const id = confirmRow.member.id;
    setMembers((p) => p.filter((m) => m.id !== id));
    setSelected((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setConfirmRow(null);
  };

  /* ---------------- select-all / toggle-all helpers ---------------- */
  const allFilteredIds = React.useMemo(
    () => filtered.map((m) => m.id),
    [filtered],
  );
  const allSelected =
    allFilteredIds.length > 0 &&
    allFilteredIds.every((id) => selected.has(id));
  const toggleAll = () =>
    setSelected((prev) => {
      const allOn = allFilteredIds.every((id) => prev.has(id));
      if (allOn) return new Set();
      return new Set(allFilteredIds);
    });

  const setStatus = async (id: string, status: TeamMemberStatus) => {
    if (!isOwner) return;
    const res = await updateMemberAction(id, { status });
    if (res.data) setMembers((p) => p.map((m) => (m.id === id ? res.data! : m)));
    // Was silently dropped, which is how a failed deactivation looked like a
    // successful one while the user stayed active (and billed).
    else if (res.error) window.alert(res.error);
  };

  /* ===========================================================================
   * Render
   * ========================================================================= */

  return (
    <div className="flex h-full flex-col bg-white" dir="rtl">
      {/* Top header — title + subtitle on the RTL start (visual right),
          black "+משתמש חדש" pill + outlined "ניהול תפקידים" on the
          RTL end (visual left). DOM order matches that order so RTL
          flex puts each group in the right slot. */}
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 pb-4 pt-8 sm:px-8">
        <div className="text-right">
          <h1 className="text-[24px] font-bold text-[var(--color-fg)]">
            ניהול משתמשים
          </h1>
          <p className="mt-1 text-[14px] text-[var(--color-fg-muted)]">
            ניהול אנשי צוות, הגדרת מנהלים, הרשאות וגישה למערכת
          </p>
        </div>
        {(isOwner || canManageRoles) && (
          <div className="flex flex-wrap items-center gap-3">
            {canManageRoles && (
              <button
                type="button"
                onClick={() => setRolesDialogOpen(true)}
                className="inline-flex h-10 items-center gap-2 rounded-2xl border border-[var(--color-border)] bg-white px-4 text-[14px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <ShieldGlyph />
                <span>ניהול תפקידים</span>
              </button>
            )}
            {isOwner && (
              <button
                type="button"
                onClick={() => setNewUserOpen(true)}
                className="inline-flex h-10 items-center gap-2 rounded-2xl bg-[#0F1115] px-4 text-[14px] font-semibold text-white transition-opacity hover:opacity-90"
              >
                <span aria-hidden="true">+</span>
                <span>משתמש חדש</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Toolbar — popovers on the left, search + wrap toggle on the right. */}
      <div className="relative flex flex-wrap items-center justify-between gap-3 overflow-visible px-4 py-3 sm:px-8">
        {/* Tools — collapsed by default behind "סינון ומיון". The empty div
            keeps the search cluster on its side of the row. */}
        {toolbar.open ? (
          <div id={toolbar.rowId} className="flex flex-wrap items-center gap-3 sm:gap-5">
            {/* Selection-mode toggle — matches Contacts/Tasks/Documents. */}
            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  setSelectionMode((m) => {
                    // Leaving selection mode clears the pending selection +
                    // closes any open row drawers (consistent with the
                    // contacts module's pattern).
                    if (m) clearSelection();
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

            {/* Filters open as a popover, like sort / group / columns. */}
            <AdvancedFiltersButton
              state={advancedFilters}
              count={countConditions(filters)}
            >
              <FilterChainPanel<UserColKey>
                tree={filters}
                columnDefs={USER_COLUMNS.map<FilterColumnDef<UserColKey>>(
                  (c) => ({
                    value: c.key,
                    label: c.label,
                    type: userColumnType(c.key),
                    options:
                      c.key === "roleName"
                        ? roles.map((r) => ({ value: r.name, label: r.name }))
                        : c.key === "status"
                          ? [
                              ...TEAM_MEMBER_STATUS_OPTIONS.map((o) => ({
                                value: TEAM_STATUS_LABEL[o.value],
                                label: o.label,
                              })),
                              {
                                value: PENDING_INVITE_LABEL,
                                label: PENDING_INVITE_LABEL,
                              },
                            ]
                          : undefined,
                  }),
                )}
                onAddCondition={(gid, col) =>
                  handleAddCondition(gid, col as UserColKey)
                }
                onAddGroup={handleAddGroup}
                onUpdateCondition={handleUpdateCondition}
                onUpdateGroupLogic={handleUpdateGroupLogic}
                onRemoveNode={handleRemoveNode}
                onClear={() => setFilters(emptyTree<UserColKey>())}
              />
            </AdvancedFiltersButton>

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
                options={USER_GROUP_OPTIONS}
                value={groupKey}
                onChange={(k) => setGroupKey(k as typeof groupKey)}
                onClose={() => setOpenTool(null)}
              />
            </ToolbarPopover>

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
              <div className="py-1.5">
                {orderedColumns.map((c) => {
                  const visible = !hiddenCols.has(c.key);
                  return (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => toggleColumn(c.key)}
                      className="flex w-full items-center justify-between px-4 py-2 text-right text-[13.5px] transition-colors hover:bg-[var(--color-bg-soft)]"
                    >
                      <span
                        aria-hidden="true"
                        className={[
                          "grid h-4 w-4 place-items-center rounded border",
                          visible
                            ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-white"
                            : "border-[var(--color-border)] bg-white",
                        ].join(" ")}
                      >
                        {visible && (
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
                      </span>
                      <span className="font-medium text-[var(--color-fg)]">
                        {c.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </ToolbarPopover>
          </div>
        ) : (
          <div />
        )}

        {/* Always-visible cluster. DOM order matters for RTL flex —
            wrap toggle first (visual right), search last (visual left). */}
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <ToolbarCollapseButton
            state={toolbar}
            active={countConditions(filters) > 0 || !!groupKey}
          />
          {/* Wrap-text toggle — flips `cv-grid--wrap` on the table so
              long cell content wraps instead of truncating. */}
          <button
            type="button"
            onClick={toggleWrap}
            aria-pressed={wrapText}
            aria-label="גלישת טקסט"
            title="גלישת טקסט בעמודות"
            className={[
              "grid h-10 w-10 place-items-center rounded-xl border border-[var(--color-border-soft)] bg-white transition-colors",
              wrapText
                ? "bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
                : "text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]",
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

          <label className="flex h-10 w-full min-w-0 flex-1 items-center gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-3 sm:w-[280px] sm:flex-none">
            <SearchGlyph />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="חיפוש חופשי…"
              className="min-w-0 flex-1 bg-transparent text-right text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)]"
            />
          </label>
        </div>
      </div>

      <ActiveFiltersBar<UserColKey>
        tree={filters}
        labelOf={(k) => labelOf(k)}
        onRemove={handleRemoveNode}
        onClear={() => setFilters(emptyTree<UserColKey>())}
        onSave={saveCurrentSegment}
        onSaveAs={addSegment}
        saveDisabled={!isDirty}
        saveTitle={
          isDirty ? "שמור שינויים לפילוח הנוכחי" : "אין שינויים לשמור"
        }
      />

      {/* Table */}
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
            // `cv-grid--wrap` is the shared class that flips cell
            // overflow from "truncate" to "wrap" — same one Documents
            // and Contacts use for their wrap toggle.
            wrapText ? "cv-grid--wrap" : "",
          ].join(" ")}
          style={{
            width:
              (selectionMode ? 48 : 0) +
              48 +
              visibleColumns.reduce((s, c) => s + widthOf(c.key), 0),
          }}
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
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    aria-label="בחר הכל"
                    className="h-4 w-4 cursor-pointer accent-[var(--color-primary)]"
                  />
                </Th>
              )}
              <Th className="w-12 text-center">#</Th>
              {visibleColumns.map((c) => {
                const sorted = sortKey === c.key;
                return (
                  <Th
                    key={c.key}
                    colKey={c.key}
                    onResize={(e) => startColResize(c.key, e)}
                    onAutoFit={() => autoFitColumn(c.key)}
                  >
                    <button
                      type="button"
                      onClick={() => cycleSort(c.key)}
                      className="group/th flex w-full items-center justify-between gap-2"
                    >
                      <span className="min-w-0 truncate">{c.label}</span>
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
            {grouped.map((g, gi) => (
              <React.Fragment key={g.key || `g-${gi}`}>
                {g.label && (
                  <tr className="bg-[var(--color-bg-soft)]/60 text-[12px] font-semibold text-[var(--color-fg-muted)]">
                    <Td className="text-center">·</Td>
                    <Td colSpan={visibleColumns.length}>
                      <span className="inline-flex items-center gap-2">
                        <span>{g.label}</span>
                        <span className="rounded-full bg-white px-2 py-0.5 text-[11px] text-[var(--color-fg)]">
                          {g.rows.length}
                        </span>
                      </span>
                    </Td>
                  </tr>
                )}
                {g.rows.map((m, i) => {
                  const role = roles.find((r) => r.id === m.roleId) ?? null;
                  const isSelected = selected.has(m.id);
                  return (
                    <tr
                      key={m.id}
                      onClick={() => {
                        if (selectionMode) toggleOne(m.id);
                        // Row click opens the member editor — owner only.
                        else if (isOwner) setEditingMember(m);
                      }}
                      className={[
                        "cursor-pointer text-[14px] transition-colors",
                        isSelected
                          ? "bg-[var(--color-primary-bg)]/60"
                          : "hover:bg-[var(--color-bg-soft)]/60",
                      ].join(" ")}
                    >
                      {selectionMode && (
                        <Td className="text-center">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleOne(m.id)}
                            onClick={(e) => e.stopPropagation()}
                            aria-label={`בחר ${m.fullName}`}
                            className="h-4 w-4 cursor-pointer accent-[var(--color-primary)]"
                          />
                        </Td>
                      )}
                      <Td className="text-center text-[var(--color-fg-subtle)]">
                        {i + 1}
                      </Td>
                      {visibleColumns.map((c) => (
                        <Td key={c.key} dir={c.key === "email" || c.key === "phone" ? "ltr" : undefined} className={c.key === "email" || c.key === "phone" ? "text-right" : ""}>
                          {renderCell(c.key, m, role, {
                            onSetStatus: (next) => void setStatus(m.id, next),
                            onCancelInvitation:
                              isOwner && !isOwnerRow(m)
                                ? () => askRowAction(m, "cancel")
                                : undefined,
                          })}
                        </Td>
                      ))}
                    </tr>
                  );
                })}
              </React.Fragment>
            ))}
            {/* "+הוסף משתמש חדש..." prompt row — clicking anywhere in it
                opens the new-user dialog. Mirrors the contacts module so
                the empty grid is itself an entry point for new rows. */}
            {isOwner && (
              <tr
                onClick={() => setNewUserOpen(true)}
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
                    {ci === 0 ? "הוסף משתמש חדש..." : null}
                  </Td>
                ))}
              </tr>
            )}

            {/* Infinite-scroll empty rows — purely visual padding, not
                clickable. Only the "+הוסף משתמש חדש..." row above acts
                as a new-row entry point. `emptyRows` starts at
                INITIAL_EMPTY_ROWS and grows by EMPTY_ROWS_STEP whenever
                the user scrolls within SCROLL_THRESHOLD px of the bottom. */}
            {Array.from({ length: emptyRows }).map((_, i) => (
              <tr key={`empty-${i}`} className="text-[14px]">
                {selectionMode && <Td />}
                <Td className="text-center text-[var(--color-fg-subtle)]">
                  {filtered.length + 2 + i}
                </Td>
                {visibleColumns.map((c) => (
                  <Td key={c.key} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Bottom segmentation tab strip — saved views the user can switch
          between. Mirrors the contacts module: double-click renames,
          right-click opens a context menu (duplicate / delete), "+"
          appends a new segment seeded with the current view's state. */}
      <div className="flex items-stretch overflow-x-auto border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]">
        <button
          type="button"
          onClick={toggleSegmentsCollapsed}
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
                strokeWidth="2.2"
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
                // The tab strip sits at the bottom of the screen, so anchor
                // the menu's BOTTOM at the click point — it opens upward
                // and never gets clipped by the viewport edge below.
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
                className="block w-full px-5 py-2.5 text-right text-[14px] font-medium text-[#FF2056] transition-colors hover:bg-[#FF2056]/10 disabled:cursor-not-allowed disabled:opacity-40"
              >
                מחק פילוח
              </button>
            </div>
          </>,
          document.body,
        )}

      {/* Floating bulk-actions bar — bottom-center when rows are selected. */}
      <BulkActionBar
        count={selected.size}
        noun="משתמשים"
        onClearSelection={clearSelection}
        onDelete={() => {
          setBulkDeleteError(null);
          setConfirmBulkDelete(true);
        }}
      />

      {/* Bulk-delete confirm modal. */}
      {confirmBulkDelete && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmBulkDelete(false);
          }}
          className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
        >
          <div
            dir="rtl"
            className="dialog-anim-card w-full max-w-[420px] rounded-2xl bg-white p-6 shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
          >
            <h3 className="text-[18px] font-bold text-[var(--color-fg)]">
              מחיקת משתמשים
            </h3>
            <p className="mt-2 text-[14px] text-[var(--color-fg-muted)]">
              האם אתה בטוח שברצונך למחוק {selected.size} {selected.size === 1 ? "משתמש" : "משתמשים"}? לא ניתן לבטל פעולה זו.
            </p>
            {bulkDeleteError && (
              <p className="mt-3 text-[13px] font-medium text-[#FF2056]">
                {bulkDeleteError}
              </p>
            )}
            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmBulkDelete(false)}
                className="text-[14px] font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
              >
                ביטול
              </button>
              <button
                type="button"
                onClick={() => void handleBulkDelete()}
                className="h-10 rounded-2xl bg-[#FF2056] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90"
              >
                מחק
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BUG-005 — cancel-invitation / remove-user confirm modal. */}
      {confirmRow && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !rowBusy) setConfirmRow(null);
          }}
          className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
        >
          <div
            dir="rtl"
            className="dialog-anim-card w-full max-w-[420px] rounded-2xl bg-white p-6 shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
          >
            <h3 className="text-[18px] font-bold text-[var(--color-fg)]">
              {confirmRow.kind === "cancel" ? "ביטול הזמנה" : "הסרת משתמש"}
            </h3>
            <p className="mt-2 text-[14px] text-[var(--color-fg-muted)]">
              {confirmRow.kind === "cancel"
                ? `ההזמנה שנשלחה אל ${confirmRow.member.email || confirmRow.member.fullName} תבוטל, הקישור שבמייל יפסיק לעבוד והמשתמש יוסר מהרשימה. משתמש שטרם הצטרף אינו נספר לחיוב.`
                : `${confirmRow.member.fullName || confirmRow.member.email} יוסר מהצוות ויאבד את הגישה למערכת. החיוב על משתמשים נוספים יעודכן בהתאם.`}
            </p>
            {rowError && (
              <p className="mt-3 text-[13px] font-medium text-[#FF2056]">
                {rowError}
              </p>
            )}
            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmRow(null)}
                disabled={rowBusy}
                className="text-[14px] font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)] disabled:opacity-50"
              >
                חזרה
              </button>
              <button
                type="button"
                onClick={() => void runRowAction()}
                disabled={rowBusy}
                aria-busy={rowBusy || undefined}
                className="h-10 rounded-2xl bg-[#FF2056] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                {confirmRow.kind === "cancel" ? "בטל הזמנה" : "הסר משתמש"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dialogs */}
      {(newUserOpen || editingMember) && (
        <NewUserDialog
          initial={editingMember}
          roles={roles}
          currentUserEmail={currentUserEmail}
          onCancelInvitation={
            editingMember?.invitationPending && isOwner && !isOwnerRow(editingMember)
              ? () => askRowAction(editingMember, "cancel")
              : undefined
          }
          onRemove={
            editingMember && !editingMember.invitationPending && isOwner && !isOwnerRow(editingMember)
              ? () => askRowAction(editingMember, "remove")
              : undefined
          }
          onClose={() => {
            setNewUserOpen(false);
            setEditingMember(null);
          }}
          onSave={(input) =>
            editingMember
              ? handleUpdate(editingMember.id, input)
              : handleCreate(input)
          }
        />
      )}

      {rolesDialogOpen && canManageRoles && (
        <RoleManagementDialog
          roles={roles}
          onClose={() => setRolesDialogOpen(false)}
          onRolesChange={setRoles}
        />
      )}
    </div>
  );
}

/* ===========================================================================
 * Cell rendering
 * ========================================================================= */

function renderCell(
  key: UserColKey,
  m: TeamMember,
  role: TeamRole | null,
  actions: {
    onSetStatus: (next: TeamMemberStatus) => void;
    /** BUG-005 — present when the viewer may cancel this row's invitation. */
    onCancelInvitation?: () => void;
  },
): React.ReactNode {
  switch (key) {
    case "fullName":
      return (
        <span className="flex items-center gap-2.5">
          <Avatar name={m.fullName || "?"} url={m.avatarUrl} size={28} />
          <span className="min-w-0 flex-1 text-right">
            <span className="block truncate font-semibold text-[var(--color-fg)]">
              {m.fullName || "—"}
            </span>
            {m.roleName && (
              <span className="block truncate text-[12px] text-[var(--color-primary-strong)]">
                {m.roleName}
              </span>
            )}
          </span>
        </span>
      );
    case "email":
      return m.email || "—";
    case "phone":
      return m.phone || "—";
    case "roleName":
      return m.roleName || "—";
    case "permissions":
      return <PermissionChipStrip role={role} />;
    case "lastLoginAt":
      return (
        <span className="text-[13px] text-[var(--color-fg-muted)]">
          {formatLastLogin(m.lastLoginAt)}
        </span>
      );
    case "status":
      // BUG-005 — an invitee who has not joined is neither active nor a
      // deactivated user, and must not look like either: they are not
      // billed and cannot be switched on by hand. Their only action is to
      // withdraw the invitation.
      if (m.invitationPending) {
        return (
          <span className="inline-flex items-center gap-2">
            <span
              title="ההזמנה טרם אושרה — המשתמש אינו נספר לחיוב"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3C7] px-2.5 py-1 text-[12px] font-semibold text-[#92400E]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B]" />
              {PENDING_INVITE_LABEL}
            </span>
            {actions.onCancelInvitation && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  actions.onCancelInvitation?.();
                }}
                className="text-[12px] font-semibold text-[#FF2056] hover:underline"
              >
                בטל הזמנה
              </button>
            )}
          </span>
        );
      }
      return (
        <StatusPill
          status={m.status}
          onChange={actions.onSetStatus}
        />
      );
    case "emailVerified":
      // Phase 1 — semantic changed from "email verified" to
      // "invitation accepted". Column key + chip styling kept (so
      // user-saved column visibility / order survives); only the
      // labels swap. `invitationAccepted` is computed by
      // `listTeamMembers` against `team_invitations.accepted_at`
      // (with the workspace owner special-cased to true).
      return m.invitationAccepted ? (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#D1FADF] px-2.5 py-1 text-[12px] font-semibold text-[#027A48]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#12B76A]" />
          התקבלה
        </span>
      ) : (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3C7] px-2.5 py-1 text-[12px] font-semibold text-[#92400E]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B]" />
          ממתינה
        </span>
      );
    case "createdAt":
      return (
        <span className="text-[13px] text-[var(--color-fg-muted)]">
          {fmtDate(m.createdAt)}
        </span>
      );
    case "removedAt":
      // Spec 11.4 — show "—" while still active, formatted date once
      // the user has been deactivated/soft-deleted.
      return (
        <span className="text-[13px] text-[var(--color-fg-muted)]">
          {m.removedAt ? fmtDate(m.removedAt) : "—"}
        </span>
      );
  }
}

/* ===========================================================================
 * Sub-components
 * ========================================================================= */

function PermissionChipStrip({ role }: { role: TeamRole | null }) {
  if (!role) {
    return <span className="text-[12px] text-[var(--color-fg-subtle)]">—</span>;
  }
  const entries = (Object.entries(role.modulePermissions) as [
    PermissionModuleKey,
    ModulePermission,
  ][])
    .filter(([, lvl]) => lvl !== "none")
    .map(([k, lvl]) => ({
      label: PERMISSION_MODULES.find((p) => p.key === k)?.label ?? k,
      level: lvl,
    }));
  if (entries.length === 0) {
    return (
      <span className="inline-flex items-center rounded-full bg-[var(--color-bg-soft)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--color-fg-muted)]">
        ללא גישה
      </span>
    );
  }
  const all = entries.length === PERMISSION_MODULES.length;
  if (all && entries.every((e) => e.level === "edit")) {
    return (
      <span className="inline-flex items-center rounded-full bg-[var(--color-primary-bg)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--color-primary-strong)]">
        גישה מלאה
      </span>
    );
  }
  const first = entries.slice(0, 2);
  const rest = entries.length - first.length;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {first.map((c, i) => (
        <span
          key={i}
          className="inline-flex items-center rounded-full bg-[var(--color-bg-soft)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--color-fg)]"
        >
          {c.label}
        </span>
      ))}
      {rest > 0 && (
        <span className="text-[11.5px] text-[var(--color-fg-muted)]">
          +{rest}
        </span>
      )}
    </span>
  );
}

/**
 * Status pill = a single click-to-open chip that lists all four
 * statuses in a portal-rendered dropdown. Layout, RTL-to-LTR:
 *
 *     chevron        פעיל      ⊙
 *   (visual left) (label)  (checkmark, visual right)
 *
 * The pill itself uses the status's `pillBg` + `pillFg` colours from
 * `TEAM_MEMBER_STATUS_OPTIONS`, so each state visually distinguishes
 * itself (green for active, lavender for on_hold, etc.).
 *
 * The dropdown is portalled to `document.body` so it can float over
 * sibling rows and isn't clipped by the table's `overflow-auto`. It
 * positions itself anchored to the pill's bounding rect, opening below
 * by default and flipping above when there isn't enough room.
 */
function StatusPill({
  status,
  onChange,
}: {
  status: TeamMemberStatus;
  onChange: (next: TeamMemberStatus) => void;
}) {
  const meta = teamStatusMeta(status);
  const [open, setOpen] = React.useState(false);
  const pillRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = React.useState<{
    top: number;
    right: number;
  } | null>(null);

  // Anchor the menu to the pill on open + reposition on scroll / resize
  // so it tracks the row as the user moves around. Done with `getBoundingClientRect`
  // rather than `position: absolute` inside the cell because the cell
  // overflows hide any floating layer.
  React.useEffect(() => {
    if (!open) {
      setMenuPos(null);
      return;
    }
    const reposition = () => {
      const el = pillRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const MENU_HEIGHT = 8 + TEAM_MEMBER_STATUS_OPTIONS.length * 36;
      const wouldOverflow = r.bottom + MENU_HEIGHT + 8 > window.innerHeight;
      setMenuPos({
        // `right` anchors the menu's RTL start at the pill's right edge,
        // so the menu opens beneath the pill (or above when flipped).
        right: window.innerWidth - r.right,
        top: wouldOverflow ? r.top - MENU_HEIGHT - 6 : r.bottom + 6,
      });
    };
    reposition();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        !pillRef.current?.contains(t) &&
        !menuRef.current?.contains(t)
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [open]);

  return (
    <span className="relative inline-flex items-center gap-1.5">
      <button
        ref={pillRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        style={{ backgroundColor: meta.pillBg, color: meta.pillFg }}
        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold"
      >
        {/* DOM order in RTL flex:
              [0] state icon → visual RIGHT (RTL start). Glyph varies per
                               status: ⊙ active / ‖ on_hold / ⏱ pending /
                               ✕ suspended — so the chip telegraphs the
                               state even before the label is read.
              [1] label      → middle
              [2] chevron    → visual LEFT  (RTL end) */}
        <StatusIcon status={status} />
        <span>{meta.label}</span>
        <svg
          width="11"
          height="11"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            dir="rtl"
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            style={{ top: menuPos.top, right: menuPos.right }}
            className="fixed z-[80] w-[180px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            {TEAM_MEMBER_STATUS_OPTIONS.map((opt) => {
              const selected = opt.value === status;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={[
                    "flex w-full items-center justify-between gap-3 px-4 py-2 text-right text-[13.5px] transition-colors hover:bg-[var(--color-bg-soft)]",
                    selected
                      ? "font-semibold text-[var(--color-fg)]"
                      : "text-[var(--color-fg)]",
                  ].join(" ")}
                >
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: opt.dot }}
                  />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </span>
  );
}

/** Spec 11.1 — status is binary now (active / inactive). The legacy
 *  `on_hold` / `pending` / `suspended` cases are gone; any value that
 *  isn't `active` projects onto the inactive glyph in the type
 *  layer's `normalizeStatus`. */
function StatusIcon({ status }: { status: TeamMemberStatus }) {
  if (status === "active") {
    // Circle with checkmark — "alive and working".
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
        <circle cx="12" cy="12" r="9" />
        <path d="m8.5 12.5 2.5 2.5 4.5-5.5" />
      </svg>
    );
  }
  // Inactive — circle with horizontal bar, reads as "off".
  return (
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
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12h8" />
    </svg>
  );
}

export function Avatar({
  name,
  url,
  size = 36,
}: {
  name: string;
  url?: string;
  size?: number;
}) {
  const initial = (name.trim().split(/\s+/)[0]?.[0] ?? "?").toUpperCase();
  const bg = ["#9DD9B8", "#A6B5FF", "#FCA5A5", "#FCD34D", "#67E8F9"][
    name.length % 5
  ];
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={name}
        width={size}
        height={size}
        className="shrink-0 rounded-full object-cover"
      />
    );
  }
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full font-bold text-white"
      style={{
        width: size,
        height: size,
        backgroundColor: bg,
        fontSize: size * 0.4,
      }}
    >
      {initial}
    </span>
  );
}

/* ===========================================================================
 * Glyphs
 * ========================================================================= */

function SearchGlyph() {
  return (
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
  );
}

function CheckCircleGlyph() {
  return (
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
    >
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12.5 2.5 2.5 4.5-5.5" />
    </svg>
  );
}

function CheckTinyGlyph() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function TrashTinyGlyph() {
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
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}

function ShieldGlyph() {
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
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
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
