import { describe, it, expect } from "vitest";
import {
  GROUP_RULE_REQUIRED_MSG,
  buildGroupMemberIndex,
  contactMatchesFilter,
  fetchAllPages,
  filterPickerContacts,
  groupFilterError,
  isGroupFilterEmpty,
  normalizeGroupFilter,
  removeStatusFromFilter,
  renameStatusInFilter,
  staleFilterStatuses,
  type ContactGroup,
} from "@/lib/db/contact-groups-types";

const lead = { type: "ליד", status: "חדש" };
const client = { type: "לקוח", status: "פעיל" };

describe("Spec 8 §9.2 — rule matching", () => {
  it("an empty rule matches nobody (never 'all contacts')", () => {
    expect(contactMatchesFilter(lead, {})).toBe(false);
    expect(contactMatchesFilter(lead, { types: [], statuses: [] })).toBe(false);
  });

  it("ORs within a dimension and ANDs across dimensions", () => {
    expect(contactMatchesFilter(lead, { types: ["ליד", "לקוח"] })).toBe(true);
    expect(contactMatchesFilter(client, { statuses: ["חדש"] })).toBe(false);
    expect(
      contactMatchesFilter(lead, { types: ["ליד"], statuses: ["פעיל"] }),
    ).toBe(false);
    expect(
      contactMatchesFilter(lead, { types: ["ליד"], statuses: ["חדש", "פעיל"] }),
    ).toBe(true);
  });
});

describe("Spec 8 §9.2 — at least one rule", () => {
  it("rejects a rule-based group with no rule", () => {
    expect(groupFilterError("dynamic", {})).toBe(GROUP_RULE_REQUIRED_MSG);
    expect(groupFilterError("dynamic", undefined)).toBe(GROUP_RULE_REQUIRED_MSG);
    // Blank values are dropped by normalization, so they don't count.
    expect(groupFilterError("dynamic", { statuses: ["  ", ""] })).toBe(
      GROUP_RULE_REQUIRED_MSG,
    );
  });

  it("accepts a rule on either dimension, and never checks manual groups", () => {
    expect(groupFilterError("dynamic", { types: ["ליד"] })).toBeNull();
    expect(groupFilterError("dynamic", { statuses: ["חדש"] })).toBeNull();
    expect(groupFilterError("static", {})).toBeNull();
  });

  it("normalizes duplicates and blanks away", () => {
    expect(
      normalizeGroupFilter({ types: ["ליד", "ליד", ""], statuses: [] }),
    ).toEqual({ types: ["ליד"] });
    expect(isGroupFilterEmpty(normalizeGroupFilter(null))).toBe(true);
  });
});

describe("Spec 8 §9.2 — status rename / delete carried into rules", () => {
  it("renames a status inside a rule", () => {
    expect(
      renameStatusInFilter(
        { types: ["ליד"], statuses: ["חדש", "פעיל"] },
        "חדש",
        "ליד חדש",
      ),
    ).toEqual({ types: ["ליד"], statuses: ["ליד חדש", "פעיל"] });
  });

  it("returns null when the rule doesn't reference the renamed status", () => {
    expect(renameStatusInFilter({ types: ["ליד"] }, "חדש", "x")).toBeNull();
    expect(renameStatusInFilter({ statuses: ["חדש"] }, "חדש", "חדש")).toBeNull();
  });

  it("merges into an existing name rather than duplicating it", () => {
    expect(
      renameStatusInFilter({ statuses: ["חדש", "פעיל"] }, "חדש", "פעיל"),
    ).toEqual({ statuses: ["פעיל"] });
  });

  it("drops a deleted status and keeps the rest of the rule", () => {
    expect(
      removeStatusFromFilter({ types: ["לקוח"], statuses: ["אבוד", "פעיל"] }, "אבוד"),
    ).toEqual({ types: ["לקוח"], statuses: ["פעיל"] });
    expect(removeStatusFromFilter({ statuses: ["פעיל"] }, "אבוד")).toBeNull();
  });

  it("deleting the only rule leaves an empty rule that matches nobody", () => {
    const next = removeStatusFromFilter({ statuses: ["אבוד"] }, "אבוד");
    expect(next).toEqual({});
    expect(contactMatchesFilter({ type: "ליד", status: "אבוד" }, next!)).toBe(
      false,
    );
  });

  it("lists statuses a rule still names that the team no longer has", () => {
    expect(
      staleFilterStatuses({ statuses: ["חדש", "ישן"] }, ["חדש", "פעיל"]),
    ).toEqual(["ישן"]);
    expect(staleFilterStatuses({ types: ["ליד"] }, [])).toEqual([]);
  });
});

describe("fetchAllPages — range paging past PostgREST max_rows", () => {
  const source = Array.from({ length: 2345 }, (_, i) => i);

  /** A fake PostgREST that honours the requested range but caps each
   *  response at `maxRows`. */
  const server =
    (maxRows: number) =>
    async (from: number, to: number) => ({
      data: source.slice(from, Math.min(to + 1, from + maxRows)),
      error: null,
    });

  it("reads every row across pages", async () => {
    const { rows, error } = await fetchAllPages(server(1000), 1000);
    expect(error).toBeNull();
    expect(rows).toEqual(source);
  });

  it("stays complete when max_rows is smaller than the page size", async () => {
    // A short page must not be mistaken for the last page.
    const { rows } = await fetchAllPages(server(500), 1000);
    expect(rows.length).toBe(source.length);
    expect(rows.at(-1)).toBe(2344);
  });

  it("returns what it read plus the error when a page fails", async () => {
    let calls = 0;
    const { rows, error } = await fetchAllPages(async (from, to) => {
      calls++;
      if (calls === 2) return { data: null, error: { message: "boom" } };
      return { data: source.slice(from, to + 1), error: null };
    }, 1000);
    expect(error).toBe("boom");
    expect(rows.length).toBe(1000);
  });

  it("handles an empty table", async () => {
    const { rows } = await fetchAllPages(async () => ({ data: [], error: null }));
    expect(rows).toEqual([]);
  });
});

describe("Spec 8 §17 — per-group member index", () => {
  const group = (
    id: string,
    kind: ContactGroup["kind"],
    filter: ContactGroup["filter"] = {},
  ): ContactGroup => ({
    id,
    name: id,
    kind,
    color: "",
    filter,
    position: 0,
    memberCount: 0,
  });

  const contacts = [
    { id: "a", type: "ליד", status: "חדש" },
    { id: "b", type: "לקוח", status: "פעיל" },
    { id: "c", type: "ליד", status: "פעיל" },
  ];

  it("resolves static groups from memberships and dynamic ones by rule", () => {
    const index = buildGroupMemberIndex(
      [
        group("manual", "static"),
        group("leads", "dynamic", { types: ["ליד"] }),
        group("empty-rule", "dynamic", {}),
      ],
      contacts,
      // "ghost" is a member not in the loaded list — it must not be counted.
      { a: ["manual"], b: ["manual"], ghost: ["manual"] },
    );
    expect(index.get("manual")).toEqual(["a", "b"]);
    expect(index.get("leads")).toEqual(["a", "c"]);
    expect(index.get("empty-rule")).toEqual([]);
  });
});

describe("picker filtering", () => {
  const list = [
    { id: "1", name: "Dana Levi", phone: "050-111", email: "dana@x.co", type: "ליד", status: "חדש" },
    { id: "2", name: "Avi Cohen", phone: "052-222", email: "", type: "לקוח", status: "פעיל" },
  ];

  it("searches name, phone and email, and applies type/status", () => {
    expect(filterPickerContacts(list, { query: "dana" }).map((c) => c.id)).toEqual(["1"]);
    expect(filterPickerContacts(list, { query: "052" }).map((c) => c.id)).toEqual(["2"]);
    expect(filterPickerContacts(list, { type: "לקוח" }).map((c) => c.id)).toEqual(["2"]);
    expect(filterPickerContacts(list, { status: "חדש", query: "avi" })).toEqual([]);
    expect(filterPickerContacts(list, {}).length).toBe(2);
  });
});
