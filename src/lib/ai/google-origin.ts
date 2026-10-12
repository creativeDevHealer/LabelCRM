/**
 * QA 29-09 §15 — the assistant could not see meetings the user created in
 * Label once Google Calendar was connected.
 *
 * `withoutGoogleData` drops every row with `source = 'google'`, and a Label
 * meeting is stamped `source = 'google'` the moment it is pushed to Google
 * (calendar/actions.ts) — so connecting Google hid the user's OWN meetings.
 * The privacy promise is about data that came FROM Google, which is what
 * `calendar_events.origin` records (20261002120000_calendar_origin.sql).
 *
 * This keeps a synced row only when its origin is 'crm'. Fails closed: if the
 * origin cannot be read (column missing, query error) the synced rows stay
 * hidden, exactly as before.
 *
 * Server-only. Apply AFTER `withoutGoogleData` has been considered — this is
 * its replacement at the AI boundary, not an addition to it.
 */

import { createClient } from "@/lib/supabase/server";

type SyncedEvent = { id: string; source?: "local" | "google" | null };

const CHUNK = 200;

export async function withoutGoogleOriginData<T extends SyncedEvent>(
  events: T[],
): Promise<T[]> {
  const synced = events.filter((e) => e.source === "google").map((e) => e.id);
  if (synced.length === 0) return events;

  const createdInLabel = new Set<string>();
  try {
    const supabase = await createClient();
    for (let i = 0; i < synced.length; i += CHUNK) {
      const { data, error } = await supabase
        .from("calendar_events")
        .select("id")
        .in("id", synced.slice(i, i + CHUNK))
        .eq("origin", "crm");
      if (error) {
        createdInLabel.clear();
        break;
      }
      for (const row of data ?? []) createdInLabel.add(row.id as string);
    }
  } catch {
    createdInLabel.clear();
  }

  return events.filter(
    (e) => e.source !== "google" || createdInLabel.has(e.id),
  );
}
