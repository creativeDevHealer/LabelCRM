/**
 * Browser-side mirror of the walkthrough "seen" set.
 *
 * The server copy (`profiles.walkthrough_state`) is the record, but its write
 * is fire-and-forget from the tour's close button. When that write fails —
 * a missing profile row, an RLS-filtered update, a request cut off by a
 * navigation — the next page load reads "nothing seen" and the tour starts
 * again, on every page, until the user finds the opt-out. Two accounts were
 * found in exactly that state (2026-10-18).
 *
 * Mirroring the set here, per user, means a tour closed in this browser stays
 * closed even if the server never heard about it. Union only: the mirror can
 * add "seen" ids, never remove server ones.
 *
 * Client-safe; every function is a no-op without storage.
 */

import { WELCOME_KEY } from "./welcome";

const PREFIX = "labelcrm:walkthrough-seen:";

function read(key: string): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

/** Tour ids this browser saw the user close. */
export function readLocalSeen(userId: string | null): string[] {
  if (!userId || typeof window === "undefined") return [];
  return read(PREFIX + userId);
}

export function addLocalSeen(userId: string | null, tourId: string): void {
  if (!userId || typeof window === "undefined") return;
  const key = PREFIX + userId;
  const next = new Set(read(key)).add(tourId);
  try {
    window.localStorage.setItem(key, JSON.stringify([...next]));
  } catch {
    // Storage full / blocked: the server copy is still the record.
  }
}

/**
 * "Replay tutorials" (Help tab) — drop the mirror so the tours can show again
 * in this browser, keeping the welcome popup's key just as the server reset
 * does. Clears every user's mirror on this browser: it cannot replay a tour
 * for anyone whose server state still says seen, so that is harmless.
 */
export function resetLocalSeen(): void {
  if (typeof window === "undefined") return;
  try {
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const key = window.localStorage.key(i);
      if (!key?.startsWith(PREFIX)) continue;
      const kept = read(key).filter((id) => id === WELCOME_KEY);
      window.localStorage.setItem(key, JSON.stringify(kept));
    }
  } catch {
    // Non-fatal.
  }
}
