/**
 * Google calendars a team removed from Label (BUG-014). Server-only.
 * Table: public.removed_google_calendars (20261025120000).
 *
 * Every helper is best-effort: a failure (or the migration not yet applied)
 * degrades to "nothing removed", never to an error the user sees.
 */

import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamId } from "@/lib/db/teams";

const TABLE = "removed_google_calendars";

/** Exclude a Google calendar from the import for the calendar's team. */
export async function recordRemovedGoogleCalendar(opts: {
  externalCalendarId: string;
  calendarId: string;
}): Promise<void> {
  try {
    const supabase = await createClient();
    const { data: claims } = await supabase.auth.getClaims();
    const userId = (claims?.claims?.sub as string | undefined) ?? null;
    const { data: cal } = await supabase
      .from("calendars")
      .select("team_id, user_id")
      .eq("id", opts.calendarId)
      .maybeSingle<{ team_id: string | null; user_id: string | null }>();
    const teamId = cal?.team_id ?? (await getCurrentTeamId());
    if (!teamId) return;
    await supabase.from(TABLE).upsert(
      {
        team_id: teamId,
        external_calendar_id: opts.externalCalendarId,
        calendar_id: opts.calendarId,
        owner_user_id: cal?.user_id ?? userId,
        removed_by: userId,
        removed_at: new Date().toISOString(),
      },
      { onConflict: "team_id,external_calendar_id" },
    );
  } catch (err) {
    console.warn("[removed-google-calendars] record failed", err);
  }
}

/**
 * Re-enable import. `teamId` defaults to the current team; `ownerUserId`
 * clears that account's removals in every team the caller can write (used
 * on reconnect).
 */
export async function clearRemovedGoogleCalendars(opts: {
  externalCalendarIds?: string[];
  teamId?: string | null;
  ownerUserId?: string;
}): Promise<void> {
  try {
    const supabase = await createClient();
    let q = supabase.from(TABLE).delete();
    if (opts.ownerUserId) {
      q = q.eq("owner_user_id", opts.ownerUserId);
    } else {
      const teamId = opts.teamId ?? (await getCurrentTeamId());
      if (!teamId) return;
      q = q.eq("team_id", teamId);
    }
    if (opts.externalCalendarIds) {
      if (opts.externalCalendarIds.length === 0) return;
      q = q.in("external_calendar_id", opts.externalCalendarIds);
    }
    await q;
  } catch (err) {
    console.warn("[removed-google-calendars] clear failed", err);
  }
}

/** Google calendar ids the current team removed from Label. */
export async function listRemovedGoogleCalendarIds(): Promise<Set<string>> {
  try {
    const teamId = await getCurrentTeamId();
    if (!teamId) return new Set();
    const supabase = await createClient();
    const { data, error } = await supabase
      .from(TABLE)
      .select("external_calendar_id")
      .eq("team_id", teamId);
    if (error) return new Set();
    return new Set(
      ((data ?? []) as { external_calendar_id: string }[]).map(
        (r) => r.external_calendar_id,
      ),
    );
  } catch {
    return new Set();
  }
}

/** Reconnecting Google re-adds every calendar this account had removed from
 *  Label: the import that follows brings them back, deduped on the Google
 *  event id. */
export async function clearMyRemovedGoogleCalendars(): Promise<void> {
  try {
    const supabase = await createClient();
    const { data: claims } = await supabase.auth.getClaims();
    const userId = claims?.claims?.sub as string | undefined;
    if (userId) await clearRemovedGoogleCalendars({ ownerUserId: userId });
  } catch {
    /* best-effort */
  }
}
