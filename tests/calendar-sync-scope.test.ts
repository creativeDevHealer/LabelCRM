import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Calendar, CalendarEvent } from "@/lib/db/calendar-types";
import { planGoogleSync, googleTargetFor } from "@/lib/google-calendar/sync-plan";

/**
 * BUG-014 — Google sync is decided by the event's CALENDAR, not by whether
 * the user has Google connected; removing a Google calendar from Label never
 * deletes anything in Google.
 */

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function cal(id: string, externalCalendarId: string | null): Calendar {
  return {
    id,
    name: id,
    color: "#000",
    teamLabel: "",
    isVisible: true,
    position: 0,
    externalCalendarId,
    createdAt: "2026-01-01",
  };
}

const CALS: Calendar[] = [
  cal("local", null),
  cal("work", "work@group.calendar.google.com"),
  cal("home", "home@gmail.com"),
  cal("tasks", "__google_tasks__"),
];

function ev(over: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: "e-1",
    calendarId: "local",
    title: "פגישה",
    description: "",
    location: "",
    startsAt: "2026-11-01T10:00:00+02:00",
    endsAt: "2026-11-01T11:00:00+02:00",
    allDay: false,
    reminderMinutes: 30,
    linkedEntity: "",
    recurrence: "none",
    availability: "busy",
    externalId: null,
    source: "local",
    sourceCalendarId: null,
    isTask: false,
    meetLink: null,
    participants: [],
    recurrenceRule: null,
    createdAt: "2026-10-01",
    ...over,
  } as CalendarEvent;
}

const linked = (calendarId: string, sourceCalendarId: string, over: Partial<CalendarEvent> = {}) =>
  ev({ calendarId, externalId: "g-1", source: "google", sourceCalendarId, ...over });

// ---------------------------------------------------------------------------
// 1. The decision table (pure)
// ---------------------------------------------------------------------------

describe("planGoogleSync — per-calendar push decision", () => {
  it("a local calendar's event never goes to Google — create, edit or delete", () => {
    expect(googleTargetFor(ev(), CALS)).toBeNull();
    expect(planGoogleSync(null, ev(), CALS)).toEqual({ op: "none" });
    expect(planGoogleSync(ev(), ev({ title: "x" }), CALS)).toEqual({ op: "none" });
    expect(planGoogleSync(ev(), null, CALS)).toEqual({ op: "none" });
  });

  it("legacy: a local event the old code pushed to 'primary' is left alone", () => {
    const legacy = linked("local", "primary");
    expect(planGoogleSync(legacy, ev({ ...legacy, title: "x" }), CALS)).toEqual({ op: "none" });
    expect(planGoogleSync(legacy, null, CALS)).toEqual({ op: "none" });
  });

  it("an event in a Google calendar is created in THAT calendar, not 'primary'", () => {
    expect(planGoogleSync(null, ev({ calendarId: "work" }), CALS)).toEqual({
      op: "create",
      to: { kind: "event", googleCalendarId: "work@group.calendar.google.com" },
    });
  });

  it("edits and deletes of a Google calendar's event propagate", () => {
    const g = linked("work", "work@group.calendar.google.com");
    expect(planGoogleSync(g, ev({ ...g, title: "x" }), CALS)).toEqual({
      op: "update",
      at: { kind: "event", externalId: "g-1", containerId: "work@group.calendar.google.com" },
    });
    expect(planGoogleSync(g, null, CALS)).toMatchObject({ op: "delete" });
  });

  it("a never-pushed event in a Google calendar is created on its next edit", () => {
    const e = ev({ calendarId: "work" });
    expect(planGoogleSync(e, ev({ ...e, title: "x" }), CALS)).toMatchObject({ op: "create" });
  });

  it("moving between calendars: local→Google creates, Google→local deletes, Google→Google moves", () => {
    const local = ev();
    expect(planGoogleSync(local, { ...local, calendarId: "work" }, CALS)).toMatchObject({
      op: "create",
      to: { googleCalendarId: "work@group.calendar.google.com" },
    });
    const g = linked("work", "work@group.calendar.google.com");
    expect(planGoogleSync(g, { ...g, calendarId: "local" }, CALS)).toMatchObject({
      op: "delete",
      from: { containerId: "work@group.calendar.google.com" },
    });
    expect(planGoogleSync(g, { ...g, calendarId: "home" }, CALS)).toEqual({
      op: "move",
      from: { kind: "event", externalId: "g-1", containerId: "work@group.calendar.google.com" },
      to: { kind: "event", googleCalendarId: "home@gmail.com" },
    });
  });

  it("task ↔ event calendar changes recreate", () => {
    const t = linked("tasks", "list-1", { isTask: true });
    expect(planGoogleSync(t, { ...t, calendarId: "work" }, CALS)).toMatchObject({
      op: "recreate",
      from: { kind: "task", containerId: "list-1" },
    });
  });
});

// ---------------------------------------------------------------------------
// 2. The Label write paths against a recording Google client
// ---------------------------------------------------------------------------

const h = vi.hoisted(() => ({
  calendars: [] as unknown[],
  events: [] as Record<string, unknown>[],
  google: [] as { fn: string; args: unknown }[],
  cfg: { calendar_id: "primary", deleted_external_ids: [] as string[] } as Record<string, unknown> | null,
  saved: [] as Record<string, unknown>[],
  removed: [] as unknown[],
  cleared: [] as unknown[],
  binMeta: [] as unknown[],
  binMoves: [] as { type: string; ids: string[] }[],
}));

vi.mock("@/lib/google-calendar/client", () => {
  const rec = (fn: string, result: unknown) => async (args: unknown) => {
    h.google.push({ fn, args });
    return result;
  };
  return {
    getGoogleCalendarConfig: async () => h.cfg,
    saveGoogleCalendarConfig: async (c: Record<string, unknown>) => {
      h.saved.push(c);
      h.cfg = c;
    },
    insertGoogleCalendarEvent: rec("insertEvent", { id: "g-new" }),
    patchGoogleCalendarEvent: rec("patchEvent", {}),
    deleteGoogleCalendarEvent: rec("deleteEvent", undefined),
    moveGoogleCalendarEvent: rec("moveEvent", { id: "g-1" }),
    insertGoogleTask: rec("insertTask", { id: "t-new" }),
    patchGoogleTask: rec("patchTask", {}),
    deleteGoogleTask: rec("deleteTask", undefined),
    listGoogleTaskLists: async () => [{ id: "list-1" }],
    patchGoogleCalendarListEntry: rec("patchList", undefined),
  };
});

vi.mock("@/lib/db/calendars", () => ({
  listCalendars: async () => h.calendars,
  listCalendarEvents: async () => h.events,
  createCalendarEvent: async (input: Record<string, unknown>) => {
    const row = { ...ev(), ...input, id: `e-${h.events.length + 1}` };
    h.events.push(row);
    return { data: row };
  },
  updateCalendarEvent: async (id: string, patch: Record<string, unknown>) => {
    const row = h.events.find((e) => e.id === id);
    if (!row) return { error: "missing" };
    Object.assign(row, patch);
    return { data: { ...row } };
  },
  deleteCalendarEvent: async (id: string) => {
    h.binMoves.push({ type: "calendar_event", ids: [id] });
    h.events = h.events.filter((e) => e.id !== id);
    return { binIds: [`bin-${id}`] };
  },
  deleteCalendar: async (id: string) => {
    h.binMoves.push({ type: "calendar", ids: [id] });
    h.events = h.events.filter((e) => e.calendarId !== id);
    return { binIds: [`bin-${id}`] };
  },
}));

vi.mock("@/lib/google-calendar/removed-calendars", () => ({
  recordRemovedGoogleCalendar: async (o: unknown) => {
    h.removed.push(o);
  },
  clearRemovedGoogleCalendars: async (o: unknown) => {
    h.cleared.push(o);
  },
}));

vi.mock("@/lib/recycle-bin/server", () => ({
  patchRecycleBinMeta: async (ids: string[], patch: unknown) => {
    h.binMeta.push({ ids, patch });
  },
}));

const {
  createEventSynced,
  updateEventSynced,
  deleteEventSynced,
  removeCalendarFromLabel,
} = await import("@/lib/google-calendar/label-writes");

beforeEach(() => {
  h.calendars = CALS;
  h.events = [];
  h.google = [];
  h.cfg = { calendar_id: "primary", deleted_external_ids: [] };
  h.saved = [];
  h.removed = [];
  h.cleared = [];
  h.binMeta = [];
  h.binMoves = [];
  vi.stubGlobal("fetch", async () => {
    throw new Error("no network in tests");
  });
});

const fns = () => h.google.map((g) => g.fn);

describe("Label writes → Google", () => {
  it("creating in a LOCAL calendar while Google is connected stays in Label (the reported bug)", async () => {
    const res = await createEventSynced({ calendarId: "local", title: "מקומי" } as never);
    expect(fns()).toEqual([]);
    expect(res.data?.externalId).toBeNull();
  });

  it("creating in a Google calendar creates it in that Google calendar and links the row", async () => {
    const res = await createEventSynced({ calendarId: "work", title: "סנכרון" } as never);
    expect(fns()).toEqual(["insertEvent"]);
    expect((h.google[0].args as { calendarId: string }).calendarId).toBe(
      "work@group.calendar.google.com",
    );
    expect(res.data).toMatchObject({
      externalId: "g-new",
      source: "google",
      sourceCalendarId: "work@group.calendar.google.com",
    });
  });

  it("editing a local event never creates it in Google", async () => {
    h.events = [ev()];
    await updateEventSynced("e-1", { title: "חדש" });
    expect(fns()).toEqual([]);
  });

  it("editing a Google calendar's event patches it there", async () => {
    h.events = [linked("work", "work@group.calendar.google.com")];
    await updateEventSynced("e-1", { title: "חדש" });
    expect(fns()).toEqual(["patchEvent"]);
    expect(h.google[0].args).toMatchObject({
      calendarId: "work@group.calendar.google.com",
      eventId: "g-1",
    });
  });

  it("moving Google → local removes it from Google, unlinks the row and tombstones the id", async () => {
    h.events = [linked("work", "work@group.calendar.google.com")];
    const res = await updateEventSynced("e-1", { calendarId: "local" });
    expect(fns()).toEqual(["deleteEvent"]);
    expect(res.data).toMatchObject({ externalId: null, source: "local", sourceCalendarId: null });
    expect(h.cfg?.deleted_external_ids).toContain("g-1");
  });

  it("moving local → Google creates it in Google", async () => {
    h.events = [ev()];
    const res = await updateEventSynced("e-1", { calendarId: "home" });
    expect(fns()).toEqual(["insertEvent"]);
    expect((h.google[0].args as { calendarId: string }).calendarId).toBe("home@gmail.com");
    expect(res.data?.externalId).toBe("g-new");
  });

  it("moving Google A → Google B moves the Google event (same id)", async () => {
    h.events = [linked("work", "work@group.calendar.google.com")];
    const res = await updateEventSynced("e-1", { calendarId: "home" });
    expect(fns()).toEqual(["moveEvent", "patchEvent"]);
    expect(h.google[0].args).toMatchObject({
      calendarId: "work@group.calendar.google.com",
      eventId: "g-1",
      destination: "home@gmail.com",
    });
    expect(res.data).toMatchObject({ externalId: "g-1", sourceCalendarId: "home@gmail.com" });
  });

  it("deleting a Google calendar's event deletes it in Google and marks the bin entry", async () => {
    h.events = [linked("work", "work@group.calendar.google.com")];
    const res = await deleteEventSynced("e-1");
    expect(res.binIds).toEqual(["bin-e-1"]);
    expect(fns()).toEqual(["deleteEvent"]);
    expect(h.binMeta).toEqual([{ ids: ["bin-e-1"], patch: { googleDeleted: true } }]);
  });

  it("deleting a local event (even a legacy-linked one) never calls Google", async () => {
    h.events = [ev(), linked("local", "primary", { id: "e-2" })];
    await deleteEventSynced("e-1");
    await deleteEventSynced("e-2");
    expect(fns()).toEqual([]);
    expect(h.binMeta).toEqual([]);
  });

  it("without a Google connection nothing is pushed, and the Label write still succeeds", async () => {
    h.cfg = null;
    const res = await createEventSynced({ calendarId: "work", title: "x" } as never);
    expect(fns()).toEqual([]);
    expect(res.data?.id).toBeTruthy();
  });
});

describe("removing a whole Google calendar from Label", () => {
  it("makes ZERO Google calls for a calendar with many events, and stops its sync", async () => {
    h.events = Array.from({ length: 25 }, (_, i) =>
      linked("work", "work@group.calendar.google.com", { id: `e-${i}`, externalId: `g-${i}` }),
    );
    const res = await removeCalendarFromLabel("work");
    expect(res).toMatchObject({ binIds: ["bin-work"], google: true });
    expect(h.google).toEqual([]); // no delete, no patch, nothing
    expect(h.binMoves).toEqual([{ type: "calendar", ids: ["work"] }]);
    expect(h.removed).toEqual([
      { externalCalendarId: "work@group.calendar.google.com", calendarId: "work" },
    ]);
  });

  it("a local calendar is deleted to the bin without recording a Google removal", async () => {
    const res = await removeCalendarFromLabel("local");
    expect(res.google).toBe(false);
    expect(h.removed).toEqual([]);
    expect(h.google).toEqual([]);
  });
});
