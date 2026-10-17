"use server";

/**
 * Walkthrough state — Dev Corrections §17, §19.
 *
 * Two pieces of per-user state, both on `profiles`:
 *
 *   walkthrough_state      map of tour id → completion timestamp. Presence of
 *                          a key means "already shown", which is what makes a
 *                          contextual tour fire on the FIRST visit only.
 *   walkthroughs_disabled  §19's permanent opt-out.
 *
 * Per user rather than per team: a tour is about what this person has seen,
 * and someone joining an established workspace still needs the tour their
 * colleagues dismissed months ago.
 */

import { createClient } from "@/lib/supabase/server";
import { stateAfterReset } from "@/lib/walkthrough/welcome";

export type WalkthroughState = {
  disabled: boolean;
  /** Tour ids already completed or skipped. */
  seen: string[];
  /** Keys the browser-side mirror of `seen` (see WalkthroughHost). */
  userId: string | null;
};

const EMPTY: WalkthroughState = { disabled: false, seen: [], userId: null };

export async function getWalkthroughStateAction(): Promise<WalkthroughState> {
  try {
    const supabase = await createClient();
    const { data: claims } = await supabase.auth.getClaims();
    const userId = claims?.claims?.sub as string | undefined;
    if (!userId) return EMPTY;

    const { data, error } = await supabase
      .from("profiles")
      .select("walkthroughs_disabled, walkthrough_state")
      .eq("id", userId)
      .maybeSingle<{
        walkthroughs_disabled: boolean | null;
        walkthrough_state: Record<string, string> | null;
      }>();

    // QA 31/08 §8 — "after logging out and logging back in the tutorial appears
    // again as if the user is new."
    //
    // The state itself is stored correctly (per user, on `profiles`), so the
    // replay is a READ failure, not a write one: supabase-js does not throw on
    // a query error, it returns `{ data: null, error }`. The old code destructured
    // `data` only, so any error — most likely `walkthrough_state` not existing
    // yet, because the migration that adds the two columns has not been applied
    // to that environment — silently became "this user has seen nothing", and
    // the tour replayed on every single login.
    //
    // Handled the same way as the catch below, and for the same reason: a
    // transient read error must not replay a tour someone already dismissed.
    // Better a missed tutorial than a nagging one.
    if (error) {
      console.error("walkthrough state read failed", error.message);
      return { disabled: true, seen: [], userId };
    }

    // No profile row at all (an account older than the profiles table, which
    // was never backfilled — Ron's, 2026-10-12): every "seen" write updates
    // zero rows without an error, so the tour replayed on every page. Same
    // rule as a read error. 20261012120000_backfill_missing_profiles.sql
    // creates the missing rows.
    if (!data) return { disabled: true, seen: [], userId };

    return {
      disabled: data.walkthroughs_disabled ?? false,
      seen: Object.keys(data.walkthrough_state ?? {}),
      userId,
    };
  } catch {
    // Fail as "everything already seen" rather than as "nothing seen": a
    // transient read error must not replay the tour at someone who has
    // already dismissed it. Better a missed tutorial than a nagging one.
    return { disabled: true, seen: [], userId: null };
  }
}

/**
 * Record that a tour has been shown.
 *
 * Marks on completion AND on skip: §18 offers דלג as a way past this tour, not
 * as a way to see it again on the next page load.
 */
export async function markWalkthroughSeenAction(
  tourId: string,
): Promise<{ ok?: true; error?: string }> {
  if (!tourId) return { error: "missing tour id" };
  try {
    const supabase = await createClient();
    const { data: claims } = await supabase.auth.getClaims();
    const userId = claims?.claims?.sub as string | undefined;
    if (!userId) return { error: "לא מחובר" };

    // Read-modify-write on a jsonb map. Racy in principle — two tabs finishing
    // two tours at once could drop one key — but the failure mode is a tour
    // shown a second time, which is not worth an rpc to prevent.
    const { data } = await supabase
      .from("profiles")
      .select("walkthrough_state")
      .eq("id", userId)
      .maybeSingle<{ walkthrough_state: Record<string, string> | null }>();

    const next = { ...(data?.walkthrough_state ?? {}) };
    next[tourId] = new Date().toISOString();

    // `.select()` so a write that matched no row is a failure, not a silent
    // success: an update RLS filters out, or a missing profile row, returns
    // no error from supabase-js — which is how tours replayed on every page.
    const { data: written, error } = await supabase
      .from("profiles")
      .update({ walkthrough_state: next })
      .eq("id", userId)
      .select("id");
    const failure =
      error?.message ?? (written?.length ? null : "no profile row updated");
    if (failure) {
      console.error("walkthrough seen write failed", tourId, failure);
      return { error: failure };
    }
    return { ok: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "שמירה נכשלה" };
  }
}

/**
 * §19 — turn every future automatic walkthrough off.
 *
 * "This applies even to screens the user has never opened before", so the flag
 * is checked before the seen-map: one switch, not a bulk write of every tour
 * id, which would also silently mean "seen" for tours that do not exist yet.
 */
export async function setWalkthroughsDisabledAction(
  disabled: boolean,
): Promise<{ ok?: true; error?: string }> {
  try {
    const supabase = await createClient();
    const { data: claims } = await supabase.auth.getClaims();
    const userId = claims?.claims?.sub as string | undefined;
    if (!userId) return { error: "לא מחובר" };

    const { error } = await supabase
      .from("profiles")
      .update({ walkthroughs_disabled: disabled })
      .eq("id", userId);
    return error ? { error: error.message } : { ok: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "שמירה נכשלה" };
  }
}

/**
 * §19 — "We should allow tutorials to be enabled again later through the Help
 * area." Re-enabling clears the seen-map as well as the flag, because a user
 * asking for the tutorials back is asking to see them, not to be told they
 * have already been shown.
 *
 * Spec 8 §2 — except the `welcome` key: the welcome popup is a first-login
 * moment, not a tutorial, and must not come back with a replay.
 */
export async function resetWalkthroughsAction(): Promise<{
  ok?: true;
  error?: string;
}> {
  try {
    const supabase = await createClient();
    const { data: claims } = await supabase.auth.getClaims();
    const userId = claims?.claims?.sub as string | undefined;
    if (!userId) return { error: "לא מחובר" };

    const { data, error: readError } = await supabase
      .from("profiles")
      .select("walkthrough_state")
      .eq("id", userId)
      .maybeSingle<{ walkthrough_state: Record<string, string> | null }>();
    if (readError) return { error: readError.message };

    const { error } = await supabase
      .from("profiles")
      .update({
        walkthroughs_disabled: false,
        walkthrough_state: stateAfterReset(data?.walkthrough_state),
      })
      .eq("id", userId);
    return error ? { error: error.message } : { ok: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "שמירה נכשלה" };
  }
}
