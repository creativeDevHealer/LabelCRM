"use client";

/**
 * The team's contact statuses, for any client component — Spec 8 §10.
 *
 * The contact drawer is opened from Contacts, WhatsApp, Documents and
 * Pipelines. Its status dropdown used to offer six hard-coded names, so a
 * team's own statuses were missing from every drawer. Threading the list
 * through ContactDrawer's props from four pages would be a lot of plumbing
 * for one dropdown, so this is a tiny module-level store instead:
 *
 *   · the first consumer loads the list through a server action; every
 *     other consumer shares that one request and its result;
 *   · the contacts page, which already has the list (and edits it in the
 *     status dialog), pushes it in with `primeContactStatuses` so the
 *     drawer reflects edits immediately;
 *   · a copy older than a minute is refreshed on the next mount. Switching
 *     team reloads the page, which resets the store anyway.
 */

import * as React from "react";
import {
  listContactStatusesAction,
  type ContactStatusDef,
} from "@/app/dashboard/contacts/status-actions";

export type ContactStatusOption = {
  name: string;
  color: string;
  position: number;
};

type Snapshot = {
  /** `null` until the first load settles. */
  statuses: ContactStatusOption[] | null;
  loadedAt: number;
};

const STALE_MS = 60_000;
const EMPTY: Snapshot = { statuses: null, loadedAt: 0 };

let snapshot: Snapshot = EMPTY;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: Snapshot) {
  snapshot = next;
  for (const l of listeners) l();
}

function toOptions(defs: ContactStatusDef[]): ContactStatusOption[] {
  return defs.map((d) => ({
    name: d.name,
    color: d.color,
    position: d.position,
  }));
}

/** Replace the cached list with one the caller already holds. */
export function primeContactStatuses(defs: ContactStatusDef[]): void {
  set({ statuses: toOptions(defs), loadedAt: Date.now() });
}

function refresh(): Promise<void> {
  if (inflight) return inflight;
  inflight = listContactStatusesAction()
    .then((defs) => set({ statuses: toOptions(defs), loadedAt: Date.now() }))
    .catch(() => {
      // Keep what we had. With nothing at all, settle on an empty list so
      // consumers stop waiting — they still offer the contact's own status.
      if (!snapshot.statuses) set({ statuses: [], loadedAt: Date.now() });
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The team's statuses in list order, or `null` while the first load is in
 * flight.
 */
export function useContactStatuses(): ContactStatusOption[] | null {
  const snap = React.useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => EMPTY,
  );
  React.useEffect(() => {
    if (!snapshot.statuses || Date.now() - snapshot.loadedAt > STALE_MS) {
      void refresh();
    }
  }, []);
  return snap.statuses;
}

/** Test-only: forget the cached list. */
export function resetContactStatusesForTests(): void {
  inflight = null;
  snapshot = EMPTY;
}
