import * as React from "react";

/**
 * Spec 8 §21 — render a long table a window at a time.
 *
 * A team with thousands of contacts or tasks used to mount every row (and
 * every cell's pickers) at once, on every render: typing in search, opening a
 * menu, a toast. Rows now mount in steps of ROW_WINDOW_STEP as the user
 * scrolls toward the end; selection, sorting, grouping and the counts shown
 * still cover the full filtered list.
 */
export const ROW_WINDOW_STEP = 200;

/** Cards per kanban column before "show more". */
export const KANBAN_WINDOW_STEP = 60;

/**
 * How many rows to mount. Back to one step whenever `resetKey` changes (a new
 * search, filter, sort or grouping), so narrowing a list is cheap again.
 */
export function useIncrementalRows(
  resetKey: string,
  step: number = ROW_WINDOW_STEP,
): { limit: number; showMore: () => void } {
  const [state, setState] = React.useState({ key: resetKey, limit: step });
  let limit = state.limit;
  if (state.key !== resetKey) {
    // Adjusting state while rendering — React re-renders immediately with it.
    limit = step;
    setState({ key: resetKey, limit: step });
  }
  const showMore = React.useCallback(
    () => setState((s) => ({ key: s.key, limit: s.limit + step })),
    [step],
  );
  return { limit, showMore };
}

/**
 * The first `limit` rows of a grouped list, keeping each group's full size
 * (for its header count). A group none of whose rows fit is dropped.
 */
export function windowGroups<G extends { rows: readonly unknown[] }>(
  groups: readonly G[],
  limit: number,
): { group: G; rows: G["rows"] }[] {
  const out: { group: G; rows: G["rows"] }[] = [];
  let left = Math.max(0, limit);
  for (const group of groups) {
    if (left <= 0) break;
    const rows = (
      group.rows.length <= left ? group.rows : group.rows.slice(0, left)
    ) as G["rows"];
    left -= rows.length;
    if (rows.length > 0) out.push({ group, rows });
  }
  return out;
}

/** Hebrew collation, built once. Same ordering as `a.localeCompare(b, "he")`. */
export const HE_COLLATOR = new Intl.Collator("he");

/**
 * Sort by a precomputed key per row: each row's group key and sort value are
 * read once instead of twice per comparison. Stable, like Array#sort.
 */
export function sortByPrecomputed<T>(
  rows: readonly T[],
  keyOf: (row: T) => { group: string; sort: string },
  compareGroup: ((a: string, b: string) => number) | null,
  compareSort: ((a: string, b: string) => number) | null,
): T[] {
  if (!compareGroup && !compareSort) return [...rows];
  const decorated = rows.map((row, i) => ({ row, i, ...keyOf(row) }));
  decorated.sort((a, b) => {
    if (compareGroup) {
      const g = compareGroup(a.group, b.group);
      if (g !== 0) return g;
    }
    if (compareSort) {
      const s = compareSort(a.sort, b.sort);
      if (s !== 0) return s;
    }
    return a.i - b.i;
  });
  return decorated.map((d) => d.row);
}
