/**
 * Recycle Bin — client adapters between the entity delete actions and
 * `runUndoableDelete` / `useUndoableDelete` (src/lib/use-delayed-delete.ts).
 *
 * Every entity delete now moves the rows to the bin immediately and returns
 * the bin ids; the toast's "ביטול" sends them to `restoreRecycleBinAction`,
 * which re-inserts the rows with their original ids.
 */

import { restoreRecycleBinAction } from "@/app/dashboard/settings/recycle-bin-actions";

type BinDeleteAction = (
  ids: string[],
) => Promise<{ error?: string; binIds?: string[] }>;

/** Adapt a `{ error, binIds }` delete action to the undoable-delete shape
 *  (`snapshot` = the bin ids). */
export function binRemover(action: BinDeleteAction) {
  return async (ids: string[]): Promise<{ error?: string; snapshot?: string[] }> => {
    const res = await action(ids);
    if (res.error && !(res.binIds && res.binIds.length > 0)) {
      return { error: res.error };
    }
    return { snapshot: res.binIds && res.binIds.length > 0 ? res.binIds : undefined };
  };
}

/** Undo for `binRemover`: restore the bin ids. */
export async function restoreFromBin(binIds: string[]): Promise<{ error?: string }> {
  const res = await restoreRecycleBinAction(binIds);
  return res.error ? { error: res.error } : {};
}
