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
  resolvePushTarget,
} from "@/lib/google-calendar/push";
import { patchRecycleBinMeta } from "@/lib/recycle-bin/server";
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

/** Moves the calendar and its events to the Recycle Bin; `binIds` undo it. */
export async function deleteCalendarAction(
  id: string,
): Promise<{ error?: string; binIds?: string[] }> {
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
 * Recycle Bin — the event moves to the bin FIRST (if that fails nothing else
 * happens), then its Google copy is deleted. The bin entry records whether
 * the Google copy is gone (`meta.googleDeleted`), so a restore knows to
 * re-create it in Google (it gets a new Google id). `binIds` restore it.
 */
export async function deleteCalendarEventAction(
  id: string,
): Promise<{ error?: string; binIds?: string[] }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const snapshot = await getEventRow(id);

  const res = await deleteCalendarEvent(id, {
    meta: { googleDeleted: false },
  });
  if (res.error) return res;

  if (snapshot?.externalId) {
    let googleDeleted = false;
    try {
      const cfg = await getGoogleCalendarConfig();
      if (cfg) {
        const calendars = await listCalendars();
        if (await resolvePushTarget(snapshot, calendars)) {
          await pushDeleteToGoogle(snapshot, calendars);
          googleDeleted = true;
        }
      }
    } catch {
      /* Google copy stays; the tombstone below keeps pull from re-importing. */
    }

    // Tombstone so the pull sync won't resurrect the event (whether or not
    // the Google delete went through).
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

    if (googleDeleted && res.binIds?.length) {
      await patchRecycleBinMeta(res.binIds, { googleDeleted: true });
    }
  }

  touch();
  return res;
}
