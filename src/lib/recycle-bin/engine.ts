/**
 * Recycle Bin engine — snapshot-on-delete, restore with original ids, purge.
 *
 * Pure with respect to the request: every function takes the Supabase clients
 * it needs, so tests drive it with an in-memory database. ./server.ts wires
 * in the request's user client and the service-role client.
 *
 *   user  — the caller's RLS-bound client. Reads the live rows to delete (so a
 *           user can only snapshot what they may see), performs the actual
 *           DELETE (so RLS decides once more), and reads bin rows (the bin's
 *           SELECT policy is the restore / purge permission check).
 *   admin — service role. Reads cascaded children and nulled references
 *           across modules (a contact delete nulls tasks.linked_contact_id
 *           even for a user without task access), writes the bin, re-inserts
 *           on restore (original ids, original authors — the INSERT policies
 *           pin user_id to the caller), and removes storage on purge.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ENTITY_SPECS,
  RESTORE_ORDER,
  type ChildSpec,
  type FkSpec,
  type Row,
  type StorageObject,
} from "@/lib/recycle-bin/specs";
import {
  RECYCLE_BIN_MODULE,
  RECYCLE_BIN_TYPE_LABEL,
  isRecycleBinEntityType,
  type RecycleBinEntityType,
  type RecycleBinItem,
  type RecycleBinMoveResult,
} from "@/lib/recycle-bin/types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = SupabaseClient<any, any, any>;

export type EngineCtx = {
  user: Db;
  admin: Db;
  userId: string;
  actorName: string;
};

type PgError = { message: string; code?: string; details?: string | null };

export const BIN_DELETE_DENIED =
  "המחיקה נכשלה — ייתכן שאין לך הרשאה למחוק פריט זה";
export const BIN_RESTORE_DENIED =
  "הפריט לא נמצא בסל המחזור, או שאין לך הרשאה לשחזר אותו";

const ID_CHUNK = 100;
const PAGE = 1000;
const PAYLOAD_VERSION = 1;

/** A SET NULL reference onto a cascaded child row (a lead pointing at one of
 *  a deleted pipeline's projects): on restore, `table.column = value` again
 *  for `ids`. `of` is the child table `value` belongs to. */
export type BinLink = {
  table: string;
  column: string;
  of: string;
  value: string;
  ids: string[];
};

export type BinPayload = {
  v: number;
  row: Row;
  /** Every cascaded row, flat by table (nested levels included). */
  children: Record<string, Row[]>;
  /** SET NULL references onto the entity row itself: "table.column" → ids. */
  refs: Record<string, string[]>;
  /** SET NULL references onto cascaded child rows. */
  links?: BinLink[];
  meta: Record<string, unknown>;
};

type BinRow = {
  id: string;
  team_id: string;
  entity_type: string;
  entity_id: string;
  title: string;
  payload: BinPayload;
  storage_objects: StorageObject[] | null;
  deleted_by_name?: string;
  deleted_at?: string;
  purge_after?: string;
};

function chunks<T>(list: T[], size = ID_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function uniqueIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  return Array.from(
    new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0)),
  );
}

function newId(): string {
  return globalThis.crypto.randomUUID();
}

/** Every row of `table` whose `column` is in `ids`, paged past PostgREST's
 *  max_rows (a contact with 3,000 activities must not lose 2,000 of them). */
async function readAllIn(
  db: Db,
  table: string,
  column: string,
  ids: string[],
  columns = "*",
  tiebreak = "id",
): Promise<{ rows: Row[]; error: string | null }> {
  const rows: Row[] = [];
  for (const chunk of chunks(ids)) {
    let from = 0;
    for (;;) {
      const { data, error } = await db
        .from(table)
        .select(columns)
        .in(column, chunk)
        .order(column, { ascending: true })
        .order(tiebreak, { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) return { rows, error: (error as PgError).message };
      const page = (data ?? []) as unknown as Row[];
      if (page.length === 0) break;
      rows.push(...page);
      from += page.length;
    }
  }
  return { rows, error: null };
}

/** writable_team_ids(module) for the caller; null when it can't be resolved
 *  (the RLS-bound DELETE still has the final say). */
export async function writableTeamIds(
  user: Db,
  module: string,
): Promise<Set<string> | null> {
  try {
    const { data, error } = await user.rpc("writable_team_ids", {
      p_module: module,
    });
    if (error || !Array.isArray(data)) return null;
    const ids = (data as unknown[]).map((v) => {
      if (typeof v === "string") return v;
      if (v && typeof v === "object") {
        const first = Object.values(v as Record<string, unknown>)[0];
        return typeof first === "string" ? first : "";
      }
      return "";
    });
    return new Set(ids.filter(Boolean));
  } catch {
    return null;
  }
}

function groupBy(rows: Row[], column: string): Map<string, Row[]> {
  const map = new Map<string, Row[]>();
  for (const r of rows) {
    const k = r[column];
    if (typeof k !== "string") continue;
    const list = map.get(k) ?? [];
    list.push(r);
    map.set(k, list);
  }
  return map;
}

type Tree = {
  /** entity id → cascaded rows, flat by table. */
  children: Map<string, Record<string, Row[]>>;
  /** entity id → SET NULL references onto its cascaded rows. */
  links: Map<string, BinLink[]>;
};

/** Read `specs` (and their nested levels) under `parentIds`, filing every row
 *  under the top-level entity it belongs to (`ownerOf`: parent id → entity). */
async function collectTree(
  admin: Db,
  specs: ChildSpec[],
  parentIds: string[],
  ownerOf: Map<string, string>,
  out: Tree,
): Promise<string | null> {
  if (parentIds.length === 0) return null;
  for (const child of specs) {
    const { rows, error } = await readAllIn(
      admin,
      child.table,
      child.fk,
      parentIds,
      "*",
      child.key.split(",")[0],
    );
    if (error) return `${child.table}: ${error}`;
    const childOwner = new Map<string, string>();
    for (const r of rows) {
      const owner = ownerOf.get(r[child.fk] as string);
      if (!owner) continue;
      const rec = out.children.get(owner) ?? {};
      (rec[child.table] ??= []).push(r);
      out.children.set(owner, rec);
      if (typeof r.id === "string") childOwner.set(r.id, owner);
    }
    const ids = [...childOwner.keys()];
    if (ids.length === 0) continue;
    for (const ref of child.refs ?? []) {
      const res = await readAllIn(admin, ref.table, ref.column, ids, `id, ${ref.column}`);
      if (res.error) return `${ref.table}: ${res.error}`;
      for (const [value, list] of groupBy(res.rows, ref.column)) {
        const owner = childOwner.get(value);
        if (!owner) continue;
        const refIds = list.map((r) => r.id).filter((v): v is string => typeof v === "string");
        const arr = out.links.get(owner) ?? [];
        arr.push({ table: ref.table, column: ref.column, of: child.table, value, ids: refIds });
        out.links.set(owner, arr);
      }
    }
    if (child.children?.length) {
      const err = await collectTree(admin, child.children, ids, childOwner, out);
      if (err) return err;
    }
  }
  return null;
}

// ===========================================================================
// Delete → bin
// ===========================================================================

/**
 * Move live rows to the bin: snapshot (row + cascaded children + ids of rows
 * whose reference would be nulled), insert the snapshot, THEN delete. If the
 * snapshot can't be written nothing is deleted.
 *
 * `teamId` additionally pins the rows to one team (defense in depth for
 * callers that always act on the current team). `meta` is stored with each
 * snapshot for the restore path (e.g. calendar Google state).
 */
export async function moveRowsToBin(
  ctx: EngineCtx,
  entityType: RecycleBinEntityType,
  ids: string[],
  opts: { teamId?: string | null; meta?: Record<string, unknown> } = {},
): Promise<RecycleBinMoveResult> {
  const wanted = uniqueIds(ids);
  if (wanted.length === 0) return { movedIds: [], binIds: [] };
  const spec = ENTITY_SPECS[entityType];

  // 1. The live rows, as the caller can see them.
  const live: Row[] = [];
  for (const chunk of chunks(wanted)) {
    let q = ctx.user.from(spec.table).select("*").in("id", chunk);
    if (opts.teamId) q = q.eq("team_id", opts.teamId);
    const { data, error } = await q;
    if (error) {
      return {
        error: `המחיקה נכשלה: ${(error as PgError).message}`,
        movedIds: [],
        binIds: [],
      };
    }
    live.push(...((data ?? []) as Row[]));
  }

  // 2. Permission: the same rule as the DELETE policy, checked up front so a
  //    view-only user never gets a snapshot written for them.
  const writable = await writableTeamIds(ctx.user, RECYCLE_BIN_MODULE[entityType]);
  const allowed = live.filter(
    (r) =>
      typeof r.id === "string" &&
      typeof r.team_id === "string" &&
      (!writable || writable.has(r.team_id as string)),
  );
  if (allowed.length === 0) {
    return { error: BIN_DELETE_DENIED, movedIds: [], binIds: [] };
  }
  const allowedIds = allowed.map((r) => r.id as string);

  // 3. Everything the delete takes with it — every cascade level (a
  //    pipeline → its projects → their timelines and attachments) and the
  //    SET NULL references onto any of those rows.
  const tree: Tree = { children: new Map(), links: new Map() };
  const treeError = await collectTree(
    ctx.admin,
    spec.children,
    allowedIds,
    new Map(allowedIds.map((id) => [id, id])),
    tree,
  );
  if (treeError) {
    return {
      error: `המחיקה בוטלה — לא ניתן היה לגבות את הנתונים (${treeError})`,
      movedIds: [],
      binIds: [],
    };
  }
  const refsByKey: Record<string, Map<string, Row[]>> = {};
  for (const ref of spec.refs) {
    const { rows, error } = await readAllIn(
      ctx.admin,
      ref.table,
      ref.column,
      allowedIds,
      `id, ${ref.column}`,
    );
    if (error) {
      return {
        error: `המחיקה בוטלה — לא ניתן היה לגבות את הקישורים (${ref.table}): ${error}`,
        movedIds: [],
        binIds: [],
      };
    }
    refsByKey[`${ref.table}.${ref.column}`] = groupBy(rows, ref.column);
  }

  // 4. Snapshot rows.
  const binRows = allowed.map((row) => {
    const id = row.id as string;
    const children = tree.children.get(id) ?? {};
    const refs: Record<string, string[]> = {};
    for (const [key, map] of Object.entries(refsByKey)) {
      const list = (map.get(id) ?? [])
        .map((r) => r.id)
        .filter((v): v is string => typeof v === "string");
      if (list.length > 0) refs[key] = list;
    }
    const links = tree.links.get(id) ?? [];
    const payload: BinPayload = {
      v: PAYLOAD_VERSION,
      row,
      children,
      refs,
      ...(links.length > 0 ? { links } : {}),
      meta: opts.meta ?? {},
    };
    const details = spec.details?.(row, children) ?? "";
    return {
      id: newId(),
      team_id: row.team_id as string,
      entity_type: entityType,
      entity_id: id,
      title: spec.title(row).slice(0, 500),
      // Only containers carry `details` (20261024120000), so plain entity
      // deletes don't depend on that column.
      ...(details ? { details: details.slice(0, 200) } : {}),
      payload,
      storage_objects: spec.storage(row, children),
      deleted_by: ctx.userId,
      deleted_by_name: ctx.actorName.slice(0, 200),
    };
  });

  const inserted: string[] = [];
  for (const chunk of chunks(binRows, 50)) {
    const { error } = await ctx.admin.from("recycle_bin").insert(chunk);
    if (error) {
      // Nothing has been deleted yet — undo the partial snapshot and stop.
      if (inserted.length > 0) {
        await ctx.admin.from("recycle_bin").delete().in("id", inserted);
      }
      return {
        error: `המחיקה בוטלה — לא ניתן היה להעביר לסל המחזור: ${(error as PgError).message}`,
        movedIds: [],
        binIds: [],
      };
    }
    inserted.push(...chunk.map((b) => b.id));
  }

  // 5. The real delete, through RLS.
  const deleted = new Set<string>();
  let deleteError: string | null = null;
  for (const chunk of chunks(allowedIds)) {
    const { data, error } = await ctx.user
      .from(spec.table)
      .delete()
      .in("id", chunk)
      .select("id");
    if (error) {
      deleteError = (error as PgError).message;
      break;
    }
    for (const r of (data ?? []) as Row[]) {
      if (typeof r.id === "string") deleted.add(r.id);
    }
  }

  // 6. Snapshots of rows that were NOT deleted must not linger in the bin
  //    (restoring them would collide with the live row).
  const orphanBinIds = binRows
    .filter((b) => !deleted.has(b.entity_id))
    .map((b) => b.id);
  for (const chunk of chunks(orphanBinIds)) {
    await ctx.admin.from("recycle_bin").delete().in("id", chunk);
  }

  const movedIds = allowedIds.filter((id) => deleted.has(id));
  const binIds = binRows.filter((b) => deleted.has(b.entity_id)).map((b) => b.id);
  if (movedIds.length < wanted.length) {
    return {
      error: deleteError ? `המחיקה נכשלה: ${deleteError}` : BIN_DELETE_DENIED,
      movedIds,
      binIds,
    };
  }
  return { movedIds, binIds };
}

// ===========================================================================
// Restore
// ===========================================================================

export type RestoredItem = {
  binId: string;
  entityType: RecycleBinEntityType;
  entityId: string;
  /** The row as re-inserted. */
  row: Row;
  /** The row as it was when deleted (before any restore repair). */
  originalRow: Row;
  /** Cascaded rows as re-inserted (a restored calendar's events). */
  children: Record<string, Row[]>;
  meta: Record<string, unknown>;
};

export type RestoreOutcome = {
  restored: RestoredItem[];
  /** Bin ids that could not be restored, with the reason. */
  failed: { binId: string; title: string; error: string }[];
  warnings: string[];
  /** Requested ids the caller cannot see (missing, or no permission). */
  denied: string[];
};

function isUniqueViolation(e: PgError | null | undefined): boolean {
  return !!e && (e.code === "23505" || /duplicate key/i.test(e.message));
}

function isFkViolation(e: PgError | null | undefined, column?: string): boolean {
  if (!e) return false;
  const fk = e.code === "23503" || /foreign key/i.test(e.message);
  if (!fk || !column) return fk;
  return `${e.message} ${e.details ?? ""}`.includes(column);
}

async function existingIds(db: Db, table: string, ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const unique = uniqueIds(ids);
  for (const chunk of chunks(unique)) {
    const { data } = await db.from(table).select("id").in("id", chunk);
    for (const r of (data ?? []) as Row[]) {
      if (typeof r.id === "string") out.add(r.id);
    }
  }
  return out;
}

/** Rows whose author (user_id) no longer exists are handed to the restorer —
 *  otherwise auth.users' FK refuses the whole insert. */
async function remapMissingUsers(ctx: EngineCtx, rows: Row[]): Promise<Row[]> {
  const authors = uniqueIds(rows.map((r) => r.user_id));
  const missing = new Set<string>();
  for (const id of authors) {
    if (id === ctx.userId) continue;
    try {
      const { data, error } = await ctx.admin.auth.admin.getUserById(id);
      if (error || !data?.user) missing.add(id);
    } catch {
      missing.add(id);
    }
  }
  if (missing.size === 0) return rows;
  return rows.map((r) =>
    typeof r.user_id === "string" && missing.has(r.user_id)
      ? { ...r, user_id: ctx.userId }
      : r,
  );
}

/** Columns Postgres computes itself (`generated always … stored`). The snapshot
 *  is `select *`, so it carries their values — and Postgres refuses an insert
 *  that writes one ("cannot insert a non-DEFAULT value into column …").
 *  BUG-015: every contact restore failed on `phone_normalised` this way. */
const GENERATED_COLUMNS: Record<string, readonly string[]> = {
  contacts: ["phone_normalised"],
};

function withoutColumns(rows: Row[], columns: Iterable<string>): Row[] {
  const drop = new Set(columns);
  if (drop.size === 0) return rows;
  return rows.map((r) => {
    const copy: Row = { ...r };
    for (const c of drop) delete copy[c];
    return copy;
  });
}

/** The generated column Postgres refused, if that is what this error is —
 *  the safety net for a generated column added after this list was written. */
export function generatedColumnInError(error: PgError): string | null {
  const m = /cannot insert a non-DEFAULT value into column "([^"]+)"/i.exec(
    error.message ?? "",
  );
  return m ? m[1] : null;
}

async function insertWithAuthorRepair(
  ctx: EngineCtx,
  table: string,
  rows: Row[],
  conflictKey?: string,
): Promise<PgError | null> {
  let attempt = withoutColumns(rows, GENERATED_COLUMNS[table] ?? []);
  let authorsRepaired = false;
  const stripped = new Set<string>();
  // One repair per distinct problem: missing authors once, and each refused
  // generated column once. Bounded so a persistent error can't loop.
  for (let i = 0; i < 6; i++) {
    const q = conflictKey
      ? ctx.admin
          .from(table)
          .upsert(attempt, { onConflict: conflictKey, ignoreDuplicates: true })
      : ctx.admin.from(table).insert(attempt);
    const { error } = await q;
    if (!error) return null;
    const generated = generatedColumnInError(error as PgError);
    if (generated && !stripped.has(generated)) {
      stripped.add(generated);
      console.warn(`[recycle-bin] ${table}.${generated} is generated — add it to GENERATED_COLUMNS`);
      attempt = withoutColumns(attempt, [generated]);
      continue;
    }
    if (!authorsRepaired && isFkViolation(error as PgError, "user_id")) {
      authorsRepaired = true;
      attempt = await remapMissingUsers(ctx, attempt);
      continue;
    }
    return error as PgError;
  }
  return null;
}

async function nextFreeDocNumber(admin: Db, teamId: string): Promise<string> {
  const { data } = await admin
    .from("documents")
    .select("doc_number")
    .eq("team_id", teamId);
  let max = 0;
  for (const r of (data ?? []) as Row[]) {
    const m = /(\d+)\s*$/.exec(String(r.doc_number ?? ""));
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `חתימה-${String(max + 1).padStart(3, "0")}`;
}

function parsePayload(bin: BinRow): BinPayload | null {
  const p = bin.payload as Partial<BinPayload> | null;
  if (!p || typeof p !== "object" || !p.row || typeof p.row !== "object") return null;
  return {
    v: typeof p.v === "number" ? p.v : PAYLOAD_VERSION,
    row: p.row as Row,
    children: (p.children && typeof p.children === "object" ? p.children : {}) as Record<string, Row[]>,
    refs: (p.refs && typeof p.refs === "object" ? p.refs : {}) as Record<string, string[]>,
    links: Array.isArray(p.links) ? (p.links as BinLink[]) : [],
    meta: (p.meta && typeof p.meta === "object" ? p.meta : {}) as Record<string, unknown>,
  };
}

/** Whether `entityId` sits in the bin as `type` (so the user can be told to
 *  restore it first rather than "it's gone"). */
async function isBinned(admin: Db, type: RecycleBinEntityType, entityId: string): Promise<boolean> {
  const { data } = await admin
    .from("recycle_bin")
    .select("id")
    .eq("entity_type", type)
    .eq("entity_id", entityId)
    .limit(1);
  return ((data ?? []) as Row[]).length > 0;
}

/** Child specs in insert order: every parent level before the levels under
 *  it, each paired with the table its `fk` points at. */
function flattenChildren(
  specs: ChildSpec[],
  parentTable: string,
): { spec: ChildSpec; parentTable: string }[] {
  const out: { spec: ChildSpec; parentTable: string }[] = [];
  for (const spec of specs) out.push({ spec, parentTable });
  for (const spec of specs) {
    if (spec.children?.length) out.push(...flattenChildren(spec.children, spec.table));
  }
  return out;
}

/** Clear nullable references whose target is gone; returns how many rows
 *  were touched per FK. */
async function clearMissingRefs(
  admin: Db,
  rows: Row[],
  fks: FkSpec[],
): Promise<{ fk: FkSpec; count: number }[]> {
  const out: { fk: FkSpec; count: number }[] = [];
  for (const fk of fks) {
    const values = uniqueIds(rows.map((r) => r[fk.column]));
    if (values.length === 0) continue;
    const have = await existingIds(admin, fk.table, values);
    let count = 0;
    for (const r of rows) {
      const v = r[fk.column];
      if (typeof v === "string" && v && !have.has(v)) {
        r[fk.column] = null;
        count++;
      }
    }
    if (count > 0) out.push({ fk, count });
  }
  return out;
}

/** The origin triggers (20261002120000) re-classify rows on INSERT: an event
 *  with source = 'google' / a calendar with an external id becomes "from
 *  Google" — which would let a later Google disconnect delete a Label
 *  meeting. Updates don't fire them, so put the snapshot's origin back. */
async function repairOrigin(admin: Db, table: string, rows: Row[]): Promise<void> {
  if (table !== "calendar_events" && table !== "calendars") return;
  const ids = rows
    .filter((r) => {
      if (typeof r.origin !== "string" || r.origin === "google") return false;
      return table === "calendar_events"
        ? r.source === "google"
        : r.external_calendar_id !== null && r.external_calendar_id !== undefined;
    })
    .map((r) => r.id as string);
  for (const chunk of chunks(ids)) {
    await admin.from(table).update({ origin: "crm" }).in("id", chunk);
  }
}

/** Insert child rows; when a batch is refused (a unique key taken since —
 *  e.g. the Google sync re-imported an event), fall back to row by row and
 *  return the ids that could not come back. */
async function insertChildren(
  ctx: EngineCtx,
  table: string,
  rows: Row[],
  key: string,
): Promise<{ failed: Set<string>; error: PgError | null }> {
  const failed = new Set<string>();
  let lastError: PgError | null = null;
  for (const chunk of chunks(rows, 500)) {
    const err = await insertWithAuthorRepair(ctx, table, chunk, key);
    if (!err) continue;
    for (const r of chunk) {
      const one = await insertWithAuthorRepair(ctx, table, [r], key);
      if (one) {
        lastError = one;
        failed.add(rowKey(r, key));
      }
    }
  }
  return { failed, error: lastError };
}

function rowKey(r: Row, key: string): string {
  return key
    .split(",")
    .map((k) => String(r[k.trim()] ?? ""))
    .join(":");
}

/**
 * Restore one bin row. Pushes to `out.failed` when the entity can't
 * come back; on success the bin row is removed.
 */
async function restoreOne(
  ctx: EngineCtx,
  bin: BinRow,
  out: RestoreOutcome,
): Promise<void> {
  const title = bin.title || RECYCLE_BIN_TYPE_LABEL[bin.entity_type as RecycleBinEntityType];
  const fail = (error: string): void => {
    out.failed.push({ binId: bin.id, title, error });
  };
  if (!isRecycleBinEntityType(bin.entity_type)) return fail("סוג פריט לא מוכר");
  const entityType = bin.entity_type;
  const spec = ENTITY_SPECS[entityType];
  const payload = parsePayload(bin);
  // The snapshot must describe exactly the entity and team the bin row is
  // filed under — never write a row into another team.
  if (
    !payload ||
    payload.row.id !== bin.entity_id ||
    payload.row.team_id !== bin.team_id
  ) {
    return fail("נתוני הגיבוי פגומים");
  }

  const warnings: string[] = [];
  const row: Row = { ...payload.row };

  // References the entity holds that may have gone while it sat in the bin.
  for (const fk of spec.fks) {
    const value = row[fk.column];
    if (typeof value !== "string" || !value) continue;
    const exists = await existingIds(ctx.admin, fk.table, [value]);
    if (exists.has(value)) continue;
    if (fk.mode === "fail") {
      if (fk.binType && fk.binMessage && (await isBinned(ctx.admin, fk.binType, value))) {
        return fail(fk.binMessage);
      }
      return fail(fk.message);
    }
    row[fk.column] = null;
    warnings.push(`${title}: ${fk.message}`);
  }

  if (entityType === "calendar_event") {
    const calId = typeof row.calendar_id === "string" ? row.calendar_id : "";
    const exists = calId
      ? await existingIds(ctx.admin, "calendars", [calId])
      : new Set<string>();
    if (!exists.has(calId)) {
      if (calId && (await isBinned(ctx.admin, "calendar", calId))) {
        return fail(
          "היומן שאליו שייך האירוע נמצא בסל המחזור — יש לשחזר קודם את היומן, ואז את האירוע",
        );
      }
      const { data } = await ctx.admin
        .from("calendars")
        .select("id")
        .eq("team_id", bin.team_id)
        .order("position", { ascending: true })
        .order("created_at", { ascending: true })
        .limit(1);
      const fallback = ((data ?? []) as Row[])[0]?.id;
      if (typeof fallback !== "string") {
        return fail("היומן של האירוע נמחק ואין יומן אחר לשחזר אליו");
      }
      row.calendar_id = fallback;
      warnings.push(`${title}: היומן המקורי נמחק — האירוע שוחזר ליומן אחר`);
    }
    // The Google copy was deleted along with the event, so its id is dead.
    // The row comes back as a Label event; the server layer re-creates it in
    // Google (new Google id) when the restorer is still connected.
    if (payload.meta.googleDeleted === true && row.external_id) {
      row.external_id = null;
      row.source = "local";
      row.source_calendar_id = null;
    }
  }

  // The entity itself, under its original id.
  let insertError = await insertWithAuthorRepair(ctx, spec.table, [row]);
  const errText = () => `${insertError?.message ?? ""} ${insertError?.details ?? ""}`;
  if (
    insertError &&
    entityType === "document" &&
    isUniqueViolation(insertError) &&
    /doc_number/.test(errText())
  ) {
    // The number was handed to a newer document meanwhile.
    row.doc_number = await nextFreeDocNumber(ctx.admin, bin.team_id);
    warnings.push(`${title}: מספר המסמך כבר היה בשימוש — המסמך שוחזר כ-${row.doc_number}`);
    insertError = await insertWithAuthorRepair(ctx, spec.table, [row]);
  }
  if (
    insertError &&
    entityType === "calendar" &&
    isUniqueViolation(insertError) &&
    /external/.test(errText()) &&
    row.external_calendar_id
  ) {
    // The Google sync re-created its mirror of this Google calendar while it
    // sat in the bin; the restored one comes back as a Label calendar.
    row.external_calendar_id = null;
    warnings.push(`${title}: היומן כבר סונכרן מחדש מ-Google — שוחזר כיומן של Label`);
    insertError = await insertWithAuthorRepair(ctx, spec.table, [row]);
  }
  if (insertError) {
    if (isUniqueViolation(insertError)) {
      const live = await existingIds(ctx.admin, spec.table, [bin.entity_id]);
      const resynced = entityType === "calendar_event" && /external/.test(errText());
      if (live.has(bin.entity_id) || resynced) {
        // Already back (restored twice, or the Google sync re-imported the
        // event) — the bin entry is stale.
        await ctx.admin.from("recycle_bin").delete().eq("id", bin.id);
        out.warnings.push(
          resynced
            ? `${title}: האירוע כבר קיים ביומן (סונכרן מחדש מ-Google)`
            : `${title}: הפריט כבר קיים במערכת`,
        );
        return;
      }
    }
    return fail(`השחזור נכשל: ${insertError.message}`);
  }
  await repairOrigin(ctx.admin, spec.table, [row]);

  // Cascaded rows, under their original ids — level by level, each only under
  // parents that actually came back.
  const flat = flattenChildren(spec.children, spec.table);
  const restoredIds = new Map<string, Set<string>>([
    [spec.table, new Set([bin.entity_id])],
  ]);
  const restoredChildren: Record<string, Row[]> = {};
  for (const { spec: child, parentTable } of flat) {
    const parents = restoredIds.get(parentTable) ?? new Set<string>();
    let rows = (payload.children[child.table] ?? [])
      .filter(
        (c) =>
          !!c &&
          typeof c === "object" &&
          parents.has(c[child.fk] as string) &&
          (c.team_id === undefined || c.team_id === null || c.team_id === bin.team_id),
      )
      .map((c) => ({ ...c }));
    for (const req of child.requires ?? []) {
      const have = await existingIds(
        ctx.admin,
        req.table,
        rows.map((c) => c[req.column] as string),
      );
      const kept = rows.filter((c) => have.has(c[req.column] as string));
      if (kept.length < rows.length) warnings.push(`${title}: ${req.message}`);
      rows = kept;
    }
    for (const { fk, count } of await clearMissingRefs(ctx.admin, rows, child.fks ?? [])) {
      warnings.push(`${title}: ${fk.message}${count > 1 ? ` (${count})` : ""}`);
    }
    if (rows.length === 0) continue;
    const { failed, error } = await insertChildren(ctx, child.table, rows, child.key);
    if (failed.size > 0) {
      const resynced =
        child.table === "calendar_events" &&
        isUniqueViolation(error) &&
        /external/.test(`${error?.message ?? ""} ${error?.details ?? ""}`);
      warnings.push(
        resynced
          ? `${title}: ${failed.size === 1 ? "אירוע אחד כבר קיים" : `${failed.size} אירועים כבר קיימים`} ביומן (סונכרנו מחדש מ-Google) ולא שוחזרו שוב`
          : `${title}: ${failed.size} מהרשומות המקושרות לא שוחזרו${error ? ` (${error.message})` : ""}`,
      );
    }
    const back = rows.filter((r) => !failed.has(rowKey(r, child.key)));
    await repairOrigin(ctx.admin, child.table, back);
    restoredChildren[child.table] = back;
    restoredIds.set(
      child.table,
      new Set(back.map((r) => r.id).filter((v): v is string => typeof v === "string")),
    );
  }

  // References that ON DELETE SET NULL blanked — re-attached only where the
  // referencing row still exists and was not re-linked to something else.
  let relinkFailed = false;
  const relink = async (table: string, column: string, value: string, ids: string[]) => {
    for (const chunk of chunks(uniqueIds(ids))) {
      const { error } = await ctx.admin
        .from(table)
        .update({ [column]: value })
        .in("id", chunk)
        .is(column, null);
      if (error) {
        relinkFailed = true;
        return;
      }
    }
  };
  for (const [key, ids] of Object.entries(payload.refs)) {
    const [table, column] = key.split(".");
    if (!spec.refs.some((r) => r.table === table && r.column === column)) continue;
    if (Array.isArray(ids) && ids.length > 0) await relink(table, column, bin.entity_id, ids);
  }
  const allowedLinks = new Set<string>();
  for (const { spec: child } of flat) {
    for (const r of child.refs ?? []) allowedLinks.add(`${child.table}|${r.table}.${r.column}`);
  }
  for (const link of payload.links ?? []) {
    if (!allowedLinks.has(`${link.of}|${link.table}.${link.column}`)) continue;
    if (!restoredIds.get(link.of)?.has(link.value)) continue;
    if (Array.isArray(link.ids) && link.ids.length > 0) {
      await relink(link.table, link.column, link.value, link.ids);
    }
  }
  if (relinkFailed) warnings.push(`${title}: חלק מהקישורים לא שוחזרו`);

  const { error: binDelError } = await ctx.admin
    .from("recycle_bin")
    .delete()
    .eq("id", bin.id);
  if (binDelError) {
    // The entity IS back; a stale bin row would only fail a second restore
    // with "already exists" (handled above) — report, don't fail.
    warnings.push(`${title}: הפריט שוחזר אך לא הוסר מסל המחזור`);
  }

  out.warnings.push(...warnings);
  out.restored.push({
    binId: bin.id,
    entityType,
    entityId: bin.entity_id,
    row,
    originalRow: payload.row,
    children: restoredChildren,
    meta: payload.meta,
  });
}

/** Bin rows the caller may act on — the bin's SELECT policy is the
 *  permission check, re-confirmed against writable_team_ids. */
async function readPermittedBinRows(
  user: Db,
  binIds: string[],
): Promise<BinRow[]> {
  const rows: BinRow[] = [];
  for (const chunk of chunks(binIds)) {
    const { data } = await user.from("recycle_bin").select("*").in("id", chunk);
    rows.push(...((data ?? []) as BinRow[]));
  }
  const byModule = new Map<string, Set<string> | null>();
  const out: BinRow[] = [];
  for (const r of rows) {
    if (!isRecycleBinEntityType(r.entity_type)) continue;
    const mod = RECYCLE_BIN_MODULE[r.entity_type];
    if (!byModule.has(mod)) byModule.set(mod, await writableTeamIds(user, mod));
    const writable = byModule.get(mod);
    if (writable && !writable.has(r.team_id)) continue;
    out.push(r);
  }
  return out;
}

/** Restore bin rows. Restoring is not creating: no plan-quota gate. */
export async function restoreBinRows(
  ctx: EngineCtx,
  binIds: string[],
): Promise<RestoreOutcome> {
  const wanted = uniqueIds(binIds);
  const out: RestoreOutcome = { restored: [], failed: [], warnings: [], denied: [] };
  if (wanted.length === 0) return out;
  const rows = await readPermittedBinRows(ctx.user, wanted);
  const seen = new Set(rows.map((r) => r.id));
  out.denied = wanted.filter((id) => !seen.has(id));
  rows.sort(
    (a, b) =>
      RESTORE_ORDER.indexOf(a.entity_type as RecycleBinEntityType) -
        RESTORE_ORDER.indexOf(b.entity_type as RecycleBinEntityType) ||
      String(a.deleted_at ?? "").localeCompare(String(b.deleted_at ?? "")),
  );
  for (const bin of rows) {
    try {
      await restoreOne(ctx, bin, out);
    } catch (e) {
      out.failed.push({
        binId: bin.id,
        title: bin.title,
        error: e instanceof Error ? e.message : "השחזור נכשל",
      });
    }
  }
  return out;
}

// ===========================================================================
// Purge
// ===========================================================================

type PurgeRow = { id: string; team_id: string; storage_objects: StorageObject[] | null };

export type PurgeOutcome = {
  purgedIds: string[];
  storageRemoved: number;
  errors: string[];
};

function objectKey(bucket: string, path: string) {
  return `${bucket}\u0000${path}`;
}

/** Objects still needed by something that is not being purged: a live row,
 *  or another bin entry (e.g. a duplicated document sharing the PDF). */
async function protectedObjects(
  admin: Db,
  candidates: Map<string, { bucket: string; path: string; url?: string }>,
  purging: Set<string>,
  teamIds: string[],
): Promise<Set<string>> {
  const keep = new Set<string>();
  const byBucket = new Map<string, { path: string; url?: string }[]>();
  for (const o of candidates.values()) {
    const list = byBucket.get(o.bucket) ?? [];
    list.push(o);
    byBucket.set(o.bucket, list);
  }

  const live: { bucket: string; table: string; column: string; useUrl?: boolean }[] = [
    { bucket: "documents", table: "documents", column: "pdf_path" },
    { bucket: "contact-documents", table: "contact_documents", column: "file_path" },
    { bucket: "pipeline-attachments", table: "pipeline_item_attachments", column: "url", useUrl: true },
  ];
  for (const ref of live) {
    const objs = byBucket.get(ref.bucket) ?? [];
    const values = uniqueIds(objs.map((o) => (ref.useUrl ? o.url : o.path)));
    if (values.length === 0) continue;
    const { rows } = await readAllIn(admin, ref.table, ref.column, values, `id, ${ref.column}`);
    const used = new Set(rows.map((r) => r[ref.column]));
    for (const o of objs) {
      if (used.has(ref.useUrl ? o.url : o.path)) keep.add(objectKey(ref.bucket, o.path));
    }
  }

  if (teamIds.length > 0) {
    const { rows } = await readAllIn(admin, "recycle_bin", "team_id", teamIds, "id, storage_objects");
    for (const r of rows) {
      if (purging.has(r.id as string)) continue;
      for (const o of (r.storage_objects ?? []) as StorageObject[]) {
        if (o?.bucket && o.path) keep.add(objectKey(o.bucket, o.path));
        if (o?.bucket && o.prefix) {
          for (const c of candidates.values()) {
            if (c.bucket === o.bucket && c.path.startsWith(`${o.prefix}/`)) {
              keep.add(objectKey(c.bucket, c.path));
            }
          }
        }
      }
    }
  }
  return keep;
}

/** Permanently remove bin rows and the storage objects only they owned. */
export async function purgeBinRows(admin: Db, rows: PurgeRow[]): Promise<PurgeOutcome> {
  const out: PurgeOutcome = { purgedIds: [], storageRemoved: 0, errors: [] };
  if (rows.length === 0) return out;

  const candidates = new Map<string, { bucket: string; path: string; url?: string }>();
  for (const r of rows) {
    for (const o of (r.storage_objects ?? []) as StorageObject[]) {
      if (!o || typeof o.bucket !== "string") continue;
      if (typeof o.path === "string" && o.path) {
        candidates.set(objectKey(o.bucket, o.path), { bucket: o.bucket, path: o.path, url: o.url });
      }
      if (typeof o.prefix === "string" && o.prefix) {
        try {
          const { data } = await admin.storage.from(o.bucket).list(o.prefix, { limit: 1000 });
          for (const f of data ?? []) {
            // Folders come back with a null id.
            if (!f?.name || (f as { id?: string | null }).id === null) continue;
            const path = `${o.prefix}/${f.name}`;
            candidates.set(objectKey(o.bucket, path), { bucket: o.bucket, path });
          }
        } catch (e) {
          out.errors.push(`list ${o.bucket}/${o.prefix}: ${String(e)}`);
        }
      }
    }
  }

  const purging = new Set(rows.map((r) => r.id));
  if (candidates.size > 0) {
    const keep = await protectedObjects(
      admin,
      candidates,
      purging,
      uniqueIds(rows.map((r) => r.team_id)),
    );
    const byBucket = new Map<string, string[]>();
    for (const [key, o] of candidates) {
      if (keep.has(key)) continue;
      const list = byBucket.get(o.bucket) ?? [];
      list.push(o.path);
      byBucket.set(o.bucket, list);
    }
    for (const [bucket, paths] of byBucket) {
      for (const chunk of chunks(paths)) {
        const { error } = await admin.storage.from(bucket).remove(chunk);
        if (error) out.errors.push(`remove ${bucket}: ${error.message}`);
        else out.storageRemoved += chunk.length;
      }
    }
  }

  // Storage failures leave orphaned files at worst (no data a user can
  // restore depends on them any more), so the bin rows go regardless.
  for (const chunk of chunks(rows.map((r) => r.id))) {
    const { error } = await admin.from("recycle_bin").delete().in("id", chunk);
    if (error) out.errors.push(`delete bin rows: ${error.message}`);
    else out.purgedIds.push(...chunk);
  }
  return out;
}

/** Manual "מחיקה לצמיתות": only rows the caller may see (= may delete). */
export async function purgePermittedBinRows(
  ctx: Pick<EngineCtx, "user" | "admin">,
  binIds: string[],
): Promise<PurgeOutcome & { denied: string[] }> {
  const wanted = uniqueIds(binIds);
  if (wanted.length === 0) return { purgedIds: [], storageRemoved: 0, errors: [], denied: [] };
  const rows = await readPermittedBinRows(ctx.user, wanted);
  const seen = new Set(rows.map((r) => r.id));
  const res = await purgeBinRows(ctx.admin, rows);
  return { ...res, denied: wanted.filter((id) => !seen.has(id)) };
}

/** The nightly sweep: every bin row past its purge_after. */
export async function purgeExpiredBinRows(
  admin: Db,
  now: Date = new Date(),
  opts: { batchSize?: number; maxBatches?: number } = {},
): Promise<PurgeOutcome> {
  const batchSize = opts.batchSize ?? 200;
  const maxBatches = opts.maxBatches ?? 25;
  const total: PurgeOutcome = { purgedIds: [], storageRemoved: 0, errors: [] };
  for (let i = 0; i < maxBatches; i++) {
    const { data, error } = await admin
      .from("recycle_bin")
      .select("id, team_id, storage_objects")
      .lte("purge_after", now.toISOString())
      .order("purge_after", { ascending: true })
      .limit(batchSize);
    if (error) {
      total.errors.push(`select expired: ${(error as PgError).message}`);
      break;
    }
    const rows = (data ?? []) as PurgeRow[];
    if (rows.length === 0) break;
    const res = await purgeBinRows(admin, rows);
    total.purgedIds.push(...res.purgedIds);
    total.storageRemoved += res.storageRemoved;
    total.errors.push(...res.errors);
    // No progress (deletes failing) — stop instead of spinning on the same rows.
    if (res.purgedIds.length === 0 || rows.length < batchSize) break;
  }
  return total;
}

// ===========================================================================
// Listing
// ===========================================================================

export async function listBinRows(user: Db, teamId: string): Promise<RecycleBinItem[]> {
  const out: RecycleBinItem[] = [];
  let from = 0;
  // `details` arrives with 20261024120000; until then list without it.
  let withDetails = true;
  for (let i = 0; i < 21; i++) {
    const { data, error } = await user
      .from("recycle_bin")
      .select(
        `id, entity_type, entity_id, title, ${withDetails ? "details, " : ""}deleted_by_name, deleted_at, purge_after`,
      )
      .eq("team_id", teamId)
      .order("deleted_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error && withDetails && /details/.test((error as PgError).message)) {
      withDetails = false;
      continue;
    }
    if (error) break;
    const page = (data ?? []) as unknown as Row[];
    if (page.length === 0) break;
    for (const r of page) {
      if (!isRecycleBinEntityType(r.entity_type)) continue;
      out.push({
        id: String(r.id),
        entityType: r.entity_type,
        entityId: String(r.entity_id),
        title: String(r.title ?? ""),
        details: String(r.details ?? ""),
        deletedAt: String(r.deleted_at ?? ""),
        purgeAfter: String(r.purge_after ?? ""),
        deletedByName: String(r.deleted_by_name ?? ""),
      });
    }
    from += page.length;
  }
  return out;
}
