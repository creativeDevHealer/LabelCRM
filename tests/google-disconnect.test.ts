import { beforeEach, describe, expect, it, vi } from "vitest";

/* ---------------------------------------------------------------------------
 * In-memory stand-in for the slice of supabase-js the disconnect uses.
 * ------------------------------------------------------------------------- */

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

let tables: Tables;
let hasOrigin: boolean;
let failOn: { table: string; op: string } | null;

function matchOr(row: Row, expr: string): boolean {
  return expr.split(",").some((clause) => {
    const [col, op, ...rest] = clause.split(".");
    const val = rest.join(".");
    if (op === "eq") return String(row[col]) === val;
    if (op === "neq") return row[col] !== val;
    if (op === "is" && val === "null") return row[col] == null;
    if (op === "not" && val === "is.null") return row[col] != null;
    throw new Error(`unsupported or: ${clause}`);
  });
}

function query(table: string) {
  let op: "select" | "delete" | "update" = "select";
  let cols = "*";
  let patch: Row = {};
  let opts: { count?: string; head?: boolean } = {};
  const filters: ((r: Row) => boolean)[] = [];
  let limit = Infinity;

  const b = {
    select(c = "*", o: typeof opts = {}) {
      cols = c;
      opts = o;
      return b;
    },
    delete(o: typeof opts = {}) {
      op = "delete";
      opts = o;
      return b;
    },
    update(p: Row) {
      op = "update";
      patch = p;
      return b;
    },
    eq(c: string, v: unknown) {
      filters.push((r) => r[c] === v);
      return b;
    },
    in(c: string, vs: unknown[]) {
      filters.push((r) => vs.includes(r[c]));
      return b;
    },
    like(c: string, pat: string) {
      const needle = pat.replaceAll("%", "");
      filters.push((r) => typeof r[c] === "string" && (r[c] as string).includes(needle));
      return b;
    },
    or(expr: string) {
      filters.push((r) => matchOr(r, expr));
      return b;
    },
    limit(n: number) {
      limit = n;
      return b;
    },
    then(resolve: (v: unknown) => void) {
      resolve(run());
    },
  };

  function run() {
    const mentionsOrigin = cols.includes("origin") || "origin" in patch;
    if (!hasOrigin && (mentionsOrigin || usesOriginFilter)) {
      return { data: null, error: { message: `column ${table}.origin does not exist` }, count: null };
    }
    if (failOn && failOn.table === table && failOn.op === op) {
      return { data: null, error: { message: "boom" }, count: null };
    }
    const rows = tables[table] ?? [];
    const hit = rows.filter((r) => filters.every((f) => f(r))).slice(0, limit);
    if (op === "delete") {
      tables[table] = rows.filter((r) => !hit.includes(r));
      return { data: null, error: null, count: hit.length };
    }
    if (op === "update") {
      for (const r of hit) Object.assign(r, patch);
      return { data: null, error: null, count: hit.length };
    }
    return {
      data: opts.head ? null : hit.map((r) => ({ ...r })),
      error: null,
      count: hit.length,
    };
  }

  // `.eq("origin", …)` must fail like PostgREST when the column is missing.
  let usesOriginFilter = false;
  const eq = b.eq;
  b.eq = (c: string, v: unknown) => {
    if (c === "origin") usesOriginFilter = true;
    return eq(c, v);
  };
  return b;
}

const supabase = {
  from: (t: string) => query(t),
  auth: { getClaims: async () => ({ data: { claims: { sub: "u1" } } }) },
};

const googleClient = vi.hoisted(() => ({
  getGoogleCalendarConfig: vi.fn(),
  disconnectGoogleCalendar: vi.fn(),
  saveGoogleCalendarConfig: vi.fn(),
  refreshAccessToken: vi.fn(),
  revokeGoogleToken: vi.fn(),
  stopGoogleWatchChannel: vi.fn(),
}));
const integrations = vi.hoisted(() => ({ disconnectUserIntegration: vi.fn() }));

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => supabase }));
vi.mock("@/lib/google-calendar/client", () => googleClient);
vi.mock("@/lib/db/integrations", () => integrations);

const { disconnectGoogleAccount } = await import("@/lib/google-calendar/disconnect");

const CFG = {
  access_token: "at",
  refresh_token: "rt",
  expiry: Date.now() + 3_600_000,
  calendar_id: "primary",
  watch_channels: { ch1: { calendarId: "primary", resourceId: "r1", expiration: 0 } },
};

function seed() {
  tables = {
    calendars: [
      // Label calendar.
      { id: "c-local", user_id: "u1", external_calendar_id: null, origin: "crm" },
      // Google calendar holding only Google meetings → removed.
      { id: "c-gwork", user_id: "u1", external_calendar_id: "work@g", origin: "google" },
      // Google calendar where the user also created a meeting in Label → kept.
      { id: "c-gprimary", user_id: "u1", external_calendar_id: "primary", origin: "google" },
      // Another user's Google calendar → untouched.
      { id: "c-other", user_id: "u2", external_calendar_id: "x@g", origin: "google" },
    ],
    calendar_events: [
      { id: "e-local", user_id: "u1", calendar_id: "c-local", source: "local", origin: "crm", external_id: null },
      // Created in Label, pushed to Google from a Label calendar.
      { id: "e-pushed", user_id: "u1", calendar_id: "c-local", source: "google", origin: "crm", external_id: "g-1" },
      // Created in Label inside a Google calendar.
      { id: "e-in-gcal", user_id: "u1", calendar_id: "c-gprimary", source: "google", origin: "crm", external_id: "g-2" },
      // Imported from Google.
      { id: "e-imp-1", user_id: "u1", calendar_id: "c-gwork", source: "google", origin: "google", external_id: "g-3" },
      { id: "e-imp-2", user_id: "u1", calendar_id: "c-gprimary", source: "google", origin: "google", external_id: "g-4" },
      // Pre-spec-9.1 legacy import.
      { id: "e-legacy", user_id: "u1", calendar_id: "c-local", source: "local", origin: "crm", external_id: null, linked_entity: "gcal:abc" },
      // Someone else's Google meeting.
      { id: "e-other", user_id: "u2", calendar_id: "c-other", source: "google", origin: "google", external_id: "g-9" },
    ],
  };
}

const ids = (t: string) => (tables[t] ?? []).map((r) => r.id).sort();

beforeEach(() => {
  seed();
  hasOrigin = true;
  failOn = null;
  vi.clearAllMocks();
  googleClient.getGoogleCalendarConfig.mockResolvedValue(CFG);
});

describe("disconnectGoogleAccount", () => {
  it("removes what came from Google and keeps what was created in Label", async () => {
    const res = await disconnectGoogleAccount();

    expect(res.deleted).toBe(3); // e-imp-1, e-imp-2, e-legacy
    expect(ids("calendar_events")).toEqual(["e-in-gcal", "e-local", "e-other", "e-pushed"]);
    // Kept Label meetings are no longer synced, but keep their Google id.
    const pushed = tables.calendar_events.find((e) => e.id === "e-pushed")!;
    expect(pushed.source).toBe("local");
    expect(pushed.external_id).toBe("g-1");
    // Empty Google calendar removed; the one with a Label meeting becomes a
    // Label calendar; another user's calendar is untouched.
    expect(ids("calendars")).toEqual(["c-gprimary", "c-local", "c-other"]);
    const kept = tables.calendars.find((c) => c.id === "c-gprimary")!;
    expect(kept.external_calendar_id).toBeNull();
    expect(kept.origin).toBe("crm");
    expect(tables.calendar_events.find((e) => e.id === "e-other")!.source).toBe("google");
  });

  it("switches the connection off, releases the grant and drops Gmail", async () => {
    await disconnectGoogleAccount();
    expect(googleClient.disconnectGoogleCalendar).toHaveBeenCalledOnce();
    expect(googleClient.stopGoogleWatchChannel).toHaveBeenCalledWith({
      accessToken: "at",
      channelId: "ch1",
      resourceId: "r1",
    });
    expect(googleClient.revokeGoogleToken).toHaveBeenCalledWith("rt");
    expect(integrations.disconnectUserIntegration).toHaveBeenCalledWith("gmail");
    expect(googleClient.saveGoogleCalendarConfig).not.toHaveBeenCalled();
  });

  it("restores the connection when the cleanup fails", async () => {
    failOn = { table: "calendars", op: "delete" };
    await expect(disconnectGoogleAccount()).rejects.toThrow("boom");
    expect(googleClient.saveGoogleCalendarConfig).toHaveBeenCalledWith(CFG);
    expect(googleClient.revokeGoogleToken).not.toHaveBeenCalled();
    expect(integrations.disconnectUserIntegration).not.toHaveBeenCalled();
  });

  it("still cleans up leftovers when Google is already disconnected", async () => {
    googleClient.getGoogleCalendarConfig.mockResolvedValue(null);
    const res = await disconnectGoogleAccount();
    expect(res.deleted).toBe(3);
    expect(googleClient.disconnectGoogleCalendar).not.toHaveBeenCalled();
    expect(googleClient.revokeGoogleToken).not.toHaveBeenCalled();
  });

  it("falls back to the calendar rule before the origin migration is applied", async () => {
    hasOrigin = false;
    for (const t of Object.values(tables)) for (const r of t) delete r.origin;
    const res = await disconnectGoogleAccount();
    // Without `origin`, a synced meeting in a Google calendar counts as
    // imported (e-in-gcal is lost); one in a Label calendar is kept.
    expect(res.deleted).toBe(4);
    expect(ids("calendar_events")).toEqual(["e-local", "e-other", "e-pushed"]);
    expect(tables.calendar_events.find((e) => e.id === "e-pushed")!.source).toBe("local");
    expect(ids("calendars")).toEqual(["c-local", "c-other"]);
  });
});
