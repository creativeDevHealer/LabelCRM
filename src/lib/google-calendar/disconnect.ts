/**
 * Disconnecting Google — client request, 2026-10-02:
 *
 *   "once Google is disconnected, everything that came from Google should
 *    disappear and the calendar should return to its original state — as if
 *    Google was never connected. Only meetings that were created directly
 *    inside our system should remain."
 *
 * The single implementation behind EVERY disconnect entry point (the calendar
 * screen and the integrations screen). The integrations screen used to call
 * the generic integration disconnect, which only dropped the token row — so
 * every Google calendar and meeting stayed behind, which is what the client
 * saw.
 *
 * "Came from Google" vs "created in Label" is `origin`, NOT `source`
 * (20261002120000_calendar_origin.sql). `source = 'google'` means "currently
 * synced with Google" and is also stamped on Label meetings once they are
 * pushed, so deleting by `source` removed the client's own meetings too.
 * `source` stays the AI privacy boundary (lib/ai/workspace-isolation.ts) and
 * is reset to 'local' on the meetings we keep, since they are no longer synced.
 *
 * Until that migration is pushed there is no `origin` column; the fallback
 * uses the rule the backfill is built on — the sync only ever writes into
 * Google-linked calendars, so a synced meeting in a Label calendar was created
 * in Label.
 *
 * Server-only.
 */

import { createClient } from "@/lib/supabase/server";
import {
  disconnectGoogleCalendar,
  getGoogleCalendarConfig,
  refreshAccessToken,
  revokeGoogleToken,
  saveGoogleCalendarConfig,
  stopGoogleWatchChannel,
  type GoogleCalendarConfig,
} from "@/lib/google-calendar/client";
import { disconnectUserIntegration } from "@/lib/db/integrations";

type Supabase = Awaited<ReturnType<typeof createClient>>;

type CalendarRow = {
  id: string;
  external_calendar_id: string | null;
  origin?: string | null;
};

function isMissingOriginColumn(err: { message?: string } | null): boolean {
  return (
    !!err?.message &&
    /column\s+"?(?:\w+\.)?origin"?\s+does not exist/i.test(err.message)
  );
}

async function hasOriginColumn(supabase: Supabase): Promise<boolean> {
  const { error } = await supabase
    .from("calendar_events")
    .select("origin")
    .limit(1);
  if (!error) return true;
  if (isMissingOriginColumn(error)) return false;
  throw new Error(error.message);
}

function check<T extends { error: { message: string } | null }>(res: T): T {
  if (res.error) throw new Error(res.error.message);
  return res;
}

/**
 * Remove everything this user's Google sync brought in; keep and unlink what
 * was created in Label. Safe to run when Google is already disconnected —
 * that is how leftovers from an earlier disconnect get cleaned up.
 */
async function removeGoogleSyncedData(
  supabase: Supabase,
  userId: string,
  opts: { purgeAll?: boolean },
): Promise<number> {
  const withOrigin = await hasOriginColumn(supabase);

  const { data: cals } = check(
    await supabase
      .from("calendars")
      .select(
        withOrigin
          ? "id, external_calendar_id, origin"
          : "id, external_calendar_id",
      )
      .eq("user_id", userId),
  );
  const googleCals = ((cals ?? []) as unknown as CalendarRow[]).filter(
    (c) => c.external_calendar_id || c.origin === "google",
  );
  const googleCalIds = googleCals.map((c) => c.id);

  let deleted = 0;

  // 1. Meetings and tasks that came from Google.
  if (withOrigin) {
    const r = check(
      await supabase
        .from("calendar_events")
        .delete({ count: "exact" })
        .eq("user_id", userId)
        .eq("origin", "google"),
    );
    deleted += r.count ?? 0;
  } else if (googleCalIds.length > 0) {
    const r = check(
      await supabase
        .from("calendar_events")
        .delete({ count: "exact" })
        .eq("user_id", userId)
        .eq("source", "google")
        .in("calendar_id", googleCalIds),
    );
    deleted += r.count ?? 0;
  }
  // Pre-spec-9.1 sync rows carry a `gcal:` tag instead of a source.
  const legacy = check(
    await supabase
      .from("calendar_events")
      .delete({ count: "exact" })
      .eq("user_id", userId)
      .like("linked_entity", "%gcal:%"),
  );
  deleted += legacy.count ?? 0;

  // 2. Label's own meetings that were pushed to Google: keep them as plain
  //    Label meetings again. Only `source` changes. The Google event id stays
  //    as an invisible link: Google still holds the pushed copy, and on a
  //    reconnect to the same account `createCalendarEvent`'s external_id
  //    guard maps that copy onto this row instead of importing a duplicate.
  check(
    await supabase
      .from("calendar_events")
      .update({ source: "local" })
      .eq("user_id", userId)
      .eq("source", "google"),
  );

  // 3. Google calendars. An empty one goes. One still holding meetings
  //    created in Label is kept as an ordinary Label calendar — deleting it
  //    would cascade-delete exactly the meetings the client wants kept.
  for (const cal of googleCals) {
    const { count } = check(
      await supabase
        .from("calendar_events")
        .select("id", { count: "exact", head: true })
        .eq("calendar_id", cal.id),
    );
    if ((count ?? 0) > 0) {
      check(
        await supabase
          .from("calendars")
          .update(
            withOrigin
              ? { external_calendar_id: null, origin: "crm" }
              : { external_calendar_id: null },
          )
          .eq("id", cal.id),
      );
    } else {
      check(await supabase.from("calendars").delete().eq("id", cal.id));
    }
  }

  // 4. Opt-in sweep for rows from before sources were tagged at all.
  if (opts.purgeAll) {
    const r = check(
      await supabase
        .from("calendar_events")
        .delete({ count: "exact" })
        .eq("user_id", userId)
        .or("source.is.null,source.neq.local"),
    );
    deleted += r.count ?? 0;
  }

  return deleted;
}

/** Best effort: stop push channels and revoke the grant at Google. A failure
 *  here must not undo a disconnect the user asked for. */
async function releaseGoogleGrant(cfg: GoogleCalendarConfig): Promise<void> {
  const channels = Object.entries(cfg.watch_channels ?? {});
  if (channels.length > 0) {
    try {
      const accessToken =
        cfg.expiry > Date.now() + 30_000
          ? cfg.access_token
          : (await refreshAccessToken(cfg.refresh_token)).access_token;
      await Promise.allSettled(
        channels.map(([channelId, ch]) =>
          stopGoogleWatchChannel({
            accessToken,
            channelId,
            resourceId: ch.resourceId,
          }),
        ),
      );
    } catch {
      /* Channels expire on their own; the webhook ignores disconnected users. */
    }
  }
  try {
    await revokeGoogleToken(cfg.refresh_token);
  } catch {
    /* The tokens are deleted on our side regardless. */
  }
}

/**
 * Disconnect Google for the signed-in user and remove what came from it.
 * Returns how many Google meetings / tasks were removed.
 *
 * Ordering matters: the connection is switched off FIRST so a sync poll that
 * fires mid-cleanup cannot re-import what was just deleted; if the cleanup
 * fails, the connection is restored, because "disconnected but Google data
 * left behind" is precisely the state being fixed.
 */
export async function disconnectGoogleAccount(
  opts: { purgeAll?: boolean } = {},
): Promise<{ deleted: number }> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) throw new Error("לא מחובר");

  const cfg = await getGoogleCalendarConfig();
  if (cfg) await disconnectGoogleCalendar();

  let deleted: number;
  try {
    deleted = await removeGoogleSyncedData(supabase, userId, opts);
  } catch (err) {
    if (cfg) await saveGoogleCalendarConfig(cfg);
    throw err;
  }

  if (cfg) await releaseGoogleGrant(cfg);
  // Unified "Google" connection: the same grant powered email broadcasts.
  await disconnectUserIntegration("gmail");
  return { deleted };
}
