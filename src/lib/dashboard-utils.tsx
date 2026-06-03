/**
 * Shared utility functions used across all dashboard views (Contacts, Tasks,
 * Documents, Pipelines). Each used to be redeclared verbatim per file; lifting
 * them here means a single bug fix or formatting tweak lands in one place.
 *
 * What lives here:
 *   - Date formatters in he-IL locale (`fmtDate`, `fmtDateTime`,
 *     `fmtDateWithTime`).
 *   - `normalizeFilters` — coerces persisted filter conditions back into a
 *     well-formed shape (older builds may have stored partial filters).
 *   - `highlightMatch` — wraps query matches in `<mark>` for in-cell search
 *     highlighting.
 *
 * NOTE: This file uses JSX so it ships as `.tsx`. The implementation has zero
 * client-only state, so it works in both server and client components.
 */
import * as React from "react";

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
  // Strip the resizer span — it's not content the column needs to fit, and
  // its absolute positioning skews the natural-width measurement.
  clone
    .querySelectorAll<HTMLElement>(".cv-col-resizer")
    .forEach((s) => s.remove());
  document.body.appendChild(clone);
  const w = clone.getBoundingClientRect().width;
  document.body.removeChild(clone);
  return w;
}

/** Compute the autofit width for a single column. Pass the underlying
 *  `<table>` element and a `data-col-key` (must be on each `<th>`). Returns
 *  `null` when the header for that key can't be located. Caller is
 *  responsible for clamping to its own min/max bounds.
 *
 *  The implementation walks every `<tr>` that has at least `idx+1` children
 *  and measures each `<td>` at that index, plus the header itself. Group/
 *  separator rows that span the whole table are naturally skipped because
 *  they don't have a cell at the column's index. */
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
  // Small fudge (4px) so the content doesn't sit flush against the cell
  // border — purely cosmetic.
  return Math.ceil(max + 4);
}

export const FILTER_OPERATORS = [
  "מכיל",
  "שווה ל",
  "מתחיל ב",
  "לא ריק",
] as const;
export type FilterOp = (typeof FILTER_OPERATORS)[number];
export type FilterLogic = "AND" | "OR";

/** Standard shape every view's `FilterCondition` extends. The `column` field
 *  stays per-view-typed via the generic parameter so each view keeps its own
 *  column union (ContactColKey, ColKey, DocColKey, PipelineColKey). */
export type FilterConditionBase<Column extends string = string> = {
  id: string;
  column: Column;
  op: FilterOp;
  value: string;
  logic: FilterLogic;
};

/** Format an ISO date (`2026-06-03T...`) to `DD/MM/YYYY` in he-IL. Splits on
 *  the `T` separator first so date-only values (`"2026-06-03"`) don't get
 *  pulled back a day by the host's UTC offset. */
export function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const [datePart] = iso.split("T");
  const d = new Date(datePart);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("he-IL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

/** Format an ISO date+time string to `DD/MM/YYYY HH:MM` in he-IL. */
export function fmtDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${fmtDate(iso)} ${d.toLocaleTimeString("he-IL", {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

/** Format a date value that may carry an optional `THH:MM` time component
 *  (the storage shape used by tasks.dueDate / documents.expiresAt / etc.). */
export function fmtDateWithTime(value: string | null): string {
  if (!value) return "—";
  const [datePart, timePart] = value.split("T");
  const date = fmtDate(datePart);
  return timePart ? `${date} ${timePart.slice(0, 5)}` : date;
}

/** Coerce restored filter conditions into a valid shape. Older builds may
 *  have persisted filters with missing/odd fields (e.g. no `value`), which
 *  breaks the controlled-input loop in the filter dialog. */
export function normalizeFilters<Column extends string>(
  raw: unknown,
  defaultColumn: Column,
): FilterConditionBase<Column>[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r, i) => ({
      id:
        typeof r.id === "string" && r.id
          ? r.id
          : `f_${Date.now()}_${i}_${Math.random().toString(36).slice(2)}`,
      column:
        typeof r.column === "string"
          ? (r.column as Column)
          : defaultColumn,
      op: (FILTER_OPERATORS as readonly string[]).includes(r.op as string)
        ? (r.op as FilterOp)
        : "מכיל",
      value: typeof r.value === "string" ? r.value : "",
      logic: r.logic === "OR" ? "OR" : "AND",
    }));
}

/** Wrap every occurrence of `query` (case-insensitive) inside `text` with a
 *  `<mark>` element so cells can highlight search matches. Returns `text`
 *  unchanged when the query is empty or has no hits. */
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
