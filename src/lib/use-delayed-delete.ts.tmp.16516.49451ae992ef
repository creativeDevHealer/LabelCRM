import * as React from "react";

export const UNDO_MS = 3000;

/**
 * Removes rows from local state immediately, commits server delete after the
 * undo window, and restores the same rows (same ids) on undo.
 */
export function useDelayedDelete<T extends { id: string }>(
  setItems: React.Dispatch<React.SetStateAction<T[]>>,
  commitDelete: (ids: string[]) => Promise<{ error?: string }>,
  undoRef: React.MutableRefObject<(() => void) | null>,
  setErrorToast: (msg: string) => void,
) {
  const pendingRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  return React.useCallback(
    (ids: string[], removed: T[]) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      setItems((prev) => prev.filter((c) => !idSet.has(c.id)));

      if (pendingRef.current) clearTimeout(pendingRef.current);

      pendingRef.current = setTimeout(() => {
        pendingRef.current = null;
        undoRef.current = null;
        void commitDelete(ids).then((res) => {
          if (res.error) {
            setItems((prev) => {
              const have = new Set(prev.map((c) => c.id));
              return [...removed.filter((r) => !have.has(r.id)), ...prev];
            });
            setErrorToast(res.error);
          }
        });
      }, UNDO_MS);

      undoRef.current = () => {
        if (pendingRef.current) {
          clearTimeout(pendingRef.current);
          pendingRef.current = null;
        }
        setItems((prev) => {
          const have = new Set(prev.map((c) => c.id));
          return [...removed.filter((r) => !have.has(r.id)), ...prev];
        });
        undoRef.current = null;
      };
    },
    [setItems, commitDelete, undoRef, setErrorToast],
  );
}
