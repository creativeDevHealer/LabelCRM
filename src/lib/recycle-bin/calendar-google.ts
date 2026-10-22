/**
 * Recycle Bin — Google Calendar follow-up after calendar events are restored.
 * Server-only.
 *
 * Deleting a synced event from the calendar view also deletes its Google copy
 * (calendar/actions.ts → pushDeleteToGoogle) and records that in the bin
 * entry (`meta.googleDeleted`). That Google id is dead, so the engine restores
 * the row as a Label event and this module re-creates it in Google through
 * the normal push path — it gets a NEW Google id. When the restorer has no
 * Google connection the event stays restored in Label only and we say so.
 *
 * When the Google copy was NOT deleted (the delete came from the assistant,
 * or the Google call failed) the row comes back with its original Google id;
 * the only thing to undo is the pull-sync tombstone, so the next sync doesn't
 * treat the event as deleted.
 */

import {
  getGoogleCalendarConfig,
  saveGoogleCalendarConfig,
} from "@/lib/google-calendar/client";
import { pushCreateToGoogle } from "@/lib/google-calendar/push";
import {
  listCalendars,
  rowToEvent,
  updateCalendarEvent,
} from "@/lib/db/calendars";
import type { RestoredItem } from "@/lib/recycle-bin/engine";

type EventRowArg = Parameters<typeof rowToEvent>[0];

/** One restored event: a single bin entry, or one event of a restored
 *  calendar (which shares the calendar entry's meta). */
type EventEntry = {
  row: Record<string, unknown>;
  originalRow: Record<string, unknown>;
  meta: Record<string, unknown>;
};

function eventEntries(items: RestoredItem[]): EventEntry[] {
  const out: EventEntry[] = [];
  for (const i of items) {
    if (i.entityType === "calendar_event") {
      out.push({ row: i.row, originalRow: i.originalRow, meta: i.meta });
    } else if (i.entityType === "calendar") {
      for (const ev of i.children.calendar_events ?? []) {
        out.push({ row: ev, originalRow: ev, meta: i.meta });
      }
    }
  }
  return out.filter(
    (e) => typeof e.originalRow.external_id === "string" && e.originalRow.external_id,
  );
}

export async function resyncRestoredCalendarEvents(
  items: RestoredItem[],
): Promise<string[]> {
  const events = eventEntries(items);
  if (events.length === 0) return [];

  const warnings: string[] = [];
  let cfg: Awaited<ReturnType<typeof getGoogleCalendarConfig>> = null;
  try {
    cfg = await getGoogleCalendarConfig();
  } catch {
    cfg = null;
  }

  // Tombstones of events whose Google copy still exists.
  const untomb = events
    .filter((e) => e.meta.googleDeleted !== true)
    .map((e) => e.originalRow.external_id as string);
  if (cfg && untomb.length > 0) {
    try {
      const drop = new Set(untomb);
      const current = cfg.deleted_external_ids ?? [];
      if (current.some((id) => drop.has(id))) {
        cfg = { ...cfg, deleted_external_ids: current.filter((id) => !drop.has(id)) };
        await saveGoogleCalendarConfig(cfg);
      }
    } catch {
      /* best-effort */
    }
  }

  const toPush = events.filter((e) => e.meta.googleDeleted === true);
  if (toPush.length === 0) return warnings;
  const title = (e: EventEntry) =>
    String(e.row.title ?? "").trim() || "אירוע ללא כותרת";
  const report = (failedEvents: EventEntry[], why: string) => {
    if (failedEvents.length === 0) return;
    warnings.push(
      failedEvents.length === 1
        ? `"${title(failedEvents[0])}" שוחזר ב-Label בלבד — ${why}`
        : `${failedEvents.length} אירועים שוחזרו ב-Label בלבד — ${why}`,
    );
  };

  if (!cfg) {
    report(toPush, "אין חיבור פעיל ל-Google Calendar, ולכן לא נוצרו מחדש ב-Google");
    return warnings;
  }

  const calendars = await listCalendars();
  const failed: EventEntry[] = [];
  for (const e of toPush) {
    try {
      const event = rowToEvent(e.row as unknown as EventRowArg);
      const pushed = await pushCreateToGoogle(event, calendars);
      if (!pushed) throw new Error("no target");
      await updateCalendarEvent(event.id, {
        externalId: pushed.externalId,
        source: "google",
        sourceCalendarId: pushed.sourceCalendarId,
      });
    } catch {
      failed.push(e);
    }
  }
  report(failed, "יצירתם מחדש ב-Google Calendar נכשלה");
  return warnings;
}
