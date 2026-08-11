/**
 * Who is writing this activity — resolved from the SESSION, never from the
 * client.
 *
 * The contact drawer used to send a hardcoded `("אדיר", "מנהל צוות")` with
 * every note, so every entry in "תיעוד ופעילויות" was attributed to that name
 * regardless of who actually wrote it. The other timelines passed a real name
 * but still hardcoded the role ("צוות", "מנהל").
 *
 * Beyond the wrong label, taking attribution from the client meant an activity
 * log — the thing you consult to find out who did what — could be written with
 * any author string at all. Resolving it here makes the server the only source
 * of that answer.
 *
 * Server-only.
 */

import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/db/profile";
import { occupationLabel } from "@/lib/occupations";

export type Actor = { author: string; role: string };

/**
 * Display name + role for the signed-in user.
 *
 * Same fallback chain the dashboard header uses, so the name on an activity
 * matches the name in the top-right corner:
 *   profiles.full_name → OAuth metadata → email local-part → "משתמש"
 *   profiles.role      → onboarding occupation → ""
 *
 * Request-cached: a single save can write several activity rows, and they all
 * want the same answer.
 */
export const getCurrentActor = cache(async (): Promise<Actor> => {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    const claims = data?.claims;
    const email = (claims?.email as string | undefined) ?? "";
    const meta =
      (claims?.user_metadata as
        | { full_name?: string; name?: string }
        | undefined) ?? {};

    const profile = await getCurrentProfile();

    const author =
      profile?.full_name?.trim() ||
      meta.full_name?.trim() ||
      meta.name?.trim() ||
      // Local-part only — a full address in a timeline reads as noise.
      email.split("@")[0] ||
      "משתמש";

    const role =
      profile?.role?.trim() ||
      occupationLabel(profile?.occupation, profile?.occupation_other) ||
      "";

    return { author, role };
  } catch {
    // Attribution must never be the reason a note fails to save.
    return { author: "משתמש", role: "" };
  }
});
