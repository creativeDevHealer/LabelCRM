"use server";

import { revalidatePath } from "next/cache";
import {
  disconnectGoogleCalendar,
  getGoogleCalendarConfig,
  listGoogleCalendarList,
  listGoogleEvents,
  listGoogleTaskLists,
  listGoogleTasks,
  saveGoogleCalendarConfig,
} from "@/lib/google-calendar/client";
import {
  extractMeetLink,
  extractParticipants,
  crmIdsMatchingCompletedTask,
  googleEventDiffersFromCrm,
  googleEventMatchesCompletedTask,
  normalizeTaskTitle,
  parseGoogleEventTimes,
  parseGoogleTaskDue,
  taskMatchKey,
} from "@/lib/google-calendar/event-mapper";
import type { GoogleTask } from "@/lib/google-calendar/client";
import { ensureGoogleCalendarWatches } from "@/lib/google-calendar/watch";
import { createClient } from "@/lib/supabase/server";
import {
  listCalendarEvents,
  createCalendarEvent,
  createCalendar,
  deleteCalendarEventsBySource,
  listCalendars,
  updateCalendarEvent,
} from "@/lib/db/calendars";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";

/* ===========================================================================
 * Spec 9.1 — server actions for the Google Calendar integration.
 * ========================================================================= */

/** Remove every CRM mirror of a Google Task the user completed. Tasks
 *  often exist in BOTH the Tasks API and the Events API — purge by task
 *  id AND by (date, title) so no stale event copy survives as a regular
 *  event chip. */
async function purgeCompletedGoogleTask(
  supabase: Awaited<ReturnType<typeof createClient>>,
  task: GoogleTask,
  crmEvents: Awaited<ReturnType<typeof listCalendarEvents>>,
  crmByExternalId: Map<string, string>,
  deletedIds: Set<string>,
): Promise<number> {
  if (!task.id) return 0;
  const idsToDelete = crmIdsMatchingCompletedTask(task, crmEvents, crmByExternalId);

  deletedIds.add(task.id);
  if (idsToDelete.size === 0) return 0;

  const { error } = await supabase
    .from("calendar_events")
    .delete()
    .in("id", [...idsToDelete]);
  if (error) return 0;

  for (const id of idsToDelete) {
    for (const [extId, crmId] of crmByExternalId) {
      if (crmId === id) crmByExternalId.delete(extId);
    }
    const row = crmEvents.find((e) => e.id === id);
    if (row?.externalId) deletedIds.add(row.externalId);
  }
  return idsToDelete.size;
}

function isGoogleTaskCompleted(task: GoogleTask): boolean {
  // Google usually sets `status=completed`, but some rows surface only
  // the `completed` timestamp while leaving status unset/legacy.
  return task.status === "completed" || !!task.completed;
}

/** UI helper — returns the connection state + connected email + last
 *  sync timestamp. Safe to call from a client component without
 *  exposing tokens. */
export async function getGoogleCalendarStatusAction(): Promise<{
  connected: boolean;
  email?: string;
  lastSyncedAt?: string;
  syncRequestedAt?: string;
}> {
  const gate = await billingReadGateError();
  if (gate) return { connected: false };
  const cfg = await getGoogleCalendarConfig();
  if (!cfg) return { connected: false };
  return {
    connected: true,
    email: cfg.email,
    lastSyncedAt: cfg.last_synced_at,
    syncRequestedAt: (cfg as { sync_requested_at?: string }).sync_requested_at,
  };
}

/**
 * Spec 9.1 — disconnect AND clean up. The expected UX is that
 * Google events disappear from the CRM when the user disconnects;
 * otherwise stale data sits forever. We delete every event tagged
 * `source = 'google'` for this user.
 *
 * Returns `deleted` so the UI can show "X events removed".
 *
 * `purgeAll` (default false): also delete events whose source tag is
 * MISSING or EMPTY-STRING (not 'local' and not 'google'). These rows
 * date back to a pre-spec-9.1 state where the sync didn't tag rows
 * correctly. Without this flag they survive disconnect because none
 * of the three phase filters match them. Caller (CalendarView's
 * disconnect dialog) prompts the user to confirm before passing true.
 */
export async function disconnectGoogleCalendarAction(opts?: {
  purgeAll?: boolean;
}): Promise<{
  ok?: true;
  deleted?: number;
  error?: string;
}> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  try {
    const cleanup = await deleteCalendarEventsBySource("google");
    let total = cleanup.deleted ?? 0;

    // Aggressive sweep — catches legacy / mistagged rows that slip
    // through the source='google' + external_id-IS-NOT-NULL filters.
    // Skipped unless the user explicitly asked for "remove all".
    if (opts?.purgeAll) {
      const supabase = await createClient();
      const { data: claims } = await supabase.auth.getClaims();
      const userId = claims?.claims?.sub;
      if (userId) {
        const { count } = await supabase
          .from("calendar_events")
          .delete({ count: "exact" })
          .eq("user_id", userId)
          // Anything NOT explicitly tagged "local" — covers NULL,
          // empty-string, "google", or any other accidental value.
          .or("source.is.null,source.neq.local");
        total += count ?? 0;
      }
    }

    // Also wipe the Google-mirror CALENDARS themselves (not just
    // their events). A "calendar mirror" is any calendars row
    // tagged with external_calendar_id — local CRM-only calendars
    // leave that column NULL and are preserved. Events under the
    // mirror calendars get deleted by FK cascade (and by the
    // deleteCalendarEventsBySource step above belt-and-suspenders).
    {
      const supabase = await createClient();
      const { data: claims } = await supabase.auth.getClaims();
      const userId = claims?.claims?.sub;
      if (userId) {
        await supabase
          .from("calendars")
          .delete()
          .eq("user_id", userId)
          .not("external_calendar_id", "is", null);
      }
    }

    await disconnectGoogleCalendar();
    // Unified "Google" connection — drop the mirrored Gmail row too so the
    // email broadcast channel disconnects alongside calendar.
    const { disconnectUserIntegration } = await import("@/lib/db/integrations");
    await disconnectUserIntegration("gmail");
    revalidatePath("/dashboard/integrations");
    revalidatePath("/dashboard/calendar");
    revalidatePath("/dashboard/broadcast");
    return { ok: true, deleted: total };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "unknown" };
  }
}

/**
 * Two-way sync between Google Calendar / Tasks and the CRM.
 *
 * Pull (Google → CRM):
 *   - Import new events/tasks into mirror calendars
 *   - Update changed events/tasks in place
 *   - Delete CRM rows when Google cancels or removes them
 *
 * Push (CRM → Google) happens in calendar/actions.ts on user edits.
 */
export async function syncGoogleCalendarAction(): Promise<{
  pulled?: number;
  updated?: number;
  deleted?: number;
  error?: string;
}> {
  // `meter: false` — the calendar screen calls this on mount, on focus and
  // every 30s. Metered, a "pay later" team burned one counted action per tick
  // and spent its whole grant just by leaving the calendar open.
  const gate = await billingGateError({ meter: false });
  if (gate) return { error: gate };
  const cfg = await getGoogleCalendarConfig();
  if (!cfg) return { error: "Google Calendar not connected" };
  try {
    // Fan out across EVERY calendar the user can read — primary plus
    // any secondary calendars they own and shared calendars they
    // have access to. Previously this hardcoded `calendars/primary/
    // events` and silently dropped everything from the user's other
    // calendars (e.g. a personal "asdfa" calendar they created
    // alongside their main one). Google's syncToken is per-calendar,
    // so we keep a token map keyed by calendar id and seed each
    // calendar's first sync with a 30-day-back timeMin window.
    const allCals = await listGoogleCalendarList();
    const targetCals = allCals.filter((c) => {
      // Respect the user's "show this calendar" checkbox in Google's
      // own UI — if they un-ticked it there, they don't want the
      // events anywhere. `selected` is undefined for some calendars
      // (treat as visible); only an explicit `false` opts out.
      if (c.selected === false) return false;
      // Sync ONLY calendars the user owns or has write access to.
      // Reader-role calendars are subscribed feeds — "Holidays in
      // United States", "Birthdays", religious calendars, other
      // people's shared calendars — and the user does NOT want
      // those events polluting their personal CRM grid (Juneteenth,
      // Father's Day etc. are holidays, not personal events).
      // Google Tasks come from a completely separate API and
      // continue to sync regardless of this filter.
      if (c.accessRole !== "owner" && c.accessRole !== "writer") return false;
      return true;
    });

    // Prefetch Google Tasks before the Events pass so we can:
    //   1. Skip importing completed tasks that still appear in Events API
    //   2. Tag open task matches with is_task on import
    let taskListsPrefetch: Awaited<ReturnType<typeof listGoogleTaskLists>> = [];
    const completedTaskKeys = new Set<string>();
    const openTaskKeys = new Set<string>();
    const completedTasksPrefetched: GoogleTask[] = [];
    try {
      taskListsPrefetch = await listGoogleTaskLists();
      for (const tl of taskListsPrefetch) {
        let tasks: Awaited<ReturnType<typeof listGoogleTasks>> = [];
        try {
          tasks = await listGoogleTasks(tl.id);
        } catch {
          continue;
        }
        for (const t of tasks) {
          if (!t.id || t.deleted) continue;
          if (isGoogleTaskCompleted(t)) {
            completedTasksPrefetched.push(t);
            const key = taskMatchKey(t.due, t.title);
            if (key) completedTaskKeys.add(key);
            continue;
          }
          // Open tasks hidden in Google's UI are still skipped.
          if (t.hidden) continue;
          const key = taskMatchKey(t.due, t.title);
          if (key) openTaskKeys.add(key);
        }
      }
    } catch {
      /* Tasks scope missing or network hiccup — events sync still runs. */
    }

    // Backward-compat: migrate the old single `sync_token` (which
    // was for `primary` only) into the new per-calendar map on the
    // first multi-calendar sync.
    const tokensIn: Record<string, string> = {
      ...(cfg.sync_tokens ?? {}),
    };
    if (cfg.sync_token && !tokensIn.primary) {
      tokensIn.primary = cfg.sync_token;
    }

    // Tombstones — events the user explicitly deleted on the CRM
    // side. Skip them in the import loop so they stay deleted.
    // `deleteCalendarEventAction` appends to this list whenever it
    // hard-deletes a `source: 'google'` row.
    const deletedIds = new Set(cfg.deleted_external_ids ?? []);

    let crmEvents = await listCalendarEvents();
    const calendars = await listCalendars();

    // Find or create a CRM calendar for each Google calendar we sync
    // FROM, so each Google calendar's events land in their own CRM
    // calendar with its own color (matching Google's per-calendar
    // color visually). Previously everything funnelled into the
    // first CRM calendar — meaning every imported event used the
    // same color and the user couldn't tell which Google source
    // they came from.
    const calendarIdByGoogleId = new Map<string, string>();
    const supabaseForCals = await createClient();
    for (const gcal of targetCals) {
      // Prefer the user's friendly override over the raw `summary`
      // — for PRIMARY calendars Google returns the email address as
      // the summary, and the human-readable name ("lori Yoshida")
      // is only in `summaryOverride`.
      const displayName =
        gcal.summaryOverride?.trim() || gcal.summary?.trim() || "Google";

      // Lookup order:
      //   1. By external_calendar_id (stable across renames in
      //      both Google AND the CRM).
      //   2. By name match (heals legacy mirrors created before the
      //      external_calendar_id column existed).
      //   3. Create new.
      let existing = calendars.find((c) => c.externalCalendarId === gcal.id);
      if (!existing) {
        existing = calendars.find(
          (c) =>
            !c.externalCalendarId &&
            (c.name === displayName ||
              c.name === gcal.summary ||
              c.name === `Google: ${displayName}`),
        );
      }
      if (existing) {
        // Heal: write back any updates from Google (new name +
        // current external id tag for legacy rows). Color sticks
        // — once the user customized a color in the CRM we don't
        // overwrite it on every sync.
        const patches: Record<string, unknown> = {};
        if (existing.name !== displayName) patches.name = displayName;
        if (existing.externalCalendarId !== gcal.id) {
          patches.external_calendar_id = gcal.id;
        }
        if (Object.keys(patches).length > 0) {
          await supabaseForCals
            .from("calendars")
            .update(patches)
            .eq("id", existing.id);
          existing.name = displayName;
          existing.externalCalendarId = gcal.id;
        }
        calendarIdByGoogleId.set(gcal.id, existing.id);
        continue;
      }
      // No match → create one. Use Google's backgroundColor when
      // available, otherwise let the DAL default pick something.
      const res = await createCalendar({
        name: displayName,
        color: gcal.backgroundColor || undefined,
        teamLabel: "",
        externalCalendarId: gcal.id,
      });
      if (res.data) {
        calendars.push(res.data);
        calendarIdByGoogleId.set(gcal.id, res.data.id);
      }
    }

    // Reconcile calendar deletions — any CRM mirror whose
    // external_calendar_id is no longer in Google's list of synced
    // calendars (because the user deleted it in Google, or it's
    // now filtered out by the owner/writer rule) gets cleaned up
    // along with its events. Local pure-CRM calendars
    // (external_calendar_id IS NULL) are untouched.
    {
      const liveExternalIds = new Set(targetCals.map((c) => c.id));
      const orphanCalendars = calendars.filter(
        (c) =>
          c.externalCalendarId &&
          !liveExternalIds.has(c.externalCalendarId),
      );
      if (orphanCalendars.length > 0) {
        const orphanIds = orphanCalendars.map((c) => c.id);
        // Delete events first (foreign-key safety even though FK
        // cascade probably handles it; explicit is clearer).
        await supabaseForCals
          .from("calendar_events")
          .delete()
          .in("calendar_id", orphanIds);
        await supabaseForCals
          .from("calendars")
          .delete()
          .in("id", orphanIds);
        // Drop them from the in-memory list so the rest of this
        // sync's downstream logic doesn't reference dead rows.
        for (const o of orphanCalendars) {
          const idx = calendars.indexOf(o);
          if (idx >= 0) calendars.splice(idx, 1);
        }
      }
    }
    // Fallback: if we couldn't create any mirror (e.g., RLS), drop
    // everything into the first calendar like before — better than
    // silently dropping the sync entirely.
    const fallbackCalendarId = calendars[0]?.id;

    // PRE-SYNC DEDUP — defensive sweep. The partial unique index on
    // (user_id, external_id) WHERE external_id IS NOT NULL doesn't
    // catch duplicates with NULL external_ids (which can arise from
    // an old broken sync path). This pass runs at the start of every
    // sync: groups CRM rows by (calendar_id, title, starts_at,
    // ends_at), keeps the oldest, deletes the rest. Bounded — only
    // touches groups with >1 row, so the no-op case is free.
    {
      const supabase = await createClient();
      const byShape = new Map<string, typeof crmEvents>();
      for (const e of crmEvents) {
        const key = [
          e.calendarId,
          e.title ?? "",
          e.startsAt,
          e.endsAt,
        ].join("|");
        const arr = byShape.get(key) ?? [];
        arr.push(e);
        byShape.set(key, arr);
      }
      const idsToDelete: string[] = [];
      for (const group of byShape.values()) {
        if (group.length <= 1) continue;
        const sorted = [...group].sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt),
        );
        for (let i = 1; i < sorted.length; i++) {
          idsToDelete.push(sorted[i].id);
        }
      }
      if (idsToDelete.length > 0) {
        await supabase
          .from("calendar_events")
          .delete()
          .in("id", idsToDelete);
        // Refetch since we just mutated the set the rest of the
        // sync iterates over.
        crmEvents = await listCalendarEvents();
      }
    }

    // Dedup + delete-mirror sets are GLOBAL across all Google
    // calendars: Google event ids are globally unique, so an event
    // already mirrored from any calendar shouldn't be inserted
    // again. (Edge case: the same event shared into two of the
    // user's calendars — we still only mirror it once, which is
    // what the UI wants anyway.)
    const mirroredGoogleIds = new Set<string>();
    const crmByExternalId = new Map<string, string>();
    // Same-shape map so we ALSO dedup against rows that have NULL
    // external_id (legacy / mistagged) even before assigning Google's
    // canonical id back to them.
    const crmByShape = new Map<string, string>();
    for (const e of crmEvents) {
      if (e.externalId && e.source === "google") {
        mirroredGoogleIds.add(e.externalId);
        crmByExternalId.set(e.externalId, e.id);
      }
      const shapeKey = [
        e.calendarId,
        e.title ?? "",
        e.startsAt,
        e.endsAt,
      ].join("|");
      // First write wins (we sorted/deduped above so duplicates are
      // already removed at this point).
      if (!crmByShape.has(shapeKey)) crmByShape.set(shapeKey, e.id);
    }

    let pulled = 0;
    let updated = 0;
    let deleted = 0;
    const tokensOut: Record<string, string> = { ...tokensIn };

    // Drop completed Google Tasks before importing — prevents stale
    // event copies from surviving as regular (non-task) chips.
    if (taskListsPrefetch.length > 0) {
      const supabaseEarly = await createClient();
      for (const tl of taskListsPrefetch) {
        let earlyTasks: Awaited<ReturnType<typeof listGoogleTasks>> = [];
        try {
          earlyTasks = await listGoogleTasks(tl.id);
        } catch {
          continue;
        }
        for (const t of earlyTasks) {
          if (!t.id || t.deleted || !isGoogleTaskCompleted(t)) continue;
          deleted += await purgeCompletedGoogleTask(
            supabaseEarly,
            t,
            crmEvents,
            crmByExternalId,
            deletedIds,
          );
        }
      }
      if (deleted > 0) {
        crmEvents = await listCalendarEvents();
        for (const e of crmEvents) {
          if (e.externalId && e.source === "google") {
            mirroredGoogleIds.add(e.externalId);
            crmByExternalId.set(e.externalId, e.id);
          }
        }
      }
    }

    if (fallbackCalendarId) {
      const supabase = await createClient();
      for (const cal of targetCals) {
        // Route this Google calendar's events into its OWN CRM
        // mirror so per-calendar colors land in the grid. Falls
        // back to the first CRM calendar if the create-mirror step
        // didn't produce one (RLS, etc.).
        const targetCalendarId =
          calendarIdByGoogleId.get(cal.id) ?? fallbackCalendarId;
        let events: Awaited<ReturnType<typeof listGoogleEvents>>;
        // Track whether THIS calendar did a full pull (no syncToken
        // either initially or after a 410 recovery). On full pull we
        // can reconcile by comparing CRM rows scoped to this calendar
        // against Google's canonical response below.
        let didFullPull = !tokensIn[cal.id];
        const timeMinIso = new Date(
          Date.now() - 30 * 24 * 60 * 60 * 1000,
        ).toISOString();
        try {
          events = await listGoogleEvents({
            calendarId: cal.id,
            syncToken: tokensIn[cal.id],
            // First-time fall back: last 30 days. Sets a reasonable
            // bound on initial pull volume per calendar.
            timeMin: tokensIn[cal.id] ? undefined : timeMinIso,
          });
          // Google rejected the syncToken (HTTP 410). Until this
          // fallback existed, deletions in Google never propagated
          // because the 410 was swallowed as "no events" and the
          // bad token kept getting re-sent forever. Retry with no
          // token to get a clean full pull + a fresh token.
          if (events.syncTokenInvalid) {
            delete tokensOut[cal.id];
            didFullPull = true;
            events = await listGoogleEvents({
              calendarId: cal.id,
              syncToken: undefined,
              timeMin: timeMinIso,
            });
          }
        } catch {
          // One bad calendar (e.g. revoked share) shouldn't blow up
          // the whole sync — keep going with the rest.
          continue;
        }
        if (events.nextSyncToken) tokensOut[cal.id] = events.nextSyncToken;

        for (const ge of events.events) {
          if (!ge.id) continue;
          if (ge.status === "cancelled") {
            // Mirror the Google delete back to the CRM.
            const crmId = crmByExternalId.get(ge.id);
            if (crmId) {
              await supabase
                .from("calendar_events")
                .delete()
                .eq("id", crmId);
              deleted++;
            }
            continue;
          }

          const times = parseGoogleEventTimes(ge);
          if (!times) continue;

          // Google Events API keeps returning completed tasks as live
          // events — delete any CRM mirror instead of updating it.
          if (
            googleEventMatchesCompletedTask(
              ge.summary,
              times,
              completedTasksPrefetched,
            )
          ) {
            const idsToRemove = new Set<string>();
            const crmId = ge.id ? crmByExternalId.get(ge.id) : undefined;
            if (crmId) idsToRemove.add(crmId);
            for (const ct of completedTasksPrefetched) {
              if (
                !googleEventMatchesCompletedTask(ge.summary, times, [ct])
              ) {
                continue;
              }
              for (const id of crmIdsMatchingCompletedTask(
                ct,
                crmEvents,
                crmByExternalId,
              )) {
                idsToRemove.add(id);
              }
            }
            if (idsToRemove.size > 0) {
              await supabase
                .from("calendar_events")
                .delete()
                .in("id", [...idsToRemove]);
              deleted += idsToRemove.size;
              if (ge.id) {
                mirroredGoogleIds.delete(ge.id);
                crmByExternalId.delete(ge.id);
                deletedIds.add(ge.id);
              }
              for (const id of idsToRemove) {
                const row = crmEvents.find((e) => e.id === id);
                if (row?.externalId) deletedIds.add(row.externalId);
                for (const [extId, mapped] of crmByExternalId) {
                  if (mapped === id) crmByExternalId.delete(extId);
                }
              }
            }
            continue;
          }

          if (mirroredGoogleIds.has(ge.id)) {
            const crmId = crmByExternalId.get(ge.id);
            const existing = crmId
              ? crmEvents.find((e) => e.id === crmId)
              : undefined;
            if (existing && googleEventDiffersFromCrm(ge, existing)) {
              if (times) {
                const eventTitle = ge.summary ?? "(ללא כותרת)";
                const eventKey = taskMatchKey(times.startsAt, eventTitle);
                const patch: Parameters<typeof updateCalendarEvent>[1] = {
                  title: eventTitle,
                  description: ge.description ?? "",
                  location: ge.location ?? "",
                  startsAt: times.startsAt,
                  endsAt: times.endsAt,
                  allDay: times.allDay,
                };
                if (eventKey && openTaskKeys.has(eventKey)) {
                  patch.isTask = true;
                }
                if (existing.calendarId !== targetCalendarId) {
                  patch.calendarId = targetCalendarId;
                }
                const meetLink = extractMeetLink(ge);
                if (meetLink && meetLink !== existing.meetLink) {
                  patch.meetLink = meetLink;
                }
                const guests = extractParticipants(ge);
                if (
                  guests.length > 0 &&
                  guests.join("|") !== (existing.participants ?? []).join("|")
                ) {
                  patch.participants = guests;
                }
                const res = await updateCalendarEvent(existing.id, patch);
                if (!res.error) updated++;
              }
            } else if (existing) {
              const eventTitle = ge.summary ?? "(ללא כותרת)";
              const eventKey = taskMatchKey(times.startsAt, eventTitle);
              if (
                eventKey &&
                openTaskKeys.has(eventKey) &&
                !existing.isTask
              ) {
                const res = await updateCalendarEvent(existing.id, {
                  isTask: true,
                });
                if (!res.error) updated++;
              }
            }
            continue;
          }
          // User-tombstoned: they deleted this from the CRM grid
          // earlier. Honour that decision; do NOT resurrect.
          if (deletedIds.has(ge.id)) continue;

          const eventTitle = ge.summary ?? "(ללא כותרת)";
          const eventKey = taskMatchKey(times.startsAt, eventTitle);
          // Completed Google Tasks must not re-enter the grid as events.
          if (
            (eventKey && completedTaskKeys.has(eventKey)) ||
            googleEventMatchesCompletedTask(
              ge.summary,
              times,
              completedTasksPrefetched,
            )
          ) {
            continue;
          }

          const { startsAt, endsAt, allDay } = times;
          const isOpenTask = !!(eventKey && openTaskKeys.has(eventKey));
          const res = await createCalendarEvent({
            calendarId: targetCalendarId,
            title: eventTitle,
            description: ge.description ?? "",
            location: ge.location ?? "",
            startsAt,
            endsAt,
            allDay,
            reminderMinutes: 30,
            recurrence: "none",
            availability: "busy",
            externalId: ge.id,
            source: "google",
            sourceCalendarId: cal.id,
            isTask: isOpenTask,
            meetLink: extractMeetLink(ge),
            participants: extractParticipants(ge),
          });
          if (!res.error) {
            pulled++;
            // Mark as mirrored so the same event id appearing in a
            // later calendar (e.g. shared into two of the user's
            // calendars) isn't double-inserted in this same run.
            mirroredGoogleIds.add(ge.id);
          }
        }

        // Full-pull reconciliation. Incremental syncs (with a valid
        // syncToken) get explicit `status: "cancelled"` events from
        // Google for deletions — handled in the loop above. Full
        // pulls (initial sync or 410 recovery) return ONLY events
        // that currently exist; deletions in Google during the
        // token-invalid window are absent from the response. To
        // catch them we sweep:
        //   - rows where source=google AND source_calendar_id = THIS
        //     calendar (so we don't touch other calendars' rows)
        //   - whose externalId is NOT in Google's response
        //   - and whose starts_at is within the timeMin window
        //     (older events fall outside what Google would return
        //     anyway, so we can't tell whether they're deleted)
        // Tombstone the externalIds too so a follow-up sync doesn't
        // resurrect them. Skipped on incremental syncs because the
        // response only contains the delta — comparing against the
        // delta would delete every other event.
        if (didFullPull) {
          const responseIds = new Set(
            events.events
              .filter((e) => e.id && e.status !== "cancelled")
              .map((e) => e.id),
          );
          const orphans = crmEvents.filter(
            (e) =>
              e.source === "google" &&
              e.sourceCalendarId === cal.id &&
              e.externalId &&
              !responseIds.has(e.externalId) &&
              new Date(e.startsAt).getTime() >= new Date(timeMinIso).getTime(),
          );
          if (orphans.length > 0) {
            const orphanIds = orphans.map((e) => e.id);
            const { error: delErr } = await supabase
              .from("calendar_events")
              .delete()
              .in("id", orphanIds);
            if (!delErr) {
              deleted += orphans.length;
              for (const o of orphans) {
                if (o.externalId) deletedIds.add(o.externalId);
                // Drop from the local dedup set too so a later
                // calendar in the same run can re-import a renamed
                // copy if appropriate.
                if (o.externalId) mirroredGoogleIds.delete(o.externalId);
              }
            }
          }
        }
      }
    }

    // Persist any new tombstones picked up during full-pull
    // reconciliation. Without this, the next sync still wouldn't
    // know about them and Google's response would re-resurrect.

    // ----------- Google Tasks pass -----------
    // Tasks come from a DIFFERENT Google API (tasks.googleapis.com)
    // than calendar events. Google Calendar's own grid overlays both
    // — we replicate by mirroring tasks into the same calendar_events
    // table with `is_task: true`. The renderer keys off that flag to
    // draw the circle (○) icon style.
    //
    // We don't have incremental sync for Tasks API (no syncToken),
    // so each sync does a full pull of every task list. To avoid
    // duplicates we still go through `createCalendarEvent` which
    // dedups by externalId (the task id).
    if (fallbackCalendarId) {
      const supabase = await createClient();
      let taskLists: Awaited<ReturnType<typeof listGoogleTaskLists>> = [];
      try {
        taskLists = await listGoogleTaskLists();
      } catch {
        // 403 / scope-missing returns [] via the helper; this branch
        // is for genuine network errors. Don't block the calendar
        // sync on a task-side hiccup.
      }
      // Cross-source unification. Empirically, an item the user
      // created as a "task with a time" in Google Calendar shows
      // up in BOTH the Tasks API (date-only) AND the Events API
      // (with the actual time). Storing both creates two rows in
      // the CRM: one all-day task chip + one timed event chip.
      // Resolution: when we see a task whose (date, title) matches
      // an existing non-task event, we MARK the event row as a
      // task (is_task=true) and skip creating a separate task row.
      // The event already has the right time; we just need to
      // give it the task styling. The Tasks API id gets noted in
      // mirroredGoogleIds so subsequent syncs treat it as already
      // imported without trying to insert another all-day copy.
      //
      // Build a (date, title) → event-row map ONCE here for the
      // tasks loop to consult. We refetch crmEvents after the
      // events-sync pass so we can see freshly-inserted events.
      const refetchedAfterEvents = await listCalendarEvents();
      const existingByKey = new Map<
        string,
        {
          id: string;
          isTask: boolean;
          isAllDay: boolean;
          calendarId: string;
          sourceCalendarId: string | null;
        }
      >();
      for (const e of refetchedAfterEvents) {
        if (e.source !== "google") continue;
        const dateKey = e.startsAt.slice(0, 10);
        const titleKey = (e.title ?? "").trim().toLowerCase();
        // First wins — if multiple rows share the same key, the
        // earlier-created one is canonical (the unique index +
        // pre-sync dedup ensure this is rare).
        if (!existingByKey.has(`${dateKey}|${titleKey}`)) {
          existingByKey.set(`${dateKey}|${titleKey}`, {
            id: e.id,
            isTask: e.isTask,
            isAllDay: e.allDay,
            calendarId: e.calendarId,
            sourceCalendarId: e.sourceCalendarId,
          });
        }
      }
      // Tasks go into their own "Tasks" CRM calendar (created on
      // first sync) so they share one color in the grid — matching
      // the "Tasks" item in Google's My calendars sidebar.
      // Tagged with the synthetic external id "__google_tasks__"
      // so disconnect / reconciliation pick it up.
      let tasksCalendarId: string | undefined;
      const TASKS_TAG = "__google_tasks__";
      if (taskLists.length > 0) {
        const existing =
          calendars.find((c) => c.externalCalendarId === TASKS_TAG) ??
          calendars.find((c) => !c.externalCalendarId && c.name === "Tasks");
        if (existing) {
          tasksCalendarId = existing.id;
          // Heal: stamp the external id if a legacy "Tasks" calendar
          // exists without one.
          if (existing.externalCalendarId !== TASKS_TAG) {
            await supabaseForCals
              .from("calendars")
              .update({ external_calendar_id: TASKS_TAG })
              .eq("id", existing.id);
            existing.externalCalendarId = TASKS_TAG;
          }
        } else {
          // Standard "Google Tasks blue" — matches Google's task
          // chip color.
          const made = await createCalendar({
            name: "Tasks",
            color: "#1E88E5",
            teamLabel: "",
            externalCalendarId: TASKS_TAG,
          });
          if (made.data) {
            tasksCalendarId = made.data.id;
            calendars.push(made.data);
          }
        }
      }
      const taskTargetCalendarId = tasksCalendarId ?? fallbackCalendarId;
      // Track all currently-existing task ids so we can sweep any
      // CRM-mirrored task whose source disappeared (= deleted in
      // Google Tasks). Scoped per task list.
      for (const tl of taskLists) {
        let tasks: Awaited<ReturnType<typeof listGoogleTasks>> = [];
        try {
          tasks = await listGoogleTasks(tl.id);
        } catch {
          continue;
        }
        const seenTaskIds = new Set<string>();
        for (const t of tasks) {
          if (!t.id) continue;
          if (t.deleted) continue;
          if (isGoogleTaskCompleted(t)) {
            deleted += await purgeCompletedGoogleTask(
              supabase,
              t,
              refetchedAfterEvents,
              crmByExternalId,
              deletedIds,
            );
            const key = taskMatchKey(t.due, t.title);
            if (key) existingByKey.delete(key);
            continue;
          }
          if (t.hidden) continue;
          seenTaskIds.add(t.id);
          if (mirroredGoogleIds.has(t.id)) {
            const crmId = crmByExternalId.get(t.id);
            const existingTask = crmId
              ? refetchedAfterEvents.find((e) => e.id === crmId)
              : undefined;
            if (existingTask && t.due) {
              const taskTimes = parseGoogleTaskDue(t.due, existingTask);
              const title = t.title?.trim() || "(ללא כותרת)";
              if (
                existingTask.title !== title ||
                existingTask.description !== (t.notes ?? "") ||
                existingTask.startsAt !== taskTimes.startsAt ||
                existingTask.endsAt !== taskTimes.endsAt ||
                existingTask.allDay !== taskTimes.allDay ||
                !existingTask.isTask
              ) {
                const res = await updateCalendarEvent(existingTask.id, {
                  title,
                  description: t.notes ?? "",
                  startsAt: taskTimes.startsAt,
                  endsAt: taskTimes.endsAt,
                  allDay: taskTimes.allDay,
                  isTask: true,
                });
                if (!res.error) updated++;
              }
            }
            continue;
          }
          if (deletedIds.has(t.id)) continue;
          // No due date? Skip — Google's calendar grid only shows
          // tasks WITH a due date (undated tasks live in the Tasks
          // panel, not the grid).
          if (!t.due) continue;

          // Cross-source unification — if Google's Events API also
          // returned this same item (with the actual time), use
          // that row instead of creating a duplicate all-day task.
          // Update the row to:
          //   - is_task = true   (task styling: ○ icon + outline)
          //   - calendar_id = the "Tasks" CRM calendar (so it
          //     inherits the Tasks color instead of being painted
          //     with its source Google calendar's color)
          //   - source_calendar_id = the task list id, so the
          //     reconciliation pass below knows it's now a "task
          //     row" tied to a task list (not the source events
          //     calendar)
          {
            const taskDateKey = t.due.slice(0, 10);
            const taskTitle = normalizeTaskTitle(t.title);
            const existing = existingByKey.get(`${taskDateKey}|${taskTitle}`);
            if (existing) {
              const fullRow = refetchedAfterEvents.find(
                (e) => e.id === existing.id,
              );
              const taskTimes = parseGoogleTaskDue(t.due, fullRow);
              const res = await updateCalendarEvent(existing.id, {
                title: t.title?.trim() || "(ללא כותרת)",
                description: t.notes ?? "",
                startsAt: taskTimes.startsAt,
                endsAt: taskTimes.endsAt,
                allDay: taskTimes.allDay,
                isTask: true,
                externalId: t.id,
                source: "google",
                sourceCalendarId: tl.id,
                calendarId: taskTargetCalendarId,
              });
              if (!res.error) {
                if (fullRow?.externalId) {
                  mirroredGoogleIds.add(fullRow.externalId);
                }
                mirroredGoogleIds.add(t.id);
                crmByExternalId.set(t.id, existing.id);
                updated++;
              }
              continue;
            }
          }

          const taskTimes = parseGoogleTaskDue(t.due);
          const res = await createCalendarEvent({
            calendarId: taskTargetCalendarId,
            title: t.title?.trim() || "(ללא כותרת)",
            description: t.notes ?? "",
            location: "",
            startsAt: taskTimes.startsAt,
            endsAt: taskTimes.endsAt,
            allDay: taskTimes.allDay,
            reminderMinutes: 0,
            recurrence: "none",
            availability: "free",
            externalId: t.id,
            source: "google",
            sourceCalendarId: tl.id,
            isTask: true,
          });
          if (!res.error) {
            pulled++;
            mirroredGoogleIds.add(t.id);
            // (Tracking for cross-source dedup happens above, before
            // the mirroredGoogleIds skip, so subsequent syncs also
            // run the merge for already-existing tasks.)
          }
        }

        // Reconcile deletions for this task list (Tasks API has no
        // delta sync, so every fetch is effectively a full pull —
        // sweep any CRM-mirrored task not in the response).
        const orphanTasks = crmEvents.filter(
          (e) =>
            e.isTask &&
            e.source === "google" &&
            e.sourceCalendarId === tl.id &&
            e.externalId &&
            !seenTaskIds.has(e.externalId),
        );
        if (orphanTasks.length > 0) {
          const { error: delErr } = await supabase
            .from("calendar_events")
            .delete()
            .in(
              "id",
              orphanTasks.map((e) => e.id),
            );
          if (!delErr) {
            deleted += orphanTasks.length;
            for (const o of orphanTasks) {
              if (o.externalId) deletedIds.add(o.externalId);
            }
          }
        }
      }

      // (Cross-source dedup REMOVED — was incorrectly conflating
      // separate Tasks-API and Events-API entries that happened to
      // share a title. See the note above the tasks loop for the
      // full context.)
    }

    // Final sweep — the Events API can re-insert task copies Google
    // still lists as active; purge every completed task again using
    // the Tasks API as source of truth.
    if (completedTasksPrefetched.length > 0) {
      const supabaseFinal = await createClient();
      const finalEvents = await listCalendarEvents();
      const finalByExt = new Map<string, string>();
      for (const e of finalEvents) {
        if (e.externalId) finalByExt.set(e.externalId, e.id);
      }
      for (const ct of completedTasksPrefetched) {
        deleted += await purgeCompletedGoogleTask(
          supabaseFinal,
          ct,
          finalEvents,
          finalByExt,
          deletedIds,
        );
      }
    }

    // Persist the new per-calendar tokens + last-synced stamp +
    // any tombstones picked up during reconciliation. Clear the
    // legacy single `sync_token` so future syncs read from
    // `sync_tokens` only.
    await saveGoogleCalendarConfig({
      ...cfg,
      sync_token: undefined,
      sync_tokens: tokensOut,
      deleted_external_ids: Array.from(deletedIds),
      last_synced_at: new Date().toISOString(),
      sync_requested_at: undefined,
    });

    try {
      await ensureGoogleCalendarWatches();
    } catch {
      /* Webhook URL may be unset in local dev — polling still works. */
    }

    revalidatePath("/dashboard/calendar");
    revalidatePath("/dashboard/integrations");
    return { pulled, updated, deleted };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "unknown" };
  }
}

// Push helpers live in `@/lib/google-calendar/push` and are wired
// through calendar/actions.ts on user edits.

/**
 * Reset the Google Calendar sync — wipes every CRM event sourced from
 * Google + clears the per-calendar sync tokens so the next sync runs
 * from scratch. Used when the grid got into a polluted state (e.g.
 * the multi-calendar-fan-out triplication bug before the
 * owner/writer filter shipped).
 *
 * Does NOT touch CRM-authored events (`source != 'google'`) — only
 * mirrored rows go away. Re-running the sync after this rebuilds the
 * mirror from Google's current state.
 */
export async function resetGoogleCalendarSyncAction(): Promise<{
  deleted?: number;
  error?: string;
}> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const cfg = await getGoogleCalendarConfig();
  if (!cfg) return { error: "Google Calendar not connected" };
  try {
    const supabase = await createClient();
    // Delete every row mirrored from Google. `count: 'exact'` lets us
    // tell the user how many entries the cleanup removed. RLS keeps
    // this scoped to the caller's rows.
    const { count, error: delErr } = await supabase
      .from("calendar_events")
      .delete({ count: "exact" })
      .eq("source", "google");
    if (delErr) return { error: delErr.message };

    // Clear sync tokens + tombstones so each calendar starts fresh
    // next pull. Tombstones SHOULD reset on a full sync wipe — the
    // user is explicitly asking for "import everything again".
    await saveGoogleCalendarConfig({
      ...cfg,
      sync_token: undefined,
      sync_tokens: {},
      deleted_external_ids: [],
      last_synced_at: cfg.last_synced_at,
    });

    revalidatePath("/dashboard/calendar");
    revalidatePath("/dashboard/integrations");
    return { deleted: count ?? 0 };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "unknown" };
  }
}
