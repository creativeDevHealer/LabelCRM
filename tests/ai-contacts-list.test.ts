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

vi.mock("@/lib/db/contacts", () => ({
  listContacts: () => listContacts(),
  createContact: vi.fn(),
  // Dev Corrections §43 — contacts_update joined the tool registry, so the
  // module mock has to carry it or the named import resolves to undefined.
  updateContact: vi.fn(),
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

  it("counts only today's contacts for created='today'", async () => {
    const now = new Date();
    const earlierToday = new Date(now);
    earlierToday.setHours(0, 30, 0, 0);
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);

    listContacts.mockResolvedValue([
      contact({ createdAt: now.toISOString() }),
      // 00:30 local — the case a UTC day boundary would wrongly exclude in
      // Israel, and exactly when the overnight Facebook import runs.
      contact({ createdAt: earlierToday.toISOString() }),
      contact({ createdAt: yesterday.toISOString() }),
    ]);

    const res = await call("contacts_list", { created: "today" });
    expect((res.result as { total: number }).total).toBe(2);
  });

  it("bounds created='yesterday' on both sides", async () => {
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const twoDaysAgo = new Date(today);
    twoDaysAgo.setDate(twoDaysAgo.getDate() - 2);

    listContacts.mockResolvedValue([
      contact({ createdAt: today.toISOString() }),
      contact({ createdAt: yesterday.toISOString() }),
      contact({ createdAt: twoDaysAgo.toISOString() }),
    ]);

    const res = await call("contacts_list", { created: "yesterday" });
    expect((res.result as { total: number }).total).toBe(1);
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
