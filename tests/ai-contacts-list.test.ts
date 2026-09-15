import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Contact } from "@/lib/db/contact-types";

/**
 * Client report (2026-08-11): asked "how many leads came in today?" and "how
 * many contacts do you see?", the assistant answered that the workspace had
 * none — while the CRM held contacts the whole time.
 *
 * Cause: contacts had only `contacts_search`, which requires a query string.
 * With no name to search for, the model called it with "" and the tool
 * returned `{ contacts: [] }` — which reads as "you have no contacts".
 * (Tasks already had `tasks_list`; contacts had no equivalent.)
 *
 * These tests pin the new `contacts_list` tool and the empty-query fallback.
 */

const listContacts = vi.fn();
const updateContact = vi.fn();
const listContactStatuses = vi.fn();

vi.mock("@/lib/db/contacts", () => ({
  listContacts: () => listContacts(),
  createContact: vi.fn(),
  // Dev Corrections §43 — contacts_update joined the tool registry, so the
  // module mock has to carry it or the named import resolves to undefined.
  updateContact: (...args: unknown[]) => updateContact(...args),
}));

// Spec 8 §10 — contacts_update validates statuses against the team's list.
vi.mock("@/lib/db/contact-statuses", () => ({
  listContactStatuses: () => listContactStatuses(),
}));

// The tools module pulls in the whole CRM DAL; stub the rest so the import
// graph stays cheap and this test only exercises the contact tools.
vi.mock("@/lib/db/tasks", () => ({}));
vi.mock("@/lib/db/pipelines", () => ({}));
vi.mock("@/lib/db/calendars", () => ({}));
vi.mock("@/lib/db/documents", () => ({}));
vi.mock("@/lib/db/contact-children", () => ({ createContactActivity: vi.fn() }));
vi.mock("@/lib/db/notifications", () => ({}));
vi.mock("@/lib/db/billing", () => ({}));

const { executeToolCall, CRM_TOOLS } = await import("@/lib/ai/tools");

function contact(over: Partial<Contact> = {}): Contact {
  return {
    id: crypto.randomUUID(),
    fullName: "דנה כהן",
    company: "",
    type: "ליד",
    email: "",
    phone: "",
    status: "חדש",
    linkedProcesses: "",
    hasWhatsapp: false,
    birthday: null,
    customFields: {},
    extendedInfo: {} as Contact["extendedInfo"],
    utm: { platform: "Facebook", source: "camp-1" } as Contact["utm"],
    createdAt: new Date().toISOString(),
    ...over,
  };
}

const call = (name: string, args: Record<string, unknown> = {}) =>
  executeToolCall(name, JSON.stringify(args));

beforeEach(() => listContacts.mockReset());

describe("contacts_list tool", () => {
  it("is exposed to the model", () => {
    // Without a registered tool the model cannot answer a count question at
    // all, whatever the executor does.
    // The union includes a custom-tool variant with no `function` member, so
    // narrow rather than assert the shape.
    const names = CRM_TOOLS.flatMap((t) =>
      t.type === "function" ? [t.function.name] : [],
    );
    expect(names).toContain("contacts_list");
  });

  it("reports the real total, not the page size", async () => {
    // The reported number must be the full match count — answering "how many"
    // with the row cap is the same class of wrong answer as reporting zero.
    listContacts.mockResolvedValue(
      Array.from({ length: 37 }, () => contact()),
    );
    const res = await call("contacts_list", { limit: 5 });
    const out = res.result as { total: number; returned: number };
    expect(out.total).toBe(37);
    expect(out.returned).toBe(5);
    expect(res.summary).toContain("37");
  });

  it("filters by contact type so 'how many leads' excludes clients", async () => {
    listContacts.mockResolvedValue([
      contact({ type: "ליד" }),
      contact({ type: "ליד" }),
      contact({ type: "לקוח" }),
    ]);
    const res = await call("contacts_list", { type: "ליד" });
    expect((res.result as { total: number }).total).toBe(2);
  });

  // Spec 8 §4.3 — days are Israel days, so these pin the clock to 01:30 Israel
  // time (22:30 UTC the previous day) instead of trusting the machine's zone.
  it("counts only today's contacts for created='today'", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-14T22:30:00Z"));
    try {
      listContacts.mockResolvedValue([
        contact({ createdAt: "2026-09-14T22:20:00Z" }), // 01:20 local
        // 00:30 local — the case a UTC day boundary would wrongly exclude in
        // Israel, and exactly when the overnight Facebook import runs.
        contact({ createdAt: "2026-09-14T21:30:00Z" }),
        contact({ createdAt: "2026-09-14T20:30:00Z" }), // 23:30 yesterday
      ]);

      const res = await call("contacts_list", { created: "today" });
      expect((res.result as { total: number }).total).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds created='yesterday' on both sides", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-14T22:30:00Z"));
    try {
      listContacts.mockResolvedValue([
        contact({ createdAt: "2026-09-14T22:20:00Z" }), // today
        contact({ createdAt: "2026-09-14T20:30:00Z" }), // yesterday 23:30
        contact({ createdAt: "2026-09-13T20:30:00Z" }), // two days ago 23:30
      ]);

      const res = await call("contacts_list", { created: "yesterday" });
      expect((res.result as { total: number }).total).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("surfaces the attribution so 'how many came from Facebook' is answerable", async () => {
    listContacts.mockResolvedValue([contact()]);
    const res = await call("contacts_list", {});
    const rows = (res.result as { contacts: { source: string }[] }).contacts;
    expect(rows[0].source).toBe("Facebook");
  });
});

describe("contacts_search with no query", () => {
  it("falls back to listing instead of reporting an empty workspace", async () => {
    // The exact failure the client hit: no search term, so the old code
    // returned [] and the model said "you have no contacts".
    listContacts.mockResolvedValue([contact(), contact()]);
    const res = await call("contacts_search", { query: "" });
    expect((res.result as { total: number }).total).toBe(2);
    expect(res.summary).not.toContain("ריק");
  });

  it("still narrows to real matches when a query is given", async () => {
    listContacts.mockResolvedValue([
      contact({ fullName: "דנה כהן" }),
      contact({ fullName: "משה לוי" }),
    ]);
    const res = await call("contacts_search", { query: "משה" });
    const out = res.result as { count: number };
    expect(out.count).toBe(1);
  });
});

describe("contacts_update status (Spec 8 §10)", () => {
  const TEAM_STATUSES = [
    { id: "1", name: "ליד חדש", systemType: "start", color: "", position: 0 },
    { id: "2", name: "In Progress", systemType: "in_progress", color: "", position: 1 },
  ];

  beforeEach(() => {
    updateContact.mockReset();
    listContactStatuses.mockReset();
    listContactStatuses.mockResolvedValue(TEAM_STATUSES);
    updateContact.mockImplementation(
      async (id: string, patch: Record<string, unknown>) => ({
        data: contact({ id, status: String(patch.status ?? "") }),
      }),
    );
  });

  it("has no fixed enum — the team's statuses are dynamic", () => {
    const tool = CRM_TOOLS.find(
      (t) => t.type === "function" && t.function.name === "contacts_update",
    );
    const props =
      tool && tool.type === "function"
        ? (tool.function.parameters as {
            properties: Record<string, { enum?: unknown }>;
          }).properties
        : {};
    expect(props.status).toBeDefined();
    expect(props.status.enum).toBeUndefined();
  });

  it("stores a matching status in the team's spelling", async () => {
    await call("contacts_update", {
      contactId: "c1",
      status: " in progress ",
      userConfirmed: true,
    });
    expect(updateContact).toHaveBeenCalledWith(
      "c1",
      expect.objectContaining({ status: "In Progress" }),
    );
  });

  it("refuses an unknown status and lists the valid ones", async () => {
    const res = await call("contacts_update", {
      contactId: "c1",
      status: "פעיל",
      userConfirmed: true,
    });
    expect(updateContact).not.toHaveBeenCalled();
    expect(res.mutated).toBe(false);
    expect(
      (res.result as { validStatuses: string[] }).validStatuses,
    ).toEqual(["ליד חדש", "In Progress"]);
  });
});
