/**
 * Recycle Bin — request wiring for ./engine.ts. Server-only.
 *
 * Every entity DAL delete (contacts, pipeline items, tasks, documents,
 * calendar events) goes through `moveToRecycleBin`, so the UI, the AI
 * assistant tools and any future caller all get the same "delete = move to
 * the bin" behaviour.
 */

import { createClient } from "@/lib/supabase/server";
import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { getCurrentActor } from "@/lib/db/current-actor";
import { getCurrentTeamId } from "@/lib/db/teams";
import {
  listBinRows,
  moveRowsToBin,
  purgePermittedBinRows,
  restoreBinRows,
  type Db,
  type EngineCtx,
  type RestoreOutcome,
} from "@/lib/recycle-bin/engine";
import type {
  RecycleBinEntityType,
  RecycleBinItem,
  RecycleBinMoveResult,
} from "@/lib/recycle-bin/types";

export const BIN_UNAVAILABLE =
  "סל המחזור אינו זמין כרגע (חסרה הגדרת שרת), ולכן המחיקה בוטלה";

async function engineCtx(): Promise<EngineCtx | { error: string }> {
  const user = (await createClient()) as unknown as Db;
  const { data } = await user.auth.getClaims();
  const userId = (data?.claims?.sub as string | undefined) ?? null;
  if (!userId) return { error: "לא מחובר" };
  const admin = tryCreateAdminClient() as unknown as Db | null;
  // Without the service role there is no bin to write to. Failing the delete
  // is the safe side: deleting without a snapshot is exactly the data loss
  // the bin exists to prevent.
  if (!admin) return { error: BIN_UNAVAILABLE };
  let actorName = "";
  try {
    actorName = (await getCurrentActor()).author;
  } catch {
    /* name is cosmetic */
  }
  return { user, admin, userId, actorName };
}

export async function moveToRecycleBin(
  entityType: RecycleBinEntityType,
  ids: string[],
  opts: { teamId?: string | null; meta?: Record<string, unknown> } = {},
): Promise<RecycleBinMoveResult> {
  const ctx = await engineCtx();
  if ("error" in ctx) return { error: ctx.error, movedIds: [], binIds: [] };
  return moveRowsToBin(ctx, entityType, ids, opts);
}

/** Merge fields into the `meta` of bin rows written moments ago by this
 *  request (calendar: record that the Google copy is gone). Best-effort. */
export async function patchRecycleBinMeta(
  binIds: string[],
  patch: Record<string, unknown>,
): Promise<void> {
  if (binIds.length === 0) return;
  const admin = tryCreateAdminClient();
  if (!admin) return;
  const { data } = await admin
    .from("recycle_bin")
    .select("id, payload")
    .in("id", binIds);
  for (const r of (data ?? []) as { id: string; payload: Record<string, unknown> }[]) {
    const meta = (r.payload?.meta as Record<string, unknown> | undefined) ?? {};
    await admin
      .from("recycle_bin")
      .update({ payload: { ...r.payload, meta: { ...meta, ...patch } } })
      .eq("id", r.id);
  }
}

export async function restoreFromRecycleBin(
  binIds: string[],
): Promise<RestoreOutcome & { error?: string }> {
  const ctx = await engineCtx();
  if ("error" in ctx) {
    return { error: ctx.error, restored: [], failed: [], warnings: [], denied: [] };
  }
  return restoreBinRows(ctx, binIds);
}

export async function purgeFromRecycleBin(
  binIds: string[],
): Promise<{ error?: string; purgedIds: string[]; denied: string[] }> {
  const ctx = await engineCtx();
  if ("error" in ctx) return { error: ctx.error, purgedIds: [], denied: [] };
  const res = await purgePermittedBinRows(ctx, binIds);
  if (res.errors.length > 0) {
    console.warn("[recycle-bin] purge reported:", res.errors);
  }
  return { purgedIds: res.purgedIds, denied: res.denied };
}

/** The current team's bin, filtered by RLS to the types the caller may delete. */
export async function listRecycleBin(): Promise<RecycleBinItem[]> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const user = (await createClient()) as unknown as Db;
  return listBinRows(user, teamId);
}
