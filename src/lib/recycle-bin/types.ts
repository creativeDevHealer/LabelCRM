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

/** Toast text after a delete. */
export const MOVED_TO_BIN_MESSAGE = "הועבר לסל המחזור";
/** Toast button that restores the item(s) just deleted. */
export const MOVED_TO_BIN_UNDO_LABEL = "ביטול";

export function movedToBinMessage(count: number): string {
  return count > 1 ? `${count} פריטים הועברו לסל המחזור` : MOVED_TO_BIN_MESSAGE;
}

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
