"use server";

import { revalidatePath } from "next/cache";
import {
  disconnectGoogleCalendar,
  getGoogleCalendarConfig,
  listGoogleEvents,
  saveGoogleCalendarConfig,
} from "@/lib/google-calendar/client";
import { createClient } from "@/lib/supabase/server";
import {
  listCalendarEvents,
  createCalendarEvent,
  deleteCalendarEventsBySource,
  listCalendars,
} from "@/lib/db/calendars";

/* ===========================================================================
 * Spec 9.1 — server actions for the Google Calendar integration.
 * ========================================================================= */

/** UI helper — returns the connection state + connected email + last
 *  sync timestamp. Safe to call from a client component without
 *  exposing tokens. */
export async function getGoogleCalendarStatusAction(): Promise<{
  connected: boolean;
  email?: string;
  lastSyncedAt?: string;
}> {
  const cfg = await getGoogleCalendarConfig();
  if (!cfg) return { connected: false };
  return {
    connected: true,
    email: cfg.email,
    lastSyncedAt: cfg.last_synced_at,
  };
}

/**
 * Spec 9.1 — disconnect AND clean up. The expected UX is that
 * Google events disappear from the CRM when the user disconnects;
 * otherwise stale data sits forever. We delete every event tagged
 * `source = 'google'` for this user.
 *
 * Returns `deleted` so the UI can show "X events removed".
 */
export async function disconnectGoogleCalendarAction(): Promise<{
  ok?: true;
  deleted?: number;
  error?: string;
}> {
  try {
    const cleanup = await deleteCalendarEventsBySource("google");
    await disconnectGoogleCalendar();
    revalidatePath("/dashboard/integrations");
    revalidatePath("/dashboard/calendar");
    return { ok: true, deleted: cleanup.deleted ?? 0 };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "unknown" };
  }
}

/**
 * Spec 9.1 (clarified) — ONE-WAY sync, Google → CRM only.
 *
 * Per the client's voice clarification ("when sync, the events at
 * calendar should not be at google calendar"), CRM-originated events
 * stay in the CRM. They are NOT pushed to Google. Only Google events
 * flow into the CRM.
 *
 * What this action does on each invocation:
 *   1. PULL — fetch events from Google. New events become CRM events
 *      tagged `source = 'google'` + `external_id = <gid>`.
 *   2. DELETES — Google events marked `cancelled` cause the matching
 *      CRM row to be deleted (mirrors a Google-side delete back to CRM).
 *
 * Uses Google's `syncToken` for incremental fetch when available;
 * falls back to a 30-day timeMin window on first run.
 *
 * Returns counts so the UI can show "X pulled, Y deleted".
 */
export async function syncGoogleCalendarAction(): Promise<{
  pulled?: number;
  deleted?: number;
  error?: string;
}> {
  const cfg = await getGoogleCalendarConfig();
  if (!cfg) return { error: "Google Calendar not connected" };
  try {
    // 1. PULL — use sync token when available for incremental fetch.
    const { events: googleEvents, nextSyncToken } = await listGoogleEvents({
      syncToken: cfg.sync_token,
      // First-time fall back: last 30 days through today + 90 days
      // forward. Sets a reasonable bound on initial pull volume.
      timeMin: cfg.sync_token
        ? undefined
        : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
    });

    const crmEvents = await listCalendarEvents();
    const calendars = await listCalendars();
    const targetCalendarId = calendars[0]?.id;

    // Spec 9.1 — dedup using the dedicated `externalId` column
    // instead of the old `gcal:` tag inside `linkedEntity` (that was
    // leaking into the UI). Backfill in the migration handled the
    // transition for existing rows.
    const mirroredGoogleIds = new Set<string>();
    for (const e of crmEvents) {
      if (e.externalId && e.source === "google") {
        mirroredGoogleIds.add(e.externalId);
      }
    }

    // Map google_id → crm_event_id so PULL can also handle DELETES:
    // if Google says an event was cancelled, we remove the
    // corresponding CRM row.
    const crmByExternalId = new Map<string, string>();
    for (const e of crmEvents) {
      if (e.externalId) crmByExternalId.set(e.externalId, e.id);
    }

    let pulled = 0;
    let deleted = 0;
    if (targetCalendarId) {
      const supabase = await createClient();
      for (const ge of googleEvents) {
        if (!ge.id) continue;
        if (ge.status === "cancelled") {
          // Mirror the Google delete back to the CRM.
          const crmId = crmByExternalId.get(ge.id);
          if (crmId) {
            await supabase.from("calendar_events").delete().eq("id", crmId);
            deleted++;
          }
          continue;
        }
        if (mirroredGoogleIds.has(ge.id)) continue;

        // Spec 9.1 — Google's events.list returns ONE of two shapes
        // per side:
        //   - `start.dateTime` (RFC3339 with TZ) → timed event
        //   - `start.date` ("YYYY-MM-DD")        → all-day event
        // Mixing them was producing 00:00 events: when only `date`
        // was present we'd pass "2026-06-10" straight into a
        // timestamptz column and Postgres parked it at midnight.
        // Resolve to ONE shape explicitly.
        let startsAt: string;
        let endsAt: string;
        let allDay = false;
        if (ge.start.dateTime) {
          startsAt = ge.start.dateTime;
          endsAt = ge.end?.dateTime ?? ge.start.dateTime;
        } else if (ge.start.date) {
          allDay = true;
          startsAt = `${ge.start.date}T00:00:00`;
          endsAt = ge.end?.date
            ? `${ge.end.date}T00:00:00`
            : startsAt;
        } else {
          // Neither — Google sent a malformed event; skip.
          continue;
        }
        const res = await createCalendarEvent({
          calendarId: targetCalendarId,
          title: ge.summary ?? "(ללא כותרת)",
          description: ge.description ?? "",
          location: ge.location ?? "",
          startsAt,
          endsAt,
          allDay,
          reminderMinutes: 30,
          recurrence: "none",
          availability: "busy",
          // First-class fields — no tag leaks into linkedEntity now.
          externalId: ge.id,
          source: "google",
        });
        if (!res.error) pulled++;
      }
    }

    // Spec 9.1 (clarified) — sync is ONE-WAY: Google → CRM only.
    // CRM-originated events stay in the CRM and are NOT pushed to
    // Google. The push code is intentionally removed; the unused
    // `createGoogleEvent` helper in the client lib stays in place
    // for future re-introduction if direction ever changes.

    // Persist the new sync token + last-synced stamp.
    await saveGoogleCalendarConfig({
      ...cfg,
      sync_token: nextSyncToken ?? cfg.sync_token,
      last_synced_at: new Date().toISOString(),
    });
    revalidatePath("/dashboard/calendar");
    revalidatePath("/dashboard/integrations");
    return { pulled, deleted };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "unknown" };
  }
}

// Spec 9.1 (clarified) — push helpers (gcalEventFromCrmEvent,
// stampCrmEventWithExternalId) were removed when sync became
// one-way. If push is ever re-introduced, restore them along with
// the loop in syncGoogleCalendarAction.
