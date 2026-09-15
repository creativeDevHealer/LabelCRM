import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Contact } from "@/lib/db/contact-types";
import type { Task } from "@/lib/db/task-types";

/**
 * Spec 8 §4.3 — the assistant's four quick actions, end to end at the tool
 * layer. Each action's seed prompt lands on one tool; these pin that the tool
 * answers correctly at the hours the old server-local windows got wrong.
 */

const listTasks = vi.fn();
const listContacts = vi.fn();
const listCalendarEvents = vi.fn();
const ensureDefaultCalendar = vi.fn();
const createCalendarEvent = vi.fn();
const createTask = vi.fn();

vi.mock("@/lib/db/tasks", () => ({
  listTasks: () => listTasks(),
  createTask: (input: unknown) => createTask(input),
  updateTask: vi.fn(),
  deleteTasks: vi.fn(),
}));
vi.mock("@/lib/db/calendars", () => ({
  listCalendarEvents: () => listCalendarEvents(),
  ensureDefaultCalendar: () => ensureDefaultCalendar(),
  createCalendarEvent: (input: unknown) => createCalendarEvent(input),
  deleteCalendarEvent: vi.fn(),
}));
vi.mock("@/lib/db/contacts", () => ({
  listContacts: () => listContacts(),
  createContact: vi.fn(),
  updateContact: vi.fn(),
}));
// The rest of the DAL is irrelevant here; stub it so the import graph stays
// cheap (same approach as ai-contacts-list.test.ts).
vi.mock("@/lib/db/pipelines", () => ({}));
vi.mock("@/lib/db/documents", () => ({}));
vi.mock("@/lib/db/contact-children", () => ({ createContactActivity: vi.fn() }));
vi.mock("@/lib/db/notifications", () => ({}));
vi.mock("@/lib/db/billing", () => ({}));

const { executeToolCall } = await import("@/lib/ai/tools");
const { ASSISTANT_QUICK_ACTIONS } = await import(
  "@/components/dashboard/assistant/quick-actions"
);

const call = (name: string, args: Record<string, unknown> = {}) =>
  executeToolCall(name, JSON.stringify(args));

function task(over: Partial<Task> = {}): Task {
  return {
    id: crypto.randomUUID(),
    title: "משימה",
    description: "",
    dueDate: null,
    reminderAt: null,
    status: "פתוח",
    priority: "בינונית",
    assignee: "",
    linkedEntity: "",
    linkedEntityType: "",
    linkedContactId: null,
    customFields: {},
    createdAt: "2026-09-01T00:00:00Z",
    ...over,
  } as Task;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // 03:30 Tuesday 15 Sep in Israel — after the hour the old `this_week`
  // filter started dropping tasks due today.
  vi.setSystemTime(new Date("2026-09-15T00:30:00Z"));
  for (const fn of [
    listTasks,
    listContacts,
    listCalendarEvents,
    ensureDefaultCalendar,
    createCalendarEvent,
    createTask,
  ]) {
    fn.mockReset();
  }
});

afterEach(() => vi.useRealTimers());

describe("the quick-action list", () => {
  it("is exactly the four §4.3 actions, in order", () => {
    expect(ASSISTANT_QUICK_ACTIONS.map((a) => a.label)).toEqual([
      "המשימות הקרובות שלי",
      "צור פגישה חדשה",
      "כמה לידים נכנסו השבוע?",
      "צור משימה חדשה",
    ]);
  });

  it("gives every action a prompt to send", () => {
    for (const a of ASSISTANT_QUICK_ACTIONS) expect(a.seed.trim()).not.toBe("");
  });
});

describe("המשימות הקרובות שלי → tasks_list due=this_week", () => {
  it("keeps tasks due today after 03:00 Israel time", async () => {
    listTasks.mockResolvedValue([
      task({ title: "היום", dueDate: "2026-09-15" }),
      task({ title: "בעוד שבוע", dueDate: "2026-09-22" }),
      task({ title: "רחוק", dueDate: "2026-09-30" }),
      task({ title: "באיחור", dueDate: "2026-09-14" }),
      task({ title: "הושלמה", dueDate: "2026-09-16", status: "הושלם" }),
    ]);
    const res = await call("tasks_list", { status: "open", due: "this_week" });
    const titles = (res.result as { tasks: { title: string }[] }).tasks.map(
      (t) => t.title,
    );
    expect(titles).toEqual(["היום", "בעוד שבוע"]);
  });

  it("sorts soonest-due first so `limit` cuts the far end", async () => {
    listTasks.mockResolvedValue([
      task({ title: "ג", dueDate: "2026-09-20" }),
      task({ title: "א", dueDate: "2026-09-15" }),
      task({ title: "ב", dueDate: "2026-09-17" }),
    ]);
    const res = await call("tasks_list", { due: "this_week", limit: 2 });
    const out = res.result as { total: number; tasks: { title: string }[] };
    expect(out.tasks.map((t) => t.title)).toEqual(["א", "ב"]);
    expect(out.total).toBe(3);
  });

  it("resolves 'today' on the Israel date while UTC is still yesterday", async () => {
    vi.setSystemTime(new Date("2026-09-14T22:30:00Z")); // 01:30 Tue in Israel
    listTasks.mockResolvedValue([
      task({ title: "שלישי", dueDate: "2026-09-15" }),
      task({ title: "שני", dueDate: "2026-09-14" }),
    ]);
    const res = await call("tasks_list", { due: "today" });
    const titles = (res.result as { tasks: { title: string }[] }).tasks.map(
      (t) => t.title,
    );
    expect(titles).toEqual(["שלישי"]);
  });
});

describe("צור פגישה חדשה → meetings_create", () => {
  beforeEach(() => {
    ensureDefaultCalendar.mockResolvedValue({ id: "cal-1" });
    createCalendarEvent.mockImplementation(async (input: { startsAt: string }) => ({
      data: { id: "ev-1", title: "פגישה", startsAt: input.startsAt },
    }));
  });

  it("is refused until the user confirms", async () => {
    const res = await call("meetings_create", {
      title: "פגישה",
      startsAt: "2026-09-20T14:00:00",
    });
    expect(res.mutated).toBe(false);
    expect(createCalendarEvent).not.toHaveBeenCalled();
  });

  it("books the time the user said, in Israel time", async () => {
    const res = await call("meetings_create", {
      title: "פגישה",
      startsAt: "2026-09-20T14:00:00",
      userConfirmed: true,
    });
    expect(res.mutated).toBe(true);
    const input = createCalendarEvent.mock.calls[0][0] as {
      startsAt: string;
      endsAt: string;
    };
    expect(new Date(input.startsAt).toISOString()).toBe(
      "2026-09-20T11:00:00.000Z",
    );
    // Default one-hour duration, measured from the pinned start.
    expect(new Date(input.endsAt).toISOString()).toBe(
      "2026-09-20T12:00:00.000Z",
    );
  });

  it("pins an explicit end time too", async () => {
    await call("meetings_create", {
      title: "פגישה",
      startsAt: "2026-12-20T14:00:00",
      endsAt: "2026-12-20T14:30:00",
      userConfirmed: true,
    });
    const input = createCalendarEvent.mock.calls[0][0] as { endsAt: string };
    expect(new Date(input.endsAt).toISOString()).toBe(
      "2026-12-20T12:30:00.000Z",
    );
  });
});

describe("meetings_list range=today", () => {
  it("covers the Israel day, not the UTC one", async () => {
    vi.setSystemTime(new Date("2026-09-14T22:30:00Z")); // 01:30 Tue in Israel
    listCalendarEvents.mockResolvedValue(
      [
        ["אתמול בלילה", "2026-09-14T20:30:00Z"], // 23:30 Mon
        ["אחרי חצות", "2026-09-14T21:30:00Z"], // 00:30 Tue
        ["ערב", "2026-09-15T20:30:00Z"], // 23:30 Tue
        ["מחר", "2026-09-15T21:30:00Z"], // 00:30 Wed
      ].map(([title, startsAt]) => ({
        id: title,
        title,
        startsAt,
        endsAt: startsAt,
        linkedEntity: "",
        location: "",
        source: "local",
      })),
    );
    const res = await call("meetings_list", { range: "today" });
    const titles = (res.result as { meetings: { title: string }[] }).meetings.map(
      (m) => m.title,
    );
    expect(titles).toEqual(["אחרי חצות", "ערב"]);
  });
});

describe("כמה לידים נכנסו השבוע? → contacts_list type=ליד created=this_week", () => {
  it("counts from Israel midnight on Sunday", async () => {
    vi.setSystemTime(new Date("2026-09-12T22:30:00Z")); // 01:30 Sun in Israel
    const lead = (createdAt: string, type: Contact["type"] = "ליד") =>
      ({ id: createdAt, fullName: "ליד", type, createdAt, utm: {} }) as Contact;
    listContacts.mockResolvedValue([
      lead("2026-09-12T21:15:00Z"), // 00:15 Sun — the overnight import
      lead("2026-09-12T20:45:00Z"), // 23:45 Sat — last week
      lead("2026-09-12T22:00:00Z", "לקוח"), // this week, but a client
    ]);
    const res = await call("contacts_list", {
      type: "ליד",
      created: "this_week",
    });
    expect((res.result as { total: number }).total).toBe(1);
  });
});

describe("צור משימה חדשה → tasks_create", () => {
  it("creates the task once confirmed", async () => {
    createTask.mockResolvedValue({ data: { id: "t-1", title: "להתקשר" } });
    const refused = await call("tasks_create", { title: "להתקשר" });
    expect(refused.mutated).toBe(false);
    expect(createTask).not.toHaveBeenCalled();

    const res = await call("tasks_create", {
      title: "להתקשר",
      dueDate: "2026-09-16",
      userConfirmed: true,
    });
    expect(res.mutated).toBe(true);
    expect(createTask).toHaveBeenCalledWith(
      expect.objectContaining({ title: "להתקשר", dueDate: "2026-09-16" }),
    );
  });
});
