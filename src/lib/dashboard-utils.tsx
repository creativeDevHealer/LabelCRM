/**
 * Shared utility functions used across all dashboard views (Contacts, Tasks,
 * Documents, Pipelines). Each used to be redeclared verbatim per file; lifting
 * them here means a single bug fix or formatting tweak lands in one place.
 *
 * What lives here:
 *   - Date formatters in he-IL locale (`fmtDate`, `fmtDateTime`,
 *     `fmtDateWithTime`).
 *   - The full per-data-type filter catalog (operators, value shapes,
 *     dynamic-date tokens, tree types) plus the legacy → tree migration
 *     used by every view's persisted localStorage.
 *   - `highlightMatch` — wraps query matches in `<mark>` for in-cell search
 *     highlighting.
 *
 * NOTE: This file uses JSX so it ships as `.tsx`. The implementation has zero
 * client-only state, so it works in both server and client components.
 */
import * as React from "react";
import { DISPLAY_TIME_ZONE, dateGroupKey } from "@/lib/grouping";

/* ===========================================================================
 * Column-autofit measurement
 * ========================================================================= */

/** Measure the natural width of a cell's content as if it had no width
 *  constraint. Needed because `td.scrollWidth` in a `table-layout: fixed`
 *  table is clamped to the cell's current width when the content fits — so
 *  reading scrollWidth alone makes autofit unable to shrink columns below
 *  their current size. This clones the cell into an offscreen detached
 *  element with `width: auto; white-space: nowrap;` and reads its natural
 *  layout width. */
export function measureNaturalCellWidth(cell: HTMLElement): number {
  if (typeof document === "undefined") return 0;
  const clone = cell.cloneNode(true) as HTMLElement;
  clone.style.cssText = [
    "position: absolute",
    "visibility: hidden",
    "pointer-events: none",
    "white-space: nowrap",
    "width: auto",
    "max-width: none",
    "min-width: 0",
    "overflow: visible",
    "left: -9999px",
    "top: -9999px",
  ].join(";");
  clone
    .querySelectorAll<HTMLElement>(".cv-col-resizer")
    .forEach((s) => s.remove());
  document.body.appendChild(clone);
  const w = clone.getBoundingClientRect().width;
  document.body.removeChild(clone);
  return w;
}

export function computeAutofitWidth(
  table: HTMLTableElement,
  colKey: string,
): number | null {
  const headers = Array.from(
    table.querySelectorAll<HTMLElement>("thead th"),
  );
  const idx = headers.findIndex(
    (h) => h.getAttribute("data-col-key") === colKey,
  );
  if (idx < 0) return null;
  let max = 0;
  const head = headers[idx];
  if (head) max = Math.max(max, measureNaturalCellWidth(head));
  table.querySelectorAll<HTMLElement>("tbody tr").forEach((tr) => {
    if (tr.children.length <= idx) return;
    const cell = tr.children[idx] as HTMLElement | undefined;
    if (!cell) return;
    max = Math.max(max, measureNaturalCellWidth(cell));
  });
  return Math.ceil(max + 4);
}

/* ===========================================================================
 * Default column widths that fit the header — Spec 8 §12
 * =========================================================================
 *
 * Every data table is `table-layout: fixed` with `nowrap` headers, so a
 * column narrower than its label renders "סוג איש קש…". The per-column
 * defaults were hand-picked pixel values that several labels have since
 * outgrown, and custom-field columns got one flat width whatever their
 * label. A column the user has not resized now defaults to
 * max(its configured width, what its header needs).
 * ========================================================================= */

/** Header typography — the header row is `text-[13px] font-semibold`. */
const HEADER_FONT_WEIGHT_SIZE = "600 13px";

/** Horizontal space a sortable header needs besides its text: `px-4` on both
 *  sides (32) + the `gap-2` (8) and 20px sort badge, which stay reserved even
 *  while the column is unsorted + the 1px grid border on each side (2) + a
 *  little slack so sub-pixel rounding never brings the ellipsis back (6).
 *  The resize handle overlaps the padding, not the text, so needs nothing. */
export const HEADER_CHROME_PX = 32 + 8 + 20 + 2 + 6;

const NARROW_HEADER_CHARS = new Set(".,:;'\"`׳״|/\\()[]{}-_!".split(""));
const WIDE_HEADER_CHARS = new Set("שמםטסצץאwm₪%@&#".split(""));

/** Per-character width estimate (px) for the header font. Used where there
 *  is no canvas (server render, tests) and for the first client render so it
 *  matches the server HTML. Deliberately errs wide: a few spare pixels are
 *  invisible, a missing one truncates the label. */
export function estimateHeaderTextWidth(label: string): number {
  let width = 0;
  for (const ch of label) {
    if (ch === " ") width += 3.6;
    else if (NARROW_HEADER_CHARS.has(ch)) width += 4.4;
    else if (WIDE_HEADER_CHARS.has(ch)) width += 9;
    else if (ch >= "0" && ch <= "9") width += 7.8;
    else if (ch >= "A" && ch <= "Z") width += 8.8;
    else width += 7.6;
  }
  return width;
}

let headerCanvasCtx: CanvasRenderingContext2D | null | undefined;
let headerFontFamily: string | undefined;
const measuredHeaderWidths = new Map<string, number>();

/** Width (px) of `label` in the real header font, via canvas `measureText`.
 *  Falls back to `estimateHeaderTextWidth` where there is no DOM / canvas.
 *  Results are cached only once webfonts have finished loading — a width
 *  taken against the fallback face would otherwise stick for the session. */
export function measureHeaderTextWidth(label: string): number {
  if (typeof document === "undefined") return estimateHeaderTextWidth(label);
  if (headerCanvasCtx === undefined) {
    try {
      headerCanvasCtx = document.createElement("canvas").getContext("2d");
    } catch {
      headerCanvasCtx = null;
    }
  }
  if (!headerCanvasCtx) return estimateHeaderTextWidth(label);
  const settled = !document.fonts || document.fonts.status === "loaded";
  if (settled) {
    const hit = measuredHeaderWidths.get(label);
    if (hit !== undefined) return hit;
  }
  // Computed style resolves `var(--font-talent)` to the real face names.
  headerFontFamily ??=
    getComputedStyle(document.body).fontFamily || "sans-serif";
  headerCanvasCtx.font = `${HEADER_FONT_WEIGHT_SIZE} ${headerFontFamily}`;
  const width = headerCanvasCtx.measureText(label).width;
  if (settled) measuredHeaderWidths.set(label, width);
  return width;
}

/** Header text + chrome, rounded up — the narrowest column width at which
 *  the whole label is visible. */
export function headerFitWidth(
  label: string,
  measure: (label: string) => number = estimateHeaderTextWidth,
): number {
  return Math.ceil(measure(label) + HEADER_CHROME_PX);
}

/** Default width for a column the user has not resized: its configured
 *  `base` width, widened to fit the full header label, never above `max` (a
 *  very long custom-field label still ends in an ellipsis rather than
 *  producing a half-screen column). Manually resized widths bypass this. */
export function defaultColumnWidth(
  label: string,
  base: number,
  max: number,
  measure?: (label: string) => number,
): number {
  return Math.min(max, Math.max(base, headerFitWidth(label, measure)));
}

/* ===========================================================================
 * Filter system
 * =========================================================================
 *
 * Data-type-aware filters with five column categories and a recursive
 * AND/OR tree. The catalog below was generated from the product spec; each
 * operator string is also the label rendered in the UI (Hebrew, since the
 * surrounding view is RTL).
 *
 * Adding a new operator:
 *   1. Append the literal to `OPS_BY_TYPE` under the relevant category.
 *   2. Add a value-shape entry to `VALUE_SHAPE` (range / multi / dynamic /
 *      single / none) so the panel renders the right editor.
 *   3. Add a case to `matchCondition` in `evaluate-filter-chain.ts`.
 *
 * Adding a new column type would also require touching the union below
 * plus a default-op entry in `defaultOpForType`.
 * ========================================================================= */

export type FilterColumnType =
  | "text"
  | "number"
  | "date"
  | "dropdown"
  | "user";

export type FilterLogic = "AND" | "OR";

/* ---------------- Operator catalogs (Hebrew literals) ---------------- */
// Static operators per data type. Keep these as `as const` arrays so the
// union of all operators (FilterOp) is automatically derived.
export const TEXT_OPS = [
  "מכיל",
  "לא מכיל",
  "שווה ל",
  "לא שווה ל",
  "מתחיל ב",
  "מסתיים ב",
  "ריק",
  "לא ריק",
  "אחד מהערכים",
  "אף אחד מהערכים",
] as const;

export const NUMBER_OPS = [
  "שווה ל",
  "לא שווה ל",
  "גדול מ",
  "גדול או שווה ל",
  "קטן מ",
  "קטן או שווה ל",
  "בין",
  "לא בין",
  "ריק",
  "לא ריק",
] as const;

// Date operators include both explicit-value ops and dynamic-token ops.
// Dynamic ops carry no `value` — the op string IS the value (e.g. "היום"
// means "today"). See VALUE_SHAPE below.
export const DATE_OPS = [
  "בתאריך",
  "לא בתאריך",
  "לפני",
  "אחרי",
  "בתאריך או לפני",
  "בתאריך או אחרי",
  "בין",
  "לא בין",
  "היום",
  "אתמול",
  "מחר",
  "השבוע",
  "השבוע הבא",
  "השבוע שעבר",
  "החודש",
  "החודש הבא",
  "החודש שעבר",
  "השנה",
  "השנה שעברה",
  "ריק",
  "לא ריק",
  "באיחור",
  "ליעד היום",
  "ליעד השבוע",
] as const;

export const DROPDOWN_OPS = [
  "הוא",
  "אינו",
  "אחד מהערכים",
  "אף אחד מהערכים",
  "ריק",
  "לא ריק",
] as const;

export const USER_OPS = [
  "הוא",
  "אינו",
  "אני",
  "לא אני",
  "אחד מהערכים",
  "אף אחד מהערכים",
  "ריק",
  "לא ריק",
] as const;

export type TextOp = (typeof TEXT_OPS)[number];
export type NumberOp = (typeof NUMBER_OPS)[number];
export type DateOp = (typeof DATE_OPS)[number];
export type DropdownOp = (typeof DROPDOWN_OPS)[number];
export type UserOp = (typeof USER_OPS)[number];
export type FilterOp = TextOp | NumberOp | DateOp | DropdownOp | UserOp;

export const OPS_BY_TYPE: Record<FilterColumnType, readonly FilterOp[]> = {
  text: TEXT_OPS,
  number: NUMBER_OPS,
  date: DATE_OPS,
  dropdown: DROPDOWN_OPS,
  user: USER_OPS,
};

/* ---------------- Value shape per op ---------------- */
// Tells the panel which editor to render and the evaluator what to expect.
//   - "none"    : op needs no value (e.g. "ריק", "היום", "באיחור")
//   - "single"  : single string/number/date entry
//   - "range"   : two values (between / not-between)
//   - "multi"   : list of strings (is-any-of / is-none-of)
//   - "dynamic" : the op string IS the value; treated as "none" by the editor
export type FilterValueShape = "none" | "single" | "range" | "multi";

const VALUE_SHAPE_OVERRIDES: Partial<Record<FilterOp, FilterValueShape>> = {
  // Text / shared
  ריק: "none",
  "לא ריק": "none",
  אני: "none",
  "לא אני": "none",
  באיחור: "none",
  "ליעד היום": "none",
  "ליעד השבוע": "none",
  היום: "none",
  אתמול: "none",
  מחר: "none",
  השבוע: "none",
  "השבוע הבא": "none",
  "השבוע שעבר": "none",
  החודש: "none",
  "החודש הבא": "none",
  "החודש שעבר": "none",
  השנה: "none",
  "השנה שעברה": "none",
  // Range
  בין: "range",
  "לא בין": "range",
  // Multi
  "אחד מהערכים": "multi",
  "אף אחד מהערכים": "multi",
};

export function valueShape(op: FilterOp): FilterValueShape {
  return VALUE_SHAPE_OVERRIDES[op] ?? "single";
}

/* ---------------- FilterValue + tree shape ---------------- */
// Discriminated union — `kind` tells the panel + evaluator how to read it.
// Stored verbatim in localStorage / segment state.
export type FilterValue =
  | { kind: "none" }
  | { kind: "single"; v: string }
  | { kind: "range"; from: string; to: string }
  | { kind: "many"; v: string[] };

export function emptyValue(): FilterValue {
  return { kind: "none" };
}

export function defaultValueForOp(op: FilterOp): FilterValue {
  switch (valueShape(op)) {
    case "none":
      return { kind: "none" };
    case "range":
      return { kind: "range", from: "", to: "" };
    case "multi":
      return { kind: "many", v: [] };
    case "single":
      return { kind: "single", v: "" };
  }
}

export function defaultOpForType(type: FilterColumnType): FilterOp {
  switch (type) {
    case "text":
      return "מכיל";
    case "number":
      return "שווה ל";
    case "date":
      return "בתאריך";
    case "dropdown":
      return "הוא";
    case "user":
      return "הוא";
  }
}

/** A single leaf condition. The owning view picks `column`; `type` is
 *  the cached data type for that column (cached so the evaluator + panel
 *  don't have to re-resolve it on every render). */
export type FilterCondition<Column extends string = string> = {
  kind: "condition";
  id: string;
  column: Column;
  type: FilterColumnType;
  op: FilterOp;
  value: FilterValue;
};

/** A group of nested filter nodes combined by AND or OR. Top-level
 *  state is a single root group; users can nest groups inside it for
 *  arbitrary boolean trees. */
export type FilterGroup<Column extends string = string> = {
  kind: "group";
  id: string;
  logic: FilterLogic;
  children: FilterNode<Column>[];
};

export type FilterNode<Column extends string = string> =
  | FilterCondition<Column>
  | FilterGroup<Column>;

/** Top-level state is conventionally a `FilterGroup`. An empty `children`
 *  array means "no filter" — the evaluator returns true. */
export type FilterTree<Column extends string = string> = FilterGroup<Column>;

/** Column metadata each view passes to the filter panel. `type` drives the
 *  operator dropdown + value editor. `options` is consulted for dropdown
 *  columns to populate the value picker. */
export type FilterColumnDef<Column extends string = string> = {
  value: Column;
  label: string;
  type: FilterColumnType;
  /** For dropdown columns — the set of selectable values. */
  options?: { value: string; label: string }[];
};

let _idCounter = 0;
function nextId(prefix: string): string {
  _idCounter += 1;
  return `${prefix}_${_idCounter}_${Math.random().toString(36).slice(2, 8)}`;
}

export function newConditionId(): string {
  return nextId("c");
}
export function newGroupId(): string {
  return nextId("g");
}

export function emptyTree<Column extends string>(): FilterTree<Column> {
  return {
    kind: "group",
    id: newGroupId(),
    logic: "AND",
    children: [],
  };
}

export function makeCondition<Column extends string>(
  column: Column,
  type: FilterColumnType,
): FilterCondition<Column> {
  const op = defaultOpForType(type);
  return {
    kind: "condition",
    id: newConditionId(),
    column,
    type,
    op,
    value: defaultValueForOp(op),
  };
}

export function makeGroup<Column extends string>(
  logic: FilterLogic = "AND",
): FilterGroup<Column> {
  return {
    kind: "group",
    id: newGroupId(),
    logic,
    children: [],
  };
}

/** True when the tree has no leaf conditions in it (recursive). */
export function isTreeEmpty<Column extends string>(
  tree: FilterTree<Column>,
): boolean {
  return countConditions(tree) === 0;
}

export function countConditions<Column extends string>(
  node: FilterNode<Column>,
): number {
  if (node.kind === "condition") return 1;
  return node.children.reduce((s, c) => s + countConditions(c), 0);
}

/**
 * QA BUG-002 — a condition only filters once it is fully specified: its
 * operator belongs to its column type's catalog, and the operator's value
 * shape is filled in (a non-blank single value, both ends of a range, at
 * least one item of a multi list). Anything less — the user has just picked
 * a column, or a value-less condition was saved into a segment — is a
 * no-op, so an incomplete row never empties the table.
 */
export function isConditionComplete<Column extends string>(
  cond: FilterCondition<Column>,
): boolean {
  const ops = OPS_BY_TYPE[cond.type];
  if (!ops || !ops.includes(cond.op)) return false;
  const value = cond.value;
  switch (valueShape(cond.op)) {
    case "none":
      return true;
    case "single":
      return value?.kind === "single" && value.v.trim().length > 0;
    case "range":
      return (
        value?.kind === "range" &&
        value.from.trim().length > 0 &&
        value.to.trim().length > 0
      );
    case "multi":
      return (
        value?.kind === "many" && value.v.some((s) => s.trim().length > 0)
      );
  }
}

/** True when the node filters anything: a complete condition, or a group
 *  holding at least one (recursively). */
export function isNodeActive<Column extends string>(
  node: FilterNode<Column>,
): boolean {
  if (node.kind === "condition") return isConditionComplete(node);
  return node.children.some((c) => isNodeActive(c));
}

/* ---------------- Tree manipulation helpers ---------------- */
// All produce a brand-new tree (immutable update). The view's setState
// can just hand the previous tree in and store the result.

export function addConditionToGroup<C extends string>(
  tree: FilterTree<C>,
  groupId: string,
  column: C,
  type: FilterColumnType,
): FilterTree<C> {
  return mapNode(tree, (n) => {
    if (n.kind === "group" && n.id === groupId) {
      return {
        ...n,
        children: [...n.children, makeCondition(column, type)],
      };
    }
    return n;
  }) as FilterTree<C>;
}

export function addGroupToGroup<C extends string>(
  tree: FilterTree<C>,
  groupId: string,
): FilterTree<C> {
  return mapNode(tree, (n) => {
    if (n.kind === "group" && n.id === groupId) {
      return { ...n, children: [...n.children, makeGroup<C>("AND")] };
    }
    return n;
  }) as FilterTree<C>;
}

export function removeNode<C extends string>(
  tree: FilterTree<C>,
  nodeId: string,
): FilterTree<C> {
  return mapNode(tree, (n) => {
    if (n.kind === "group") {
      return {
        ...n,
        children: n.children.filter((c) => c.id !== nodeId),
      };
    }
    return n;
  }) as FilterTree<C>;
}

export function updateCondition<C extends string>(
  tree: FilterTree<C>,
  conditionId: string,
  patch: Partial<FilterCondition<C>>,
): FilterTree<C> {
  return mapNode(tree, (n) => {
    if (n.kind === "condition" && n.id === conditionId) {
      return { ...n, ...patch };
    }
    return n;
  }) as FilterTree<C>;
}

export function updateGroupLogic<C extends string>(
  tree: FilterTree<C>,
  groupId: string,
  logic: FilterLogic,
): FilterTree<C> {
  return mapNode(tree, (n) => {
    if (n.kind === "group" && n.id === groupId) {
      return { ...n, logic };
    }
    return n;
  }) as FilterTree<C>;
}

function mapNode<C extends string>(
  node: FilterNode<C>,
  fn: (n: FilterNode<C>) => FilterNode<C>,
): FilterNode<C> {
  const out = fn(node);
  if (out.kind === "group") {
    return { ...out, children: out.children.map((c) => mapNode(c, fn)) };
  }
  return out;
}

/* ---------------- Legacy migration ---------------- */
// Older builds persisted a flat `FilterCondition[]` with text-only operators.
// We coerce those into the new tree shape on load. Unknown operators fall
// back to "contains". Per-row `logic: "OR"` becomes a group boundary, since
// the old evaluator split AND-groups on OR.

const LEGACY_TEXT_OPS = new Set([
  "מכיל",
  "שווה ל",
  "מתחיל ב",
  "לא ריק",
]);

export function normalizeFilters<C extends string>(
  raw: unknown,
  defaultColumn: C,
  columnTypes?: Record<string, FilterColumnType>,
): FilterTree<C> {
  // Already-new shape?
  if (
    raw &&
    typeof raw === "object" &&
    (raw as { kind?: string }).kind === "group"
  ) {
    return raw as FilterTree<C>;
  }
  if (!Array.isArray(raw)) return emptyTree<C>();

  // Build (AND-groups) joined by OR. Each entry's `logic` indicates how
  // it links to the *previous* one (old convention).
  const flat = raw.filter(
    (r): r is Record<string, unknown> => !!r && typeof r === "object",
  );
  if (flat.length === 0) return emptyTree<C>();

  const andGroups: FilterCondition<C>[][] = [[]];
  for (const r of flat) {
    const column = (
      typeof r.column === "string" ? r.column : defaultColumn
    ) as C;
    const type = columnTypes?.[column as string] ?? "text";
    const opRaw = typeof r.op === "string" ? r.op : "מכיל";
    const op: FilterOp = LEGACY_TEXT_OPS.has(opRaw)
      ? (opRaw as FilterOp)
      : "מכיל";
    const value: FilterValue =
      op === "לא ריק"
        ? { kind: "none" }
        : { kind: "single", v: typeof r.value === "string" ? r.value : "" };
    const cond: FilterCondition<C> = {
      kind: "condition",
      id:
        typeof r.id === "string" && r.id
          ? r.id
          : newConditionId(),
      column,
      type,
      op,
      value,
    };
    if (r.logic === "OR" && andGroups[andGroups.length - 1].length > 0) {
      andGroups.push([cond]);
    } else {
      andGroups[andGroups.length - 1].push(cond);
    }
  }

  // Single AND group → return as the root directly. Multiple OR-joined
  // AND groups → wrap each AND list in a sub-group, root logic = OR.
  if (andGroups.length === 1) {
    return {
      kind: "group",
      id: newGroupId(),
      logic: "AND",
      children: andGroups[0],
    };
  }
  return {
    kind: "group",
    id: newGroupId(),
    logic: "OR",
    children: andGroups.map((conds) => ({
      kind: "group",
      id: newGroupId(),
      logic: "AND",
      children: conds,
    })),
  };
}

/* ===========================================================================
 * Date formatters
 * ========================================================================= */

export function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  // Spec 8 §23 — the same day rule as the "סדר לפי עמודה" headers: a
  // date-only value keeps its literal day, a timestamp (created_at…) shows its
  // Israel day. Splitting on "T" showed the UTC date instead, so a row created
  // after midnight sat under one day in its group and showed another.
  const day = dateGroupKey(iso);
  if (!day) return "—";
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("he-IL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function fmtDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  // Israel time, matching fmtDate's Israel day (and identical on the server).
  return `${fmtDate(iso)} ${d.toLocaleTimeString("he-IL", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: DISPLAY_TIME_ZONE,
  })}`;
}

export function fmtDateWithTime(value: string | null): string {
  if (!value) return "—";
  const [datePart, timePart] = value.split("T");
  const date = fmtDate(datePart);
  return timePart ? `${date} ${timePart.slice(0, 5)}` : date;
}

/* ===========================================================================
 * Misc
 * ========================================================================= */

export function highlightMatch(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q || !text) return text;
  const lower = text.toLowerCase();
  const ql = q.toLowerCase();
  const parts: React.ReactNode[] = [];
  let i = 0;
  let idx = lower.indexOf(ql);
  let k = 0;
  while (idx !== -1) {
    if (idx > i) parts.push(text.slice(i, idx));
    parts.push(
      <mark
        key={k++}
        className="rounded-[3px] bg-[#FFE49C] px-0.5 text-[var(--color-fg)]"
      >
        {text.slice(idx, idx + q.length)}
      </mark>,
    );
    i = idx + q.length;
    idx = lower.indexOf(ql, i);
  }
  if (parts.length === 0) return text;
  if (i < text.length) parts.push(text.slice(i));
  return parts;
}

/* ===========================================================================
 * Legacy export — kept so call sites that destructure `FILTER_OPERATORS` or
 * `FilterConditionBase` from this module continue to type-check during the
 * migration. Both can be removed once every view has been moved over.
 * ========================================================================= */

export const FILTER_OPERATORS = TEXT_OPS;
export type FilterConditionBase<Column extends string = string> = {
  id: string;
  column: Column;
  op: FilterOp;
  value: string;
  logic: FilterLogic;
};
