import {
  isNodeActive,
  type FilterCondition,
  type FilterNode,
  type FilterTree,
} from "./dashboard-utils";

/* ===========================================================================
 * Recursive AND/OR tree evaluator
 *
 * Each view passes one accessor: `getCellText(item, column) -> string`. The
 * evaluator parses that text per-condition based on the condition's cached
 * `type` (text / number / date / dropdown / user) and matches against the
 * operator + value.
 *
 * `currentUserName` lets the user-type "אני" / "לא אני" operators resolve
 * against the logged-in profile name.
 *
 * Dates are handled at day granularity (YYYY-MM-DD), with full-ISO strings
 * truncated on the `T` to avoid TZ slip. "Dynamic" date ops (today / this
 * week / overdue / …) are computed against the current wall-clock date.
 * ========================================================================= */

export type CellTextGetter<Column extends string, Item> = (
  item: Item,
  column: Column,
) => string;

export function evaluateFilterTree<Column extends string, Item>(
  tree: FilterTree<Column>,
  item: Item,
  getCellText: CellTextGetter<Column, Item>,
  currentUserName = "",
): boolean {
  return matchNode(tree, item, getCellText, currentUserName);
}

function matchNode<Column extends string, Item>(
  node: FilterNode<Column>,
  item: Item,
  getCellText: CellTextGetter<Column, Item>,
  currentUser: string,
): boolean {
  if (node.kind === "condition") {
    // QA BUG-002 — an incomplete condition (column picked, no value yet;
    // or saved that way in a segment) is a no-op, never "matches nothing".
    if (!isNodeActive(node)) return true;
    return matchCondition(node, item, getCellText, currentUser);
  }
  // Incomplete conditions (and groups holding only those) are dropped
  // before combining, so under OR they don't make every row pass and under
  // AND they don't make every row fail. Nothing left = no filter = passes.
  const active = node.children.filter((c) => isNodeActive(c));
  if (active.length === 0) return true;
  if (node.logic === "OR") {
    return active.some((c) => matchNode(c, item, getCellText, currentUser));
  }
  return active.every((c) => matchNode(c, item, getCellText, currentUser));
}

function matchCondition<Column extends string, Item>(
  cond: FilterCondition<Column>,
  item: Item,
  getCellText: CellTextGetter<Column, Item>,
  currentUser: string,
): boolean {
  const raw = getCellText(item, cond.column) ?? "";
  const cell = raw.trim();
  const { op, value, type } = cond;

  // Always-applies emptiness ops — share across every data type.
  if (op === "ריק") return cell.length === 0;
  if (op === "לא ריק") return cell.length > 0;

  switch (type) {
    case "text":
      return matchText(cell, op, value);
    case "number":
      return matchNumber(cell, op, value);
    case "date":
      return matchDate(cell, op, value, raw);
    case "dropdown":
      return matchDropdown(cell, op, value);
    case "user":
      return matchUser(cell, op, value, currentUser);
  }
}

/* ---------------- Text ---------------- */
function matchText(
  cell: string,
  op: string,
  value: import("./dashboard-utils").FilterValue,
): boolean {
  const cl = cell.toLowerCase();
  if (op === "אחד מהערכים" || op === "אף אחד מהערכים") {
    const list = value.kind === "many" ? value.v.map((s) => s.toLowerCase()) : [];
    if (list.length === 0) return op === "אף אחד מהערכים";
    const hit = list.some((v) => cl === v);
    return op === "אחד מהערכים" ? hit : !hit;
  }
  const needle = (value.kind === "single" ? value.v : "").toLowerCase();
  switch (op) {
    case "מכיל":
      return cl.includes(needle);
    case "לא מכיל":
      return !cl.includes(needle);
    case "שווה ל":
      return cl === needle;
    case "לא שווה ל":
      return cl !== needle;
    case "מתחיל ב":
      return cl.startsWith(needle);
    case "מסתיים ב":
      return cl.endsWith(needle);
  }
  return false;
}

/* ---------------- Number ---------------- */
function matchNumber(
  cell: string,
  op: string,
  value: import("./dashboard-utils").FilterValue,
): boolean {
  const n = parseNumberLoose(cell);
  if (op === "בין" || op === "לא בין") {
    if (value.kind !== "range") return op === "לא בין";
    const lo = parseNumberLoose(value.from);
    const hi = parseNumberLoose(value.to);
    if (n == null || lo == null || hi == null) return op === "לא בין";
    const inside = n >= Math.min(lo, hi) && n <= Math.max(lo, hi);
    return op === "בין" ? inside : !inside;
  }
  const cmp = parseNumberLoose(value.kind === "single" ? value.v : "");
  if (n == null || cmp == null) return false;
  switch (op) {
    case "שווה ל":
      return n === cmp;
    case "לא שווה ל":
      return n !== cmp;
    case "גדול מ":
      return n > cmp;
    case "גדול או שווה ל":
      return n >= cmp;
    case "קטן מ":
      return n < cmp;
    case "קטן או שווה ל":
      return n <= cmp;
  }
  return false;
}

function parseNumberLoose(s: string): number | null {
  const t = String(s ?? "").replace(/[,\s₪]/g, "");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/* ---------------- Date ---------------- */
function matchDate(
  cellTrimmed: string,
  op: string,
  value: import("./dashboard-utils").FilterValue,
  cellRaw: string,
): boolean {
  // Cell text could be `YYYY-MM-DD`, `YYYY-MM-DDTHH:MM`, or a localised
  // string from `fmtDate`. We try ISO first, then fall back to Date.parse
  // for the localised form.
  const cellDay = toDayKey(cellTrimmed || cellRaw);

  // Dynamic-range ops first — they ignore `value` entirely.
  const today = startOfDay(new Date());
  const day = cellDay ? new Date(cellDay) : null;

  const range = dynamicDateRange(op, today);
  if (range) {
    if (!day) return false;
    return day >= range.from && day <= range.to;
  }
  if (op === "באיחור") {
    if (!day) return false;
    return day < today;
  }

  // Explicit-value ops.
  if (op === "בין" || op === "לא בין") {
    if (value.kind !== "range" || !day) return op === "לא בין";
    const lo = value.from ? new Date(value.from) : null;
    const hi = value.to ? new Date(value.to) : null;
    if (!lo || !hi) return op === "לא בין";
    const inside = day >= lo && day <= hi;
    return op === "בין" ? inside : !inside;
  }
  if (!day) return false;
  const ref = value.kind === "single" && value.v ? new Date(value.v) : null;
  if (!ref) return false;
  switch (op) {
    case "בתאריך":
      return sameDay(day, ref);
    case "לא בתאריך":
      return !sameDay(day, ref);
    case "לפני":
      return day < ref;
    case "אחרי":
      return day > ref;
    case "בתאריך או לפני":
      return day <= ref;
    case "בתאריך או אחרי":
      return day >= ref;
  }
  return false;
}

function toDayKey(raw: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  // ISO first.
  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  // DD/MM/YYYY (he-IL localised).
  const m2 = trimmed.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (m2) {
    const dd = m2[1].padStart(2, "0");
    const mm = m2[2].padStart(2, "0");
    return `${m2[3]}-${mm}-${dd}`;
  }
  // Fall back to Date.parse.
  const t = Date.parse(trimmed);
  if (Number.isNaN(t)) return null;
  const d = new Date(t);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function startOfDay(d: Date): Date {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  return out;
}

function startOfWeek(d: Date): Date {
  // Locale convention: Sunday as week start (Israel).
  const out = startOfDay(d);
  out.setDate(out.getDate() - out.getDay());
  return out;
}

function endOfWeek(d: Date): Date {
  const out = startOfWeek(d);
  out.setDate(out.getDate() + 6);
  return out;
}

function startOfMonth(d: Date): Date {
  const out = startOfDay(d);
  out.setDate(1);
  return out;
}

function endOfMonth(d: Date): Date {
  const out = startOfMonth(d);
  out.setMonth(out.getMonth() + 1);
  out.setDate(0);
  return out;
}

function addDays(d: Date, n: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + n);
  return out;
}

function dynamicDateRange(
  op: string,
  today: Date,
): { from: Date; to: Date } | null {
  switch (op) {
    case "היום":
    case "ליעד היום":
      return { from: today, to: today };
    case "אתמול":
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case "מחר":
      return { from: addDays(today, 1), to: addDays(today, 1) };
    case "השבוע":
    case "ליעד השבוע":
      return { from: startOfWeek(today), to: endOfWeek(today) };
    case "השבוע הבא":
      return {
        from: addDays(startOfWeek(today), 7),
        to: addDays(endOfWeek(today), 7),
      };
    case "השבוע שעבר":
      return {
        from: addDays(startOfWeek(today), -7),
        to: addDays(endOfWeek(today), -7),
      };
    case "החודש":
      return { from: startOfMonth(today), to: endOfMonth(today) };
    case "החודש הבא": {
      const next = new Date(today);
      next.setMonth(next.getMonth() + 1);
      return { from: startOfMonth(next), to: endOfMonth(next) };
    }
    case "החודש שעבר": {
      const prev = new Date(today);
      prev.setMonth(prev.getMonth() - 1);
      return { from: startOfMonth(prev), to: endOfMonth(prev) };
    }
    case "השנה": {
      const y = today.getFullYear();
      return { from: new Date(y, 0, 1), to: new Date(y, 11, 31) };
    }
    case "השנה שעברה": {
      const y = today.getFullYear() - 1;
      return { from: new Date(y, 0, 1), to: new Date(y, 11, 31) };
    }
  }
  return null;
}

/* ---------------- Dropdown ---------------- */
function matchDropdown(
  cell: string,
  op: string,
  value: import("./dashboard-utils").FilterValue,
): boolean {
  if (op === "אחד מהערכים" || op === "אף אחד מהערכים") {
    const list = value.kind === "many" ? value.v : [];
    if (list.length === 0) return op === "אף אחד מהערכים";
    const hit = list.includes(cell);
    return op === "אחד מהערכים" ? hit : !hit;
  }
  const needle = value.kind === "single" ? value.v : "";
  if (op === "הוא") return cell === needle;
  if (op === "אינו") return cell !== needle;
  return false;
}

/* ---------------- User ---------------- */
function matchUser(
  cell: string,
  op: string,
  value: import("./dashboard-utils").FilterValue,
  currentUser: string,
): boolean {
  if (op === "אני") return cell === currentUser;
  if (op === "לא אני") return cell !== currentUser;
  if (op === "אחד מהערכים" || op === "אף אחד מהערכים") {
    const list = value.kind === "many" ? value.v : [];
    if (list.length === 0) return op === "אף אחד מהערכים";
    const hit = list.includes(cell);
    return op === "אחד מהערכים" ? hit : !hit;
  }
  const needle = value.kind === "single" ? value.v : "";
  if (op === "הוא") return cell === needle;
  if (op === "אינו") return cell !== needle;
  return false;
}

/* ===========================================================================
 * Legacy export — kept so a few in-flight call sites still compile while the
 * other views migrate to `evaluateFilterTree`. Behaviour mirrors the old
 * "AND binds tighter than OR" semantics.
 * ========================================================================= */

export type FilterLogic = "AND" | "OR";

export type FilterConditionBase = {
  logic: FilterLogic;
};

export function evaluateFilterChain<T extends FilterConditionBase>(
  conditions: T[],
  matchOne: (condition: T) => boolean,
): boolean {
  if (conditions.length === 0) return true;
  const groups: T[][] = [[conditions[0]]];
  for (let i = 1; i < conditions.length; i++) {
    const f = conditions[i];
    if (f.logic === "OR") groups.push([f]);
    else groups[groups.length - 1].push(f);
  }
  return groups.some((group) => group.every((f) => matchOne(f)));
}
