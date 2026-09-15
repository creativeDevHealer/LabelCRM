/**
 * Spec 8 §7 + §23 — "סדר לפי עמודה" (rows grouped under a header row per
 * value), one rule for every module.
 *
 * The panel looks and behaves the same in Contacts, Projects, Tasks, Documents
 * and Users, but its OPTIONS are derived from the columns that module actually
 * has — never copied from another module. Each module classifies its own
 * columns with `GroupColumnKind`; `groupOptionsFromColumns` turns that into the
 * option list, in table order, labelled exactly like the table header.
 *
 * The rule — a column is offered when rows are expected to SHARE its value:
 *   "category" — status, type, pick-list / dropdown, priority, source,
 *                assignee / owner, a single linked record, yes/no.
 *   "date"     — any date column. Rows bucket per calendar day, groups run
 *                chronologically, rows without a date come last.
 *   "none"     — never offered: free text and unique values (names, phones,
 *                emails, ids, notes), numbers / amounts (every row its own
 *                group), multi-value fields (a row would belong to several
 *                groups at once) and computed / action columns.
 *
 * Pure and framework-free so the rule is unit-tested (tests/grouping.test.ts).
 */

export type GroupColumnKind = "category" | "date" | "none";

export type GroupableColumn = {
  key: string;
  /** The column's table-header label — reused verbatim as the option label. */
  label: string;
  kind: GroupColumnKind;
};

export type GroupOption = { key: string; label: string };

/** The "don't group" option — first item of every group panel. */
export const NO_GROUP_LABEL = "ללא";
/** Header of the bucket holding rows with no value in a category column. */
export const EMPTY_GROUP_LABEL = "—";
/** Header of the bucket holding rows with no value in a date column. */
export const NO_DATE_GROUP_LABEL = "ללא תאריך";

/** Options for the group panel: every groupable column, in the order given
 *  (the module's table order), first occurrence wins on a duplicate key. */
export function groupOptionsFromColumns(
  columns: readonly GroupableColumn[],
): GroupOption[] {
  const seen = new Set<string>();
  const out: GroupOption[] = [];
  for (const c of columns) {
    if (c.kind === "none" || seen.has(c.key)) continue;
    seen.add(c.key);
    out.push({ key: c.key, label: c.label });
  }
  return out;
}

/**
 * The group key actually in effect: the stored key when it is still one of
 * the module's options, otherwise `null` (no grouping). Guards against keys
 * saved in a view whose column has since been deleted — or, in Projects, a
 * board-specific field that the newly-opened board doesn't have.
 */
export function resolveGroupKey<K extends string>(
  key: K | null | undefined,
  options: readonly GroupOption[],
): K | null {
  if (!key) return null;
  return options.some((o) => o.key === key) ? key : null;
}

/** Group kind of a user-defined Contacts / Tasks column. Those custom fields
 *  are text / number / date; only date groups (text and numbers are per-row). */
export function customFieldGroupKind(type: string): GroupColumnKind {
  return type === "date" ? "date" : "none";
}

/* ---------------------------------------------------------------------------
 * Buckets
 * ------------------------------------------------------------------------ */

export type GroupBucket = {
  /** Stable identity of the group ("" = no value). For dates: "YYYY-MM-DD". */
  key: string;
  /** Header text for the group's value. */
  label: string;
};

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})/;
const ZONE_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/** Label's users work in Israel time. A FIXED zone — not the browser's — also
 *  keeps server-rendered and client-rendered dates identical (no hydration
 *  mismatch between midnight and 03:00, when UTC and Israel disagree on the day). */
export const DISPLAY_TIME_ZONE = "Asia/Jerusalem";

const DAY_PARTS_FMT = new Intl.DateTimeFormat("en-US", {
  timeZone: DISPLAY_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function displayZoneDayKey(date: Date): string {
  const parts = DAY_PARTS_FMT.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * The calendar day a date value falls on, as "YYYY-MM-DD" ("" when empty or
 * unparseable). The same bucketing is used by every module:
 *   - date-only ("2026-09-15") and zone-less local date-times
 *     ("2026-09-15T09:30", as the date pickers store them) keep their literal
 *     day;
 *   - instants that carry a zone ("…T22:30:00+00:00", `created_at` and other
 *     timestamps) resolve to their day in Israel time (DISPLAY_TIME_ZONE), so
 *     a row created late in the evening lands on the day it was created — and
 *     the table cell (fmtDate) shows that same day.
 */
export function dateGroupKey(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = String(value).trim();
  if (!s) return "";
  const m = DAY_RE.exec(s);
  if (m && !ZONE_RE.test(s)) {
    const [, y, mo, d] = m;
    const month = Number(mo);
    const day = Number(d);
    return month >= 1 && month <= 12 && day >= 1 && day <= 31
      ? `${y}-${mo}-${d}`
      : "";
  }
  const date = new Date(s);
  if (Number.isNaN(date.getTime())) return "";
  return displayZoneDayKey(date);
}

/** Bucket for a date column. `formatDay` receives "YYYY-MM-DD" and should be
 *  the module's own table date formatter, so the header reads like the cells. */
export function dateBucket(
  value: unknown,
  formatDay: (day: string) => string,
): GroupBucket {
  const key = dateGroupKey(value);
  return { key, label: key ? formatDay(key) || key : NO_DATE_GROUP_LABEL };
}

/** Bucket for a category column. `labelOf` maps a stored value to its display
 *  label (e.g. a stage key → the stage's name); defaults to the value itself. */
export function categoryBucket(
  value: string | null | undefined,
  labelOf?: (value: string) => string,
): GroupBucket {
  const key = (value ?? "").trim();
  if (!key) return { key: "", label: EMPTY_GROUP_LABEL };
  return { key, label: labelOf?.(key) || key };
}

/**
 * Order of two group keys. Empty ("no value") always sorts last. Dates run
 * chronologically; categories follow `order` (the column's configured option
 * order — statuses, priorities, dropdown options) with unknown values after
 * the known ones, alphabetically.
 */
export function compareGroupKeys(
  a: string,
  b: string,
  kind: GroupColumnKind,
  order?: readonly string[],
): number {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  if (kind === "date") return a < b ? -1 : 1;
  if (order && order.length) {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    if (ia !== -1 || ib !== -1) {
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    }
  }
  return a.localeCompare(b, "he", { numeric: true, sensitivity: "base" });
}

export type RowGroup<T> = { key: string; label: string; rows: T[] };

/** Partition rows into ordered groups. Rows keep their incoming order inside
 *  each group, so the user's sort still applies within a group. */
export function groupRows<T>(
  rows: readonly T[],
  bucketOf: (row: T) => GroupBucket,
  kind: GroupColumnKind,
  order?: readonly string[],
): RowGroup<T>[] {
  const map = new Map<string, RowGroup<T>>();
  for (const row of rows) {
    const b = bucketOf(row);
    const existing = map.get(b.key);
    if (existing) existing.rows.push(row);
    else map.set(b.key, { key: b.key, label: b.label, rows: [row] });
  }
  return Array.from(map.values()).sort((x, y) =>
    compareGroupKeys(x.key, y.key, kind, order),
  );
}
