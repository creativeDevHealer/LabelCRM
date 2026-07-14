/**
 * Sidebar menu preferences, persisted per-user in the `profiles` table.
 *
 * Cross-device: source of truth lives in Supabase, so the same account on
 * a different browser/laptop sees the same menu order and hidden items.
 *
 * localStorage is used as a fast-path cache so the user's saved state shows
 * instantly on mount (no flash of default order while the DB request runs);
 * the remote value is fetched in the background and overrides the cache if
 * it differs.
 */

import { createClient } from "@/lib/supabase/client";

export type MenuPreferences = {
  order: string[];
  hidden: string[];
};

const STORAGE_PREFIX = "label:sidebar:";

const storageKey = (userId: string) => `${STORAGE_PREFIX}${userId}`;

function normalize(value: unknown): MenuPreferences {
  const v = (value ?? {}) as Partial<MenuPreferences>;
  return {
    order: Array.isArray(v.order) ? v.order.filter((s) => typeof s === "string") : [],
    hidden: Array.isArray(v.hidden) ? v.hidden.filter((s) => typeof s === "string") : [],
  };
}

/** Synchronous cache read — instant, may be stale if changed on another device. */
export function readCachedMenuPreferences(userId: string): MenuPreferences | null {
  if (typeof window === "undefined" || !userId) return null;
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    return raw ? normalize(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** Authoritative read — pulls from Supabase (the source of truth).
 *  Returns null when the user has never saved preferences (DB column is
 *  null) so callers keep their defaults — normalizing null to empty
 *  arrays here would wrongly override the default-hidden items. */
export async function fetchMenuPreferences(
  userId: string,
): Promise<MenuPreferences | null> {
  if (!userId) return null;
  const supabase = createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("menu_preferences")
    .eq("id", userId)
    .maybeSingle();
  if (error || !data || data.menu_preferences == null) return null;
  return normalize(data.menu_preferences);
}

/** Write to both the local cache and the DB. DB write is fire-and-forget. */
export async function saveMenuPreferences(
  userId: string,
  prefs: MenuPreferences,
): Promise<void> {
  if (!userId) return;

  // Cache first so a reload right after a change is instantly correct, even
  // if the DB write is still in flight.
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(storageKey(userId), JSON.stringify(prefs));
    } catch {
      // ignore quota errors
    }
  }

  const supabase = createClient();
  await supabase
    .from("profiles")
    .update({ menu_preferences: prefs })
    .eq("id", userId);
}
