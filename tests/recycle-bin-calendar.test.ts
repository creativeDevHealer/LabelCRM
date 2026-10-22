import { describe, it, expect, vi, beforeEach } from "vitest";
import type { RestoredItem } from "@/lib/recycle-bin/engine";

/**
 * Recycle Bin — restored calendar events and Google Calendar:
 *   · Google copy deleted with the event → re-created through the normal push
 *     path (new Google id stamped on the row);
 *   · no Google connection → restored in Label only, with a warning;
 *   · Google copy never deleted → the original id is kept and the pull-sync
 *     tombstone is lifted.
 * Plus the purge cron's CRON_SECRET check.
 */

const g = vi.hoisted(() => ({
  cfg: null as null | { calendar_id?: string; deleted_external_ids?: string[] },
  saved: [] as unknown[],
  pushed: [] as unknown[],
  stamped: [] as unknown[],
  pushResult: { externalId: "g-new", sourceCalendarId: "primary" } as unknown,
}));

vi.mock("@/lib/google-calendar/client", () => ({
  getGoogleCalendarConfig: async () => g.cfg,
  saveGoogleCalendarConfig: async (c: unknown) => {
    g.saved.push(c);
  },
}));
vi.mock("@/lib/google-calendar/push", () => ({
  pushCreateToGoogle: async (event: unknown) => {
    g.pushed.push(event);
    return g.pushResult;
  },
}));
vi.mock("@/lib/db/calendars", () => ({
  listCalendars: async () => [{ id: "cal-1" }],
  rowToEvent: (r: Record<string, unknown>) => ({ id: r.id, title: r.title, calendarId: r.calendar_id }),
  updateCalendarEvent: async (id: string, patch: unknown) => {
    g.stamped.push({ id, patch });
    return { data: {} };
  },
}));

const { resyncRestoredCalendarEvents } = await import("@/lib/recycle-bin/calendar-google");

function item(meta: Record<string, unknown>, externalId: string | null = "g-old"): RestoredItem {
  return {
    binId: "b-1",
    entityType: "calendar_event",
    entityId: "e-1",
    row: { id: "e-1", title: "פגישה", calendar_id: "cal-1", external_id: meta.googleDeleted ? null : externalId },
    originalRow: { id: "e-1", title: "פגישה", external_id: externalId },
    children: {},
    meta,
  };
}

beforeEach(() => {
  g.cfg = { calendar_id: "primary", deleted_external_ids: ["g-old", "g-other"] };
  g.saved = [];
  g.pushed = [];
  g.stamped = [];
  g.pushResult = { externalId: "g-new", sourceCalendarId: "primary" };
});

describe("resyncRestoredCalendarEvents", () => {
  it("re-creates a deleted Google copy and stamps the new Google id", async () => {
    const warnings = await resyncRestoredCalendarEvents([item({ googleDeleted: true })]);
    expect(warnings).toEqual([]);
    expect(g.pushed).toHaveLength(1);
    expect(g.stamped).toEqual([
      { id: "e-1", patch: { externalId: "g-new", source: "google", sourceCalendarId: "primary" } },
    ]);
  });

  it("restores in Label only when Google is not connected", async () => {
    g.cfg = null;
    const warnings = await resyncRestoredCalendarEvents([item({ googleDeleted: true })]);
    expect(g.pushed).toEqual([]);
    expect(warnings[0]).toContain("Label בלבד");
  });

  it("reports a failed Google re-create without failing the restore", async () => {
    g.pushResult = null;
    const warnings = await resyncRestoredCalendarEvents([item({ googleDeleted: true })]);
    expect(warnings[0]).toContain("נכשלה");
    expect(g.stamped).toEqual([]);
  });

  it("keeps the original Google id and lifts its tombstone when the copy still exists", async () => {
    const warnings = await resyncRestoredCalendarEvents([item({ googleDeleted: false })]);
    expect(warnings).toEqual([]);
    expect(g.pushed).toEqual([]);
    expect(g.saved).toEqual([{ calendar_id: "primary", deleted_external_ids: ["g-other"] }]);
  });

  it("ignores events that were never synced", async () => {
    const warnings = await resyncRestoredCalendarEvents([item({ googleDeleted: true }, null)]);
    expect(warnings).toEqual([]);
    expect(g.pushed).toEqual([]);
    expect(g.saved).toEqual([]);
  });
});

describe("recycle-bin purge cron", () => {
  it("rejects requests without the cron secret", async () => {
    const prev = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "s3cret";
    vi.doMock("@/lib/supabase/admin", () => ({ tryCreateAdminClient: () => null }));
    vi.doMock("@/lib/observability/report", () => ({ reportError: vi.fn() }));
    const { GET } = await import("@/app/api/cron/recycle-bin-purge/route");
    const res = await GET(new Request("http://localhost/api/cron/recycle-bin-purge"));
    expect(res.status).toBe(401);
    const ok = await GET(
      new Request("http://localhost/api/cron/recycle-bin-purge", {
        headers: { authorization: "Bearer s3cret" },
      }),
    );
    // Authorized, but no service role configured in the test env.
    expect(ok.status).toBe(500);
    if (prev === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prev;
  });
});
