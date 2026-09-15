import * as React from "react";

/**
 * Spec 8 §21 — a team-wide list the browser loads the first time something
 * needs it, then shares.
 *
 * The contacts, projects and tasks screens used to load every task, project
 * and contact on every visit — server-side, before first paint — only because
 * a drawer's @-mention picker or a link picker MIGHT be opened. Those lists
 * now live here instead: one module-level cache per list, filled by a server
 * action on first use and shared by every drawer, cell and composer that
 * asks for it.
 *
 * - `load()` resolves from the cache while it's fresh and otherwise fetches;
 *   concurrent callers share one request.
 * - A cached list is shown straight away even when it's being refreshed
 *   (stale-while-revalidate), so a reopened drawer never waits on it.
 * - `markStale()` makes the next `load()` refetch — each screen calls it when
 *   it mounts (`useStaleOnMount`), so a list is at most one visit old.
 * - `prime()` hands over a complete list a screen already holds (the Tasks
 *   screen's own tasks), so nothing refetches what's on screen.
 * - `update()` applies a local change the caller has already saved.
 *
 * Module state is safe across teams: switching team is a full page reload.
 * Callers must treat the arrays as read-only.
 */

export type LazyList<T> = {
  /** The cached list; null until the first successful load. */
  get(): T[] | null;
  /** The cached list when fresh, else a fetch. Never rejects: a failed
   *  fetch resolves with whatever was cached (or []) and retries next time. */
  load(): Promise<T[]>;
  /** Refetch now (the cached list stays visible until the answer lands). */
  refresh(): Promise<T[]>;
  /** Make the next `load()` refetch. */
  markStale(): void;
  /** Replace the cache with a complete, current list the caller holds. */
  prime(list: T[]): void;
  /** Patch the cached list locally. No-op before the first load. */
  update(fn: (list: T[]) => T[]): void;
  subscribe(listener: () => void): () => void;
};

export function createLazyList<T>(
  fetcher: () => Promise<T[]>,
  opts: { maxAgeMs?: number; now?: () => number } = {},
): LazyList<T> {
  const maxAgeMs = opts.maxAgeMs ?? 60_000;
  const now = opts.now ?? (() => Date.now());
  let value: T[] | null = null;
  let loadedAt = 0;
  let stale = false;
  let inflight: Promise<T[]> | null = null;
  // Only the newest request may write: an older answer can predate a change.
  let latestSeq = 0;
  // A local update landed while a request was out — its answer may not
  // include it, so the list is refetched on the next load.
  let dirtyDuringFetch = false;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());

  const fetchNow = (): Promise<T[]> => {
    const seq = ++latestSeq;
    dirtyDuringFetch = false;
    const p = (async () => {
      try {
        const next = await fetcher();
        if (seq === latestSeq) {
          value = next;
          loadedAt = now();
          stale = dirtyDuringFetch;
          notify();
        }
      } catch {
        // Keep what's cached; the next load tries again.
        if (seq === latestSeq) stale = true;
      } finally {
        if (seq === latestSeq) inflight = null;
      }
      return value ?? [];
    })();
    inflight = p;
    return p;
  };

  return {
    get: () => value,
    load() {
      if (inflight) return inflight;
      if (value !== null && !stale && now() - loadedAt < maxAgeMs) {
        return Promise.resolve(value);
      }
      return fetchNow();
    },
    refresh: () => fetchNow(),
    markStale() {
      stale = true;
    },
    prime(list) {
      // Newer than anything in flight: let no older answer overwrite it.
      latestSeq++;
      inflight = null;
      value = list;
      loadedAt = now();
      stale = false;
      notify();
    },
    update(fn) {
      if (inflight) dirtyDuringFetch = true;
      if (value === null) return;
      value = fn([...value]);
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const serverSnapshot = () => null;

/**
 * The list's current value (null while it has never loaded), re-rendering
 * when it changes. `enabled` triggers the load — pass false to only listen
 * (e.g. a parent that renders what a child's picker asked for).
 */
export function useLazyList<T>(
  list: LazyList<T>,
  enabled = true,
): T[] | null {
  const value = React.useSyncExternalStore(
    list.subscribe,
    list.get,
    serverSnapshot,
  );
  React.useEffect(() => {
    if (enabled) void list.load();
  }, [list, enabled]);
  return value;
}

/**
 * Mark lists stale once, as the screen that owns them mounts — before any
 * child effect can load them — so the first use in a visit refetches while
 * showing the cached copy.
 */
export function useStaleOnMount(
  ...lists: Pick<LazyList<unknown>, "markStale">[]
): void {
  React.useState(() => {
    for (const l of lists) l.markStale();
    return null;
  });
}
