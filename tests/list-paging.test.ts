import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Spec 8 §21 — PostgREST caps every response at `max_rows` (1,000 on hosted
 * Supabase). The team-wide lists behind the tasks, documents, calendar and
 * users screens used one unpaged select each, so a large team silently lost
 * everything past row 1,000. These run the real DAL functions against a fake
 * PostgREST that enforces the cap, and pin both halves of the fix: every row
 * comes back, and a small team still pays exactly one request.
 *
 * Supabase itself is stubbed (not the DAL's own exports) so the paging, the
 * ordering and the column fallbacks are the production code paths.
 */

type Call = {
  table: string;
  select?: string;
  count: boolean;
  range?: [number, number];
  orders: [string, boolean][];
  or?: string;
  nots: string[];
};

const db: {
  tables: Record<string, unknown[]>;
  maxRows: number;
  calls: Call[];
  failOnce: { table: string; message: string } | null;
} = { tables: {}, maxRows: 1000, calls: [], failOnce: null };

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getClaims: async () => ({
        data: { claims: { sub: "owner-1", email: "owner@example.com" } },
      }),
    },
    from: (table: string) => {
      const call: Call = { table, count: false, orders: [], nots: [] };
      const b: Record<string, unknown> = {};
      b.select = (cols: string, opts?: { count?: string }) => {
        call.select = cols;
        call.count = opts?.count === "exact";
        return b;
      };
      for (const m of ["eq", "neq", "in", "is", "gte", "lte", "gt", "lt"]) {
        b[m] = () => b;
      }
      b.not = (col: string, op: string, val: unknown) => {
        call.nots.push(`${col}.${op}.${String(val)}`);
        return b;
      };
      b.or = (f: string) => {
        call.or = f;
        return b;
      };
      b.order = (col: string, o?: { ascending?: boolean }) => {
        call.orders.push([col, o?.ascending !== false]);
        return b;
      };
      b.range = (from: number, to: number) => {
        call.range = [from, to];
        return b;
      };
      b.then = (
        resolve: (v: unknown) => unknown,
        reject: (e: unknown) => unknown,
      ) => {
        db.calls.push(call);
        if (db.failOnce?.table === table) {
          const message = db.failOnce.message;
          db.failOnce = null;
          return Promise.resolve({
            data: null,
            error: { message },
            count: null,
          }).then(resolve, reject);
        }
        const all = db.tables[table] ?? [];
        const [from, to] = call.range ?? [0, all.length - 1];
        const end = Math.min(to + 1, from + db.maxRows);
        return Promise.resolve({
          data: all.slice(from, end),
          error: null,
          count: call.count ? all.length : null,
        }).then(resolve, reject);
      };
      return b;
    },
  }),
}));

vi.mock("@/lib/billing/dal-gate", () => ({ crmReadAllowed: async () => true }));
vi.mock("@/lib/db/teams", () => ({
  getCurrentTeamId: async () => "team-1",
  getCurrentTeam: async () => ({
    id: "team-1",
    ownerUserId: "owner-1",
    name: "",
    slug: "",
    createdAt: "",
  }),
}));
vi.mock("@/lib/analytics/events", () => ({
  trackEventFireAndForget: vi.fn(),
  trackEvent: vi.fn(),
}));
vi.mock("@/lib/entitlements/server", () => ({
  checkAbsoluteQuota: vi.fn(),
  consumeMonthlyQuota: vi.fn(),
  refundMonthlyQuota: vi.fn(),
  requireFeature: vi.fn(),
}));
vi.mock("@/lib/db/password-hash", () => ({
  hashPassword: vi.fn(),
  verifyPassword: vi.fn(),
}));

const { listTasks, listOpenDatedTasks } = await import("@/lib/db/tasks");
const { listDocuments } = await import("@/lib/db/documents");
const { listCalendarEvents, listCalendarEventsAround } = await import(
  "@/lib/db/calendars"
);
const { listTeamMembers } = await import("@/lib/db/team");
const { listPipelineItems, listProjectLinks } = await import(
  "@/lib/db/pipelines"
);
const {
  listContacts,
  getContactMeetingCounts,
  getContactOpenTaskCounts,
  listContactStatusRows,
} = await import("@/lib/db/contacts");
const { listPickerContacts, getContactGroupMemberships } = await import(
  "@/lib/db/contact-groups"
);
const { getDashboardSnapshot } = await import("@/lib/db/dashboard");

const itemRows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `p${i}`,
    pipeline_id: "b1",
    title: `project ${i}`,
    description: "",
    stage_key: "new_lead",
    contact_id: i % 2 ? `c${i}` : null,
    contact_name: "",
    contact_phone: "",
    contact_email: "",
    source: "",
    assignee_id: null,
    assignee: "",
    priority: "בינונית",
    value_amount: null,
    deadline: null,
    follow_up_at: null,
    reminder_at: null,
    last_stage_change_at: "2026-09-01T00:00:00.000Z",
    position: 0,
    custom_fields: {},
    created_by: null,
    created_at: "2026-09-01T00:00:00.000Z",
  }));

const contactRows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `c${i}`,
    full_name: `contact ${i}`,
    company: "",
    type: "ליד",
    email: "",
    phone: "",
    status: "ליד חדש",
    linked_processes: "-",
    has_whatsapp: false,
    birthday: null,
    custom_fields: {},
    extended_info: null,
    utm: null,
    created_at: "2026-09-01T00:00:00.000Z",
  }));

const taskRows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `t${i}`,
    title: `task ${i}`,
    description: "",
    due_date: null,
    reminder_at: null,
    status: "פתוח",
    priority: "בינונית",
    assignee: "",
    linked_entity: "",
    linked_contact_id: null,
    linked_entity_type: "",
    custom_fields: {},
    created_at: "2026-09-01T00:00:00.000Z",
  }));

const docRows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `d${i}`,
    doc_number: `חתימה-${i}`,
    title: "",
    status: "טיוטה",
    recipients: null,
    recipient_contact_id: null,
    recipient_name: "",
    recipient_email: "",
    recipient_phone: "",
    signature_fields: null,
    created_at: "2026-09-01T00:00:00.000Z",
  }));

const eventRows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `e${i}`,
    calendar_id: "cal-1",
    title: `event ${i}`,
    description: "",
    location: "",
    starts_at: "2026-09-15T10:00:00.000Z",
    ends_at: "2026-09-15T11:00:00.000Z",
    all_day: false,
    reminder_minutes: 30,
    linked_entity: "",
    recurrence: "none",
    availability: "busy",
    created_at: "2026-09-01T00:00:00.000Z",
  }));

const memberRows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `m${i}`,
    full_name: `member ${i}`,
    email: `m${i}@example.com`,
    phone: "",
    avatar_url: "",
    role_id: null,
    role_name: "",
    status: "active",
    last_login_at: null,
    created_at: "2026-09-01T00:00:00.000Z",
  }));

const callsTo = (table: string) => db.calls.filter((c) => c.table === table);

beforeEach(() => {
  db.tables = {};
  db.maxRows = 1000;
  db.calls = [];
  db.failOnce = null;
});

describe("listTasks", () => {
  it("returns every task past the 1,000-row cap", async () => {
    db.tables.tasks = taskRows(2345);
    const tasks = await listTasks();
    expect(tasks).toHaveLength(2345);
    expect(tasks[2344].id).toBe("t2344");
    expect(callsTo("tasks")).toHaveLength(3);
  });

  it("costs a small team exactly one request", async () => {
    db.tables.tasks = taskRows(12);
    expect(await listTasks()).toHaveLength(12);
    expect(callsTo("tasks")).toHaveLength(1);
    expect(callsTo("tasks")[0].count).toBe(true);
  });

  it("orders deterministically so offset paging can't skip rows", async () => {
    db.tables.tasks = taskRows(3);
    await listTasks();
    expect(callsTo("tasks")[0].orders).toEqual([
      ["created_at", false],
      ["id", false],
    ]);
  });
});

describe("listOpenDatedTasks", () => {
  it("narrows to open, dated tasks in SQL", async () => {
    db.tables.tasks = taskRows(2);
    await listOpenDatedTasks();
    const nots = callsTo("tasks")[0].nots;
    expect(nots).toContain('status.in.("הושלם","בוטל")');
    expect(nots).toContain("due_date.is.null");
  });
});

describe("listDocuments", () => {
  it("returns every document past the cap", async () => {
    db.tables.documents = docRows(1500);
    expect(await listDocuments()).toHaveLength(1500);
    expect(callsTo("documents")).toHaveLength(2);
  });
});

describe("listTeamMembers", () => {
  it("returns every roster row past the cap", async () => {
    db.tables.team_members = memberRows(1001);
    expect(await listTeamMembers()).toHaveLength(1001);
    expect(callsTo("team_members")).toHaveLength(2);
  });
});

describe("listPipelineItems", () => {
  it("returns every project past the cap in counted pages", async () => {
    db.tables.pipeline_items = itemRows(2100);
    expect(await listPipelineItems()).toHaveLength(2100);
    expect(callsTo("pipeline_items").map((c) => c.count)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("costs a small team one request, in a total order", async () => {
    db.tables.pipeline_items = itemRows(5);
    await listPipelineItems();
    const calls = callsTo("pipeline_items");
    expect(calls).toHaveLength(1);
    expect(calls[0].orders).toEqual([
      ["position", true],
      ["created_at", false],
      ["id", true],
    ]);
  });
});

describe("listProjectLinks", () => {
  it("reads only the four link columns, paged", async () => {
    db.tables.pipeline_items = itemRows(1001);
    const links = await listProjectLinks();
    expect(links).toHaveLength(1001);
    expect(links[1]).toEqual({
      id: "p1",
      pipelineId: "b1",
      title: "project 1",
      contactId: "c1",
    });
    const calls = callsTo("pipeline_items");
    expect(calls[0].select).toBe("id, pipeline_id, title, contact_id");
    expect(calls).toHaveLength(2);
  });
});

describe("contacts screen reads", () => {
  it("listContacts: one request for a small book, every row past the cap", async () => {
    db.tables.contacts = contactRows(40);
    expect(await listContacts()).toHaveLength(40);
    expect(callsTo("contacts")).toHaveLength(1);

    db.calls = [];
    db.tables.contacts = contactRows(1500);
    expect(await listContacts()).toHaveLength(1500);
    expect(callsTo("contacts")).toHaveLength(2);
  });

  it("counts open tasks per contact from one column, narrowed in SQL", async () => {
    db.tables.tasks = Array.from({ length: 1200 }, (_, i) => ({
      id: `t${i}`,
      linked_contact_id: i < 1100 ? "c1" : "c2",
    }));
    expect(await getContactOpenTaskCounts()).toEqual({ c1: 1100, c2: 100 });
    const call = callsTo("tasks")[0];
    expect(call.select).toBe("id, linked_contact_id");
    expect(call.nots).toContain("linked_contact_id.is.null");
    expect(call.nots).toContain('status.in.("הושלם","בוטל")');
  });

  it("counts meetings per contact past the cap", async () => {
    db.tables.contact_meetings = Array.from({ length: 1001 }, (_, i) => ({
      id: `m${i}`,
      contact_id: i % 2 ? "a" : "b",
    }));
    expect(await getContactMeetingCounts()).toEqual({ a: 500, b: 501 });
    expect(callsTo("contact_meetings")).toHaveLength(2);
  });

  it("re-sync reads id + status only, and nothing for no names", async () => {
    db.tables.contacts = [{ id: "c1", status: "חדש" }];
    expect(await listContactStatusRows([])).toEqual([]);
    expect(callsTo("contacts")).toHaveLength(0);
    expect(await listContactStatusRows(["חדש"])).toEqual([
      { id: "c1", status: "חדש" },
    ]);
    expect(callsTo("contacts")[0].select).toBe("id, status");
  });
});

describe("contact group reads", () => {
  it("cost a small team one request each", async () => {
    db.tables.contacts = contactRows(3);
    db.tables.contact_group_members = [{ group_id: "g1", contact_id: "c1" }];
    expect(await listPickerContacts()).toHaveLength(3);
    expect(await getContactGroupMemberships()).toEqual({ c1: ["g1"] });
    expect(callsTo("contacts")).toHaveLength(1);
    expect(callsTo("contact_group_members")).toHaveLength(1);
  });
});

describe("dashboard window reads", () => {
  it("page the project, task and meeting windows past the cap", async () => {
    db.tables.pipelines = [
      {
        id: "b1",
        name: "board",
        description: "",
        stages: null,
        field_defs: [],
        position: 0,
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ];
    db.tables.pipeline_items = itemRows(1500);
    db.tables.tasks = taskRows(1200);
    db.tables.calendar_events = eventRows(1100);
    await getDashboardSnapshot();

    const windowed = (table: string) => callsTo(table).filter((c) => c.or);
    const items = windowed("pipeline_items");
    expect(items).toHaveLength(2);
    expect(items[0].count).toBe(true);
    expect(items[0].orders.at(-1)).toEqual(["id", true]);
    expect(windowed("tasks")).toHaveLength(2);
    const events = windowed("calendar_events");
    expect(events).toHaveLength(2);
    expect(events[0].orders).toEqual([
      ["starts_at", true],
      ["id", true],
    ]);
  });
});

describe("calendar events", () => {
  it("returns every event past the cap, ordered by start then id", async () => {
    db.tables.calendar_events = eventRows(1200);
    expect(await listCalendarEvents()).toHaveLength(1200);
    const calls = callsTo("calendar_events");
    expect(calls).toHaveLength(2);
    expect(calls[0].orders).toEqual([
      ["starts_at", true],
      ["id", true],
    ]);
  });

  it("narrows a single-day read to a window plus recurring events", async () => {
    db.tables.calendar_events = eventRows(2);
    await listCalendarEventsAround(new Date(2026, 8, 15, 12));
    const filter = callsTo("calendar_events")[0].or ?? "";
    expect(filter).toContain("ends_at.gt.");
    expect(filter).toContain("recurrence.neq.none");
  });

  // Last: the fallback flips a module-level flag for the rest of the process.
  it("still falls back when an optional column is missing", async () => {
    db.tables.calendar_events = eventRows(3);
    db.failOnce = {
      table: "calendar_events",
      message: 'column "participants" does not exist',
    };
    expect(await listCalendarEvents()).toHaveLength(3);
    const calls = callsTo("calendar_events");
    expect(calls).toHaveLength(2);
    expect(calls[1].select).not.toContain("participants");
  });
});
