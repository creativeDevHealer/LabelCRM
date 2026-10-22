"use server";

import { revalidatePath } from "next/cache";
import {
  createCalendar,
  listCalendars,
  listCalendarEvents,
  listCalendarEventsLinkedTo,
  updateCalendar,
  type Calendar,
  type CalendarEvent,
  type CalendarEventInput,
  type CalendarInput,
} from "@/lib/db/calendars";
import { pushCalendarMetadataToGoogle } from "@/lib/google-calendar/push";
import {
  createEventSynced,
  deleteEventSynced,
  removeCalendarFromLabel,
  updateEventSynced,
} from "@/lib/google-calendar/label-writes";
import {
  getChatModel,
  getOpenAI,
  isOpenAiConfigured,
} from "@/lib/ai/openai-client";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";
import { getEventInsight } from "@/lib/ai/event-insight-service";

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

/**
 * Note 4.2 + Personal insights — served from the viewer's stored copy
 * (`ai_insights`, scope personal, subject = `eventId`) while the prompt
 * fields are unchanged; generated (and stored, if it's a real model answer)
 * otherwise. See lib/ai/event-insight-service.
 */
export async function generateEventInsightAction(
  input: EventInsightInput,
  eventId?: string,
): Promise<{ text: string; source: "ai" | "heuristic" }> {
  return getEventInsight(input, eventId, generateEventInsightUncached);
}

async function generateEventInsightUncached(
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

/**
 * Moves the calendar and its events to the Recycle Bin; `binIds` undo it.
 * For a connected Google calendar this is "Remove from Label" (`google`):
 * Google is never called — the Google calendar and its events stay as they
 * are — and the importer stops syncing it until it's restored or Google is
 * reconnected (BUG-014).
 */
export async function deleteCalendarAction(
  id: string,
): Promise<{ error?: string; binIds?: string[]; google?: boolean }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await removeCalendarFromLabel(id);
  if (!res.error) touch();
  return res;
}

/** BUG-014 — pushed to Google only when the event's calendar is a connected
 *  Google calendar (to that calendar); a local calendar stays local. */
export async function createCalendarEventAction(
  input: CalendarEventInput,
  opts?: { addMeet?: boolean },
): Promise<{ data?: CalendarEvent; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await createEventSynced(input, opts);
  if (!res.error) touch();
  return res;
}

/** BUG-014 — edits of a Google calendar's event are pushed to it; moving an
 *  event between calendars creates / moves / removes its Google copy. */
export async function updateCalendarEventAction(
  id: string,
  patch: Partial<CalendarEventInput>,
  opts?: { addMeet?: boolean },
): Promise<{ data?: CalendarEvent; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updateEventSynced(id, patch, opts);
  if (!res.error) touch();
  return res;
}

/**
 * Recycle Bin — the event moves to the bin FIRST (if that fails nothing else
 * happens); then, only for an event of a connected Google calendar, its
 * Google copy is deleted and the bin entry records it (`meta.googleDeleted`)
 * so a restore re-creates it in Google. `binIds` restore it.
 */
export async function deleteCalendarEventAction(
  id: string,
): Promise<{ error?: string; binIds?: string[] }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteEventSynced(id);
  if (!res.error) touch();
  return res;
}
