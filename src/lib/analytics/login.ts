/**
 * §41 `user_logged_in`.
 *
 * The spec lists it among the events that must be stored, and it was the one
 * product-side gap: both sign-in paths recorded a row in the customer-facing
 * security log (`recordActivity`) but nothing in `analytics_events`, so the
 * Super Admin console could not answer "when did this workspace last sign in"
 * from its own event stream.
 *
 * NOT meaningful activity. §39 is explicit — "Meaningful activity should not
 * mean only 'Login'" — so this event is recorded but never marks a workspace
 * active, which is enforced by `trackEvent` stamping `meaningful` from its own
 * list rather than from the caller.
 *
 * §42 asks for a Workspace ID, so the team is resolved here. It uses the
 * service-role client rather than the request-scoped one: this runs in the
 * moments right after `signInWithPassword` / `exchangeCodeForSession`, and an
 * RLS-scoped read that depends on cookies which may not have propagated yet
 * would intermittently return nothing and silently drop the workspace.
 *
 * Server-only. Never throws — a login must not fail because analytics did.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { trackEvent } from "@/lib/analytics/events";

/** How the user proved who they were, for §5-style investigation later. */
export type LoginMethod = "password" | "oauth";

export async function trackLogin(input: {
  userId: string;
  method: LoginMethod;
}): Promise<void> {
  try {
    const db = tryCreateAdminClient();
    if (!db || !input.userId) return;

    // A user can belong to several workspaces; the oldest membership is the
    // one the app itself treats as their home team.
    const { data } = await db
      .from("team_memberships")
      .select("team_id")
      .eq("user_id", input.userId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle<{ team_id: string }>();

    await trackEvent({
      type: "user_logged_in",
      userId: input.userId,
      teamId: data?.team_id ?? null,
      source: input.method,
    });
  } catch {
    // Swallowed deliberately — see the module note.
  }
}
