export type SegmentViewState = {
  name: string;
  filters: unknown[];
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
