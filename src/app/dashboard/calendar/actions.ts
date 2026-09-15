"use server";

import { revalidatePath } from "next/cache";
import {
  createCalendar,
  createCalendarEvent,
  deleteCalendar,
  deleteCalendarEvent,
  listCalendars,
  listCalendarEvents,
  listCalendarEventsLinkedTo,
  updateCalendar,
  updateCalendarEvent,
  type Calendar,
  type CalendarEvent,
  type CalendarEventInput,
  type CalendarInput,
} from "@/lib/db/calendars";
import {
  getGoogleCalendarConfig,
  saveGoogleCalendarConfig,
} from "@/lib/google-calendar/client";
import {
  pushCalendarMetadataToGoogle,
  pushCreateToGoogle,
  pushDeleteToGoogle,
  pushUpdateToGoogle,
} from "@/lib/google-calendar/push";
import {
  getChatModel,
  getOpenAI,
  isOpenAiConfigured,
} from "@/lib/ai/openai-client";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";

const touch = () => revalidatePath("/dashboard/calendar");

/* ===========================================================================
 * Spec 6.4 — AI meeting-prep insight for the event quick-view panel.
 *
 * Turns the event's own fields (title, time, attendees, notes) into a short,
 * actionable Hebrew prep tip. No raw CRM rows leave the server — only the
 * event the user is already looking at. Degrades to a deterministic
 * heuristic when OpenAI isn't configured or errors, so the panel is never
 * empty.
 * ========================================================================= */

export type EventInsightInput = {
  title: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  location?: string;
  description?: string;
  participants?: string[];
  linkedEntity?: string;
  meetLink?: string | null;
};

function relativeTimePhrase(startsAt: string): string {
  const ms = Date.parse(startsAt) - Date.now();
  if (Number.isNaN(ms)) return "";
  const abs = Math.abs(ms);
  const hour = 60 * 60 * 1000;
  const day = 24 * hour;
  if (ms < 0) return "הפגישה כבר עברה";
  if (abs < hour) return `בעוד כ-${Math.max(1, Math.round(abs / (60 * 1000)))} דקות`;
  if (abs < day) return `בעוד כ-${Math.round(abs / hour)} שעות`;
  return `בעוד ${Math.round(abs / day)} ימים`;
}

function heuristicInsight(input: EventInsightInput): string {
  const who =
    input.participants && input.participants.length > 0
      ? input.participants.join(", ")
      : input.linkedEntity?.trim();
  const when = relativeTimePhrase(input.startsAt);
  const parts: string[] = [];
  if (who) {
    parts.push(`פגישה עם ${who}${when ? ` ${when}` : ""}.`);
  } else if (when) {
    parts.push(`הפגישה מתקיימת ${when}.`);
  }
  parts.push(
    who
      ? "כדאי לעבור על ההיסטוריה והפניות הפתוחות של איש הקשר לפני הפגישה, ולסיים בקביעת צעד המשך."
      : "כדאי להגדיר מראש מטרה אחת ברורה לפגישה ולסיים בקביעת צעד המשך.",
  );
  return parts.join(" ");
}

export async function generateEventInsightAction(
  input: EventInsightInput,
): Promise<{ text: string; source: "ai" | "heuristic" }> {
  const gate = await billingGateError();
  if (gate) return { text: gate, source: "heuristic" };
  const fallback = { text: heuristicInsight(input), source: "heuristic" as const };
  if (!isOpenAiConfigured()) return fallback;
  try {
    const openai = getOpenAI();
    const model = getChatModel();
    const when = new Date(input.startsAt).toLocaleString("he-IL", {
      dateStyle: "full",
      timeStyle: input.allDay ? undefined : "short",
    });
    const who =
      input.participants && input.participants.length > 0
        ? input.participants.join(", ")
        : input.linkedEntity?.trim() || "לא צוינו משתתפים";
    const completion = await openai.chat.completions.create({
      model,
      temperature: 0.5,
      max_tokens: 160,
      messages: [
        {
          role: "system",
          content:
            "אתה Label.AI, עוזר מכירות בעברית. קבל פרטי פגישה והחזר תובנת הכנה אחת קצרה (משפט עד שניים), חדה וניתנת לפעולה. ענה בעברית בלבד, בלי אימוג'י, בלי כותרות — רק הטקסט.",
        },
        {
          role: "user",
          content: `כותרת: ${input.title || "(ללא כותרת)"}
מועד: ${when}
משתתפים: ${who}
${input.location ? `מיקום: ${input.location}\n` : ""}${input.meetLink ? "כולל שיחת Google Meet.\n" : ""}${input.description ? `תיאור: ${input.description}\n` : ""}
כתוב תובנת הכנה קצרה לפגישה.`,
        },
      ],
    });
    const text = completion.choices[0]?.message?.content?.trim();
    if (!text) return fallback;
    return { text, source: "ai" };
  } catch {
    return fallback;
  }
}

async function getEventRow(id: string): Promise<CalendarEvent | null> {
  const events = await listCalendarEvents();
  return events.find((e) => e.id === id) ?? null;
}

export async function createCalendarAction(
  input: CalendarInput,
): Promise<{ data?: Calendar; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await createCalendar(input);
  if (!res.error) touch();
  return res;
}

/**
 * Server-action wrapper around `listCalendars`. Used by the contact
 * drawer's "Schedule Meeting" quick action so the inline `NewEventDialog`
 * can be populated without the contact page having to load every
 * calendar up-front. Returns whatever the DB layer returns — empty
 * array on error so the dialog can still render.
 */
export async function listCalendarsAction(): Promise<Calendar[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  try {
    return await listCalendars();
  } catch {
    return [];
  }
}

/** Server-action wrapper around `listCalendarEvents`. Used by the
 *  contact drawer's "Attach existing meeting" picker. */
/** Spec 8 §21 — the contact drawer's meetings section: only the events
 *  linked to that contact, not the team's whole calendar. */
export async function listContactLinkedEventsAction(
  entity: string,
): Promise<CalendarEvent[]> {
  if (typeof entity !== "string" || !entity.trim()) return [];
  const gate = await billingReadGateError();
  if (gate) return [];
  try {
    return await listCalendarEventsLinkedTo(entity);
  } catch {
    return [];
  }
}

export async function listCalendarEventsAction(): Promise<CalendarEvent[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  try {
    return await listCalendarEvents();
  } catch {
    return [];
  }
}

export async function updateCalendarAction(
  id: string,
  patch: Partial<CalendarInput>,
): Promise<{ data?: Calendar; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const before = (await listCalendars()).find((c) => c.id === id);
  const res = await updateCalendar(id, patch);
  if (!res.error && res.data && before?.externalCalendarId) {
    try {
      await pushCalendarMetadataToGoogle(res.data, {
        name: patch.name,
        color: patch.color,
      });
    } catch {
      /* Google push failure mustn't roll back the CRM edit. */
    }
  }
  if (!res.error) touch();
  return res;
}

export async function deleteCalendarAction(
  id: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteCalendar(id);
  if (!res.error) touch();
  return res;
}

export async function createCalendarEventAction(
  input: CalendarEventInput,
  opts?: { addMeet?: boolean },
): Promise<{ data?: CalendarEvent; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await createCalendarEvent(input);
  if (res.error || !res.data) return res;

  try {
    const cfg = await getGoogleCalendarConfig();
    if (cfg) {
      const calendars = await listCalendars();
      const pushed = await pushCreateToGoogle(res.data, calendars, {
        requestMeet: opts?.addMeet === true,
      });
      if (pushed) {
        const stamped = await updateCalendarEvent(res.data.id, {
          externalId: pushed.externalId,
          source: "google",
          sourceCalendarId: pushed.sourceCalendarId,
          ...(pushed.meetLink ? { meetLink: pushed.meetLink } : {}),
        });
        if (stamped.data) {
          touch();
          return { data: stamped.data };
        }
      }
    }
  } catch {
    /* CRM row exists; Google push can retry on next edit. */
  }

  touch();
  return res;
}

export async function updateCalendarEventAction(
  id: string,
  patch: Partial<CalendarEventInput>,
  opts?: { addMeet?: boolean },
): Promise<{ data?: CalendarEvent; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updateCalendarEvent(id, patch);
  if (res.error || !res.data) return res;

  // Only request a Meet room when the user asked for one AND the event
  // doesn't already have a link (avoids re-provisioning on every edit).
  const wantMeet = opts?.addMeet === true && !res.data.meetLink;

  try {
    const cfg = await getGoogleCalendarConfig();
    if (cfg) {
      const calendars = await listCalendars();
      if (res.data.externalId) {
        const updated = await pushUpdateToGoogle(res.data, calendars, {
          requestMeet: wantMeet,
        });
        if (updated?.meetLink) {
          const stamped = await updateCalendarEvent(res.data.id, {
            meetLink: updated.meetLink,
          });
          if (stamped.data) {
            touch();
            return { data: stamped.data };
          }
        }
      } else {
        const pushed = await pushCreateToGoogle(res.data, calendars, {
          requestMeet: wantMeet,
        });
        if (pushed) {
          const stamped = await updateCalendarEvent(res.data.id, {
            externalId: pushed.externalId,
            source: "google",
            sourceCalendarId: pushed.sourceCalendarId,
            ...(pushed.meetLink ? { meetLink: pushed.meetLink } : {}),
          });
          if (stamped.data) {
            touch();
            return { data: stamped.data };
          }
        }
      }
    }
  } catch {
    /* CRM update succeeded; Google push is best-effort. */
  }

  touch();
  return res;
}

/**
 * Re-create a previously-deleted event (used by the right-click
 * context-menu undo toast). Takes the original event payload back +
 * the original `external_id` / `source` so:
 *   - For local events: insert a fresh row with the same data.
 *   - For Google-sourced events: insert + REMOVE the external_id
 *     from the tombstones list so the next sync also re-imports
 *     correctly. Without the tombstone removal an undo would leave
 *     the next auto-sync skipping the event indefinitely.
 *
 * The new row has a new id (DB-generated) — the caller should
 * replace the in-memory copy with what we return here.
 */
export async function undeleteCalendarEventAction(input: {
  event: CalendarEventInput;
}): Promise<{ data?: CalendarEvent; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  // Pull the tombstone (if any) BEFORE the insert. If the insert
  // fails we don't want to clear the tombstone — we'd resurrect the
  // event on the next sync without it actually being back in the CRM.
  let restoreTombstone: (() => Promise<void>) | null = null;
  if (input.event.source === "google" && input.event.externalId) {
    try {
      const cfg = await getGoogleCalendarConfig();
      if (cfg) {
        const existing = cfg.deleted_external_ids ?? [];
        if (existing.includes(input.event.externalId)) {
          const filtered = existing.filter(
            (id) => id !== input.event.externalId,
          );
          await saveGoogleCalendarConfig({
            ...cfg,
            deleted_external_ids: filtered,
          });
          // Capture a rollback in case the insert below fails.
          restoreTombstone = async () => {
            const snap = await getGoogleCalendarConfig();
            if (!snap) return;
            const ids = new Set(snap.deleted_external_ids ?? []);
            if (input.event.externalId) {
              ids.add(input.event.externalId);
            }
            await saveGoogleCalendarConfig({
              ...snap,
              deleted_external_ids: Array.from(ids),
            });
          };
        }
      }
    } catch {
      /* Best-effort tombstone removal — proceed with the insert. */
    }
  }

  const res = await createCalendarEvent(input.event);
  if (res.error || !res.data) {
    if (restoreTombstone) await restoreTombstone();
    return { error: res.error ?? "שחזור האירוע נכשל" };
  }
  touch();
  return { data: res.data };
}

export async function deleteCalendarEventAction(
  id: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const snapshot = await getEventRow(id);
  const calendars = await listCalendars();

  // Delete on Google first while we still have external ids.
  if (snapshot?.externalId) {
    try {
      const cfg = await getGoogleCalendarConfig();
      if (cfg) {
        await pushDeleteToGoogle(snapshot, calendars);
      }
    } catch {
      /* Fall through — CRM delete still proceeds; tombstone below. */
    }
  }

  const res = await deleteCalendarEvent(id);
  if (res.error) return res;

  // Tombstone when Google delete may have failed so pull won't resurrect.
  if (snapshot?.externalId) {
    try {
      const cfg = await getGoogleCalendarConfig();
      if (cfg) {
        const existing = new Set(cfg.deleted_external_ids ?? []);
        if (!existing.has(snapshot.externalId)) {
          existing.add(snapshot.externalId);
          await saveGoogleCalendarConfig({
            ...cfg,
            deleted_external_ids: Array.from(existing),
          });
        }
      }
    } catch {
      /* Best-effort tombstone. */
    }
  }

  touch();
  return res;
}
