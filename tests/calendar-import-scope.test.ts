import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * BUG-014 — the Google → Label importer (syncGoogleCalendarAction):
 *   · skips Google calendars the team removed from Label (no mirror
 *     re-created, no events imported, sync token kept for a later restore);
 *   · re-adding (restore / reconnect) imports without duplicates — dedupe on
 *     the Google event id;
 *   · never changes or deletes rows of LOCAL calendars, and never drops
 *     Google events into a local calendar.
 */

type Ev = Record<string, unknown> & { id: string; calendarId: string };
type Cal = { id: string; name: string; externalCalendarId: string | null };

const h = vi.hoisted(() => ({
  cfg: null as Record<string, unknown> | null,
  saved: [] as Record<string, unknown>[],
  googleCals: [] as Record<string, unknown>[],
  googleEvents: {} as Record<string, Record<string, unknown>[]>,
  listedFor: [] as string[],
  removed: new Set<string>(),
  calendars: [] as Cal[],
  events: [] as Ev[],
  createdCalendars: [] as Record<string, unknown>[],
  createdEvents: [] as Record<string, unknown>[],
  updatedEvents: [] as { id: string; patch: Record<string, unknown> }[],
  deletedEventIds: [] as string[],
  failCalendarCreate: false,
}));

vi.mock("@/lib/google-calendar/client", () => ({
  getGoogleCalendarConfig: async () => h.cfg,
  saveGoogleCalendarConfig: async (c: Record<string, unknown>) => {
    h.saved.push(c);
  },
  listGoogleCalendarList: async () => h.googleCals,
  listGoogleEvents: async (o: { calendarId: string }) => {
    h.listedFor.push(o.calendarId);
    return { events: h.googleEvents[o.calendarId] ?? [], nextSyncToken: `tok-${o.calendarId}` };
  },
  listGoogleTaskLists: async () => [],
  listGoogleTasks: async () => [],
}));
vi.mock("@/lib/google-calendar/watch", () => ({ ensureGoogleCalendarWatches: async () => {} }));
vi.mock("@/lib/google-calendar/removed-calendars", () => ({
  listRemovedGoogleCalendarIds: async () => new Set(h.removed),
}));
vi.mock("@/lib/billing/access", () => ({
  billingGateError: async () => null,
  billingReadGateError: async () => null,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/db/calendars", () => ({
  listCalendars: async () => h.calendars.map((c) => ({ ...c })),
  listCalendarEvents: async () => h.events.map((e) => ({ ...e })),
  createCalendar: async (input: Record<string, unknown>) => {
    if (h.failCalendarCreate) return { error: "rls" };
    const c = { id: `cal-${h.calendars.length + 1}`, name: String(input.name), externalCalendarId: (input.externalCalendarId as string) ?? null };
    h.calendars.push(c);
    h.createdCalendars.push(input);
    return { data: { ...c } };
  },
  createCalendarEvent: async (input: Record<string, unknown>) => {
    const row = { ...input, id: `new-${h.events.length + 1}` } as Ev;
    h.events.push(row);
    h.createdEvents.push(input);
    return { data: row };
  },
  updateCalendarEvent: async (id: string, patch: Record<string, unknown>) => {
    h.updatedEvents.push({ id, patch });
    return { data: {} };
  },
}));
vi.mock("@/lib/supabase/server", () => {
  const builder = (table: string) => {
    let op = "select";
    let patch: Record<string, unknown> = {};
    const ids: string[] = [];
    const b: Record<string, unknown> = {
      update: (p: Record<string, unknown>) => {
        op = "update";
        patch = p;
        return b;
      },
      delete: () => {
        op = "delete";
        return b;
      },
      eq: (_c: string, v: string) => {
        ids.push(v);
        return b;
      },
      in: (_c: string, v: string[]) => {
        ids.push(...v);
        return b;
      },
      then: (resolve: (v: unknown) => void) => {
        if (table === "calendar_events" && op === "delete") {
          h.deletedEventIds.push(...ids);
          h.events = h.events.filter((e) => !ids.includes(e.id));
        }
        if (table === "calendars" && op === "update") {
          for (const c of h.calendars) {
            if (ids.includes(c.id) && patch.external_calendar_id) {
              c.externalCalendarId = String(patch.external_calendar_id);
            }
          }
        }
        return resolve({ data: null, error: null });
      },
    };
    return b;
  };
  return { createClient: async () => ({ from: builder }) };
});

const { syncGoogleCalendarAction } = await import(
  "@/app/dashboard/integrations/google-calendar-actions"
);

const gEvent = (id: string, summary = "פגישה", status?: string) => ({
  id,
  summary,
  status,
  start: { dateTime: "2026-11-01T10:00:00+02:00" },
  end: { dateTime: "2026-11-01T11:00:00+02:00" },
});

beforeEach(() => {
  h.cfg = { access_token: "a", refresh_token: "r", sync_tokens: { work: "tok-old" } };
  h.saved = [];
  h.googleCals = [{ id: "work", summary: "עבודה", accessRole: "owner" }];
  h.googleEvents = { work: [gEvent("g1"), gEvent("g2", "שנייה")] };
  h.listedFor = [];
  h.removed = new Set();
  h.calendars = [{ id: "local", name: "פגישות", externalCalendarId: null }];
  h.events = [];
  h.createdCalendars = [];
  h.createdEvents = [];
  h.updatedEvents = [];
  h.deletedEventIds = [];
  h.failCalendarCreate = false;
});

describe("importer — removed Google calendars", () => {
  it("does not re-create a removed calendar or import its events; keeps its sync token", async () => {
    h.removed = new Set(["work"]);
    const res = await syncGoogleCalendarAction();
    expect(res.error).toBeUndefined();
    expect(h.listedFor).toEqual([]);
    expect(h.createdCalendars).toEqual([]);
    expect(h.createdEvents).toEqual([]);
    expect((h.saved.at(-1)?.sync_tokens as Record<string, string>).work).toBe("tok-old");
  });

  it("other Google calendars keep syncing while one is removed", async () => {
    h.googleCals.push({ id: "home", summary: "בית", accessRole: "owner" });
    h.googleEvents.home = [gEvent("h1")];
    h.removed = new Set(["work"]);
    await syncGoogleCalendarAction();
    expect(h.listedFor).toEqual(["home"]);
    expect(h.createdEvents.map((e) => e.externalId)).toEqual(["h1"]);
  });

  it("a removal never turns into deleting a mirror that is back", async () => {
    h.calendars.push({ id: "m-work", name: "עבודה", externalCalendarId: "work" });
    h.events = [{ id: "e1", calendarId: "m-work", externalId: "g1", source: "google", sourceCalendarId: "work", title: "פגישה", startsAt: "2026-11-01T10:00:00+02:00", endsAt: "2026-11-01T11:00:00+02:00", allDay: false, description: "", location: "", createdAt: "2026-10-01" }];
    h.googleCals = []; // e.g. a Google hiccup listing nothing
    h.removed = new Set(["work"]);
    await syncGoogleCalendarAction();
    expect(h.deletedEventIds).toEqual([]);
  });
});

describe("importer — re-adding without duplicates", () => {
  it("restored mirror + events: only the new Google event is imported, no second mirror", async () => {
    h.calendars.push({ id: "m-work", name: "עבודה", externalCalendarId: "work" });
    h.events = [
      { id: "e1", calendarId: "m-work", externalId: "g1", source: "google", sourceCalendarId: "work", title: "פגישה", startsAt: "2026-11-01T10:00:00+02:00", endsAt: "2026-11-01T11:00:00+02:00", allDay: false, description: "", location: "", createdAt: "2026-10-01" },
    ];
    await syncGoogleCalendarAction();
    expect(h.createdCalendars).toEqual([]);
    expect(h.createdEvents.map((e) => e.externalId)).toEqual(["g2"]);
  });

  it("reconnect after removal (fresh config): mirror re-created once, each Google event imported once", async () => {
    h.cfg = { access_token: "a", refresh_token: "r" };
    await syncGoogleCalendarAction();
    await syncGoogleCalendarAction();
    expect(h.createdCalendars).toHaveLength(1);
    expect(h.createdEvents.map((e) => e.externalId).sort()).toEqual(["g1", "g2"]);
  });
});

describe("importer — local calendars are never touched", () => {
  const legacy = (over: Record<string, unknown> = {}): Ev => ({
    id: "loc-1",
    calendarId: "local",
    externalId: "g1",
    source: "google",
    sourceCalendarId: "primary",
    title: "ישן",
    startsAt: "2026-11-01T10:00:00+02:00",
    endsAt: "2026-11-01T11:00:00+02:00",
    allDay: false,
    description: "",
    location: "",
    createdAt: "2026-10-01",
    ...over,
  });

  it("a Google cancel doesn't delete a local event that carries that Google id", async () => {
    h.calendars.push({ id: "m-work", name: "עבודה", externalCalendarId: "work" });
    h.events = [legacy()];
    h.googleEvents.work = [gEvent("g1", "x", "cancelled")];
    await syncGoogleCalendarAction();
    expect(h.deletedEventIds).not.toContain("loc-1");
  });

  it("a Google edit neither updates nor pulls a local event into the Google mirror — and doesn't duplicate it", async () => {
    h.calendars.push({ id: "m-work", name: "עבודה", externalCalendarId: "work" });
    h.events = [legacy()];
    h.googleEvents.work = [gEvent("g1", "שונה בגוגל")];
    await syncGoogleCalendarAction();
    expect(h.updatedEvents.filter((u) => u.id === "loc-1")).toEqual([]);
    expect(h.createdEvents.map((e) => e.externalId)).not.toContain("g1");
  });

  it("Google events never fall back into a local calendar when no mirror can be made", async () => {
    h.failCalendarCreate = true;
    await syncGoogleCalendarAction();
    expect(h.createdEvents).toEqual([]);
  });
});
