import * as React from "react";

export const UNDO_MS = 3000;

type UndoRef = React.MutableRefObject<(() => void) | null>;

function errorText(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  return "הפעולה נכשלה";
}

/** Put rows back at the top of the list, skipping any already present. */
function reinsertRows<T extends { id: string }>(
  setItems: React.Dispatch<React.SetStateAction<T[]>>,
  removed: T[],
) {
  setItems((prev) => {
    const have = new Set(prev.map((c) => c.id));
    return [...removed.filter((r) => !have.has(r.id)), ...prev];
  });
}

function dropRows<T extends { id: string }>(
  setItems: React.Dispatch<React.SetStateAction<T[]>>,
  ids: string[],
) {
  const idSet = new Set(ids);
  setItems((prev) => prev.filter((c) => !idSet.has(c.id)));
}

// ---------------------------------------------------------------------------
// Immediate delete + explicit undo (restore)
// ---------------------------------------------------------------------------

export type UndoableDeleteDeps<T extends { id: string }, S> = {
  /** Take the rows out of the UI (optimistic). */
  hide: (ids: string[]) => void;
  /** Put the rows back in the UI (failed delete, or undo). */
  show: (removed: T[]) => void;
  /** Server delete. Returns a snapshot that `restore` can put back. */
  remove: (ids: string[]) => Promise<{ error?: string; snapshot?: S }>;
  /** Server restore from the snapshot `remove` returned. */
  restore: (snapshot: S) => Promise<{ error?: string }>;
  /** Shared undo slot the toast's "ביטל הפעולה" button calls. */
  undoRef: UndoRef;
  /** Delete committed on the server. `undoable` is false when no snapshot. */
  onDeleted: (count: number, undoable: boolean) => void;
  /** Delete failed — rows are already back in the UI. */
  onError: (message: string) => void;
  /** Undo committed on the server. */
  onRestored?: (count: number) => void;
  /** Undo failed — rows are taken out of the UI again. */
  onRestoreError?: (message: string) => void;
};

/**
 * BUG-007 — the server delete is sent IMMEDIATELY (not after an undo
 * window), so leaving the page can no longer cancel it. Undo is an explicit
 * second request that re-inserts the snapshot the delete returned.
 *
 * Resolves true when the delete was committed on the server.
 */
export async function runUndoableDelete<T extends { id: string }, S>(
  deps: UndoableDeleteDeps<T, S>,
  ids: string[],
  removed: T[],
): Promise<boolean> {
  if (ids.length === 0) return false;
  deps.hide(ids);

  let res: { error?: string; snapshot?: S };
  try {
    res = await deps.remove(ids);
  } catch (e) {
    res = { error: errorText(e) };
  }

  if (res.error) {
    deps.show(removed);
    deps.onError(res.error);
    return false;
  }

  const snapshot = res.snapshot;
  if (snapshot === undefined) {
    deps.onDeleted(ids.length, false);
    return true;
  }

  let used = false;
  const undo = () => {
    if (used) return;
    used = true;
    if (deps.undoRef.current === undo) deps.undoRef.current = null;
    deps.show(removed);
    void deps
      .restore(snapshot)
      .catch((e: unknown) => ({ error: errorText(e) }))
      .then((r) => {
        if (r.error) {
          deps.hide(ids);
          (deps.onRestoreError ?? deps.onError)(r.error);
          return;
        }
        deps.onRestored?.(ids.length);
      });
  };
  deps.undoRef.current = undo;
  deps.onDeleted(ids.length, true);
  return true;
}

/**
 * List-state adapter for `runUndoableDelete`. Pass memoised callbacks —
 * the returned function is re-created when any of them change.
 */
export function useUndoableDelete<T extends { id: string }, S>(
  opts: Omit<UndoableDeleteDeps<T, S>, "hide" | "show"> & {
    setItems: React.Dispatch<React.SetStateAction<T[]>>;
  },
) {
  const {
    setItems,
    remove,
    restore,
    undoRef,
    onDeleted,
    onError,
    onRestored,
    onRestoreError,
  } = opts;
  return React.useCallback(
    (ids: string[], removed: T[]) =>
      runUndoableDelete<T, S>(
        {
          hide: (x) => dropRows(setItems, x),
          show: (rows) => reinsertRows(setItems, rows),
          remove,
          restore,
          undoRef,
          onDeleted,
          onError,
          onRestored,
          onRestoreError,
        },
        ids,
        removed,
      ),
    [
      setItems,
      remove,
      restore,
      undoRef,
      onDeleted,
      onError,
      onRestored,
      onRestoreError,
    ],
  );
}
