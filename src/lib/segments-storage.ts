export type SegmentViewState = {
  name: string;
  // Filters used to be a flat array of conditions. New views persist a
  // tree (FilterGroup) under the same field name; `unknown` keeps the
  // storage layer agnostic to the per-view shape and the consumer view
  // runs it through `normalizeFilters` which accepts either shape.
  filters: unknown;
  hiddenCols: string[];
  groupKey: string | null;
  sortKey: string | null;
  sortDir: "asc" | "desc";
  columnOrder: string[];
  customFields?: unknown[];
};

export type SegmentsPersisted = {
  segments: string[];
  activeSegment: number;
  saved: Record<string, SegmentViewState>;
};

export function loadSegments(key: string): SegmentsPersisted | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as SegmentsPersisted;
  } catch {
    return null;
  }
}

export function saveSegments(key: string, data: SegmentsPersisted) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch {
    /* quota / private mode */
  }
}
