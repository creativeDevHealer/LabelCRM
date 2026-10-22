/**
 * Recycle Bin ("סל מחזור") — shared, client-safe types and labels.
 *
 * Server logic lives in ./engine.ts (pure, client-injected) and ./server.ts
 * (resolves the request's Supabase clients). See the migration
 * 20261023120000_recycle_bin.sql for the design notes.
 */

import type { PermissionModule } from "@/lib/permissions/types";

export const RECYCLE_BIN_ENTITY_TYPES = [
  "contact",
  "pipeline_item",
  "task",
  "document",
  "calendar_event",
  "pipeline",
  "calendar",
] as const;

export type RecycleBinEntityType = (typeof RECYCLE_BIN_ENTITY_TYPES)[number];

export function isRecycleBinEntityType(v: unknown): v is RecycleBinEntityType {
  return (
    typeof v === "string" &&
    (RECYCLE_BIN_ENTITY_TYPES as readonly string[]).includes(v)
  );
}

/** Hebrew label for the bin's "type" column and filter. */
export const RECYCLE_BIN_TYPE_LABEL: Record<RecycleBinEntityType, string> = {
  contact: "איש קשר",
  pipeline_item: "פרויקט",
  task: "משימה",
  document: "מסמך",
  calendar_event: "אירוע ביומן",
  pipeline: "פייפליין",
  calendar: "יומן",
};

/** Role module whose 'edit' permission allows deleting — and therefore
 *  seeing, restoring and purging — that entity type. Mirrors the RLS policy
 *  on public.recycle_bin. */
export const RECYCLE_BIN_MODULE: Record<RecycleBinEntityType, PermissionModule> = {
  contact: "contacts",
  pipeline_item: "pipeline",
  task: "tasks",
  document: "documents",
  calendar_event: "calendar",
  pipeline: "pipeline",
  calendar: "calendar",
};

export const RECYCLE_BIN_RETENTION_DAYS = 30;

/** Toast button that restores the item(s) just deleted. */
export const MOVED_TO_BIN_UNDO_LABEL = "ביטול";

/** Hebrew noun per entity: singular with its article, plural count form, and
 *  grammatical gender (the verb agrees: נמחק / נמחקה). */
const ENTITY_NOUN: Record<
  RecycleBinEntityType,
  { one: string; many: (n: number) => string; feminine: boolean }
> = {
  contact: { one: "איש הקשר", many: (n) => `${n} אנשי קשר`, feminine: false },
  task: { one: "המשימה", many: (n) => `${n} משימות`, feminine: true },
  pipeline_item: { one: "הפרויקט", many: (n) => `${n} פרויקטים`, feminine: false },
  document: { one: "המסמך", many: (n) => `${n} מסמכים`, feminine: false },
  calendar_event: { one: "הפגישה", many: (n) => `${n} פגישות`, feminine: true },
  pipeline: { one: "הפייפליין", many: (n) => `${n} פייפליינים`, feminine: false },
  calendar: { one: "היומן", many: (n) => `${n} יומנים`, feminine: false },
};

function entityMessage(
  type: RecycleBinEntityType,
  count: number,
  verb: { m: string; f: string; plural: string },
): string {
  const noun = ENTITY_NOUN[type];
  return count > 1
    ? `${noun.many(count)} ${verb.plural} בהצלחה`
    : `${noun.one} ${noun.feminine ? verb.f : verb.m} בהצלחה`;
}

/** BUG-016 — toast after a delete: "איש הקשר נמחק בהצלחה", "3 משימות נמחקו בהצלחה".
 *  (The item is in the Recycle Bin; the toast's "ביטול" restores it.) */
export function deletedMessage(type: RecycleBinEntityType, count = 1): string {
  return entityMessage(type, count, { m: "נמחק", f: "נמחקה", plural: "נמחקו" });
}

/** BUG-016 — toast after a restore: "איש הקשר שוחזר בהצלחה". */
export function restoredMessage(type: RecycleBinEntityType, count = 1): string {
  return entityMessage(type, count, { m: "שוחזר", f: "שוחזרה", plural: "שוחזרו" });
}

/** BUG-016 — removing a connected Google calendar from Label (Google untouched). */
export const CALENDAR_REMOVED_MESSAGE = "היומן הוסר מ-Label בהצלחה";

export type RecycleBinItem = {
  id: string;
  entityType: RecycleBinEntityType;
  entityId: string;
  title: string;
  /** What was inside a deleted pipeline / calendar ("12 פרויקטים"). */
  details: string;
  deletedAt: string;
  purgeAfter: string;
  deletedByName: string;
};

/** Whole days left before the nightly purge removes the item (never < 0).
 *  Rounded UP: an item deleted a minute ago shows 30, and one that goes
 *  tonight still shows 1 rather than 0. */
export function daysRemaining(purgeAfter: string, now: number = Date.now()): number {
  const t = Date.parse(purgeAfter);
  if (Number.isNaN(t)) return 0;
  const ms = t - now;
  if (ms <= 0) return 0;
  return Math.ceil(ms / (24 * 60 * 60 * 1000));
}

/** Result of moving rows to the bin. `movedIds` are entity ids that are now
 *  gone from the live table; `binIds` restore them. `error` may be set
 *  together with a partial `movedIds`. */
export type RecycleBinMoveResult = {
  error?: string;
  movedIds: string[];
  binIds: string[];
};

export type RecycleBinRestoreResult = {
  error?: string;
  /** Bin ids that were restored (and removed from the bin). */
  restoredIds: string[];
  /** Entity ids that are live again. */
  restoredEntityIds: string[];
  /** Partial-restore notes ("…the linked contact no longer exists"). */
  warnings: string[];
};
