import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ContactGroupFilter } from "@/lib/db/contact-groups-types";

/**
 * Spec 8 §9.2 / §10 — renaming or deleting a contact status is followed by
 * separate writes: the contacts carrying the old name, and the rule-based
 * groups naming it. Those used to run with every failure ignored, so a rule
 * could silently keep matching a status that no longer exists. The status
 * change still succeeds, but the action now returns a `warning` the status
 * dialog shows.
 *
 * The group rewrite is stubbed and the rules are read back from a stubbed
 * Supabase, so each test decides whether the rewrite "landed".
 */

type Query = {
  table: string;
  op?: "select" | "update" | "delete";
  payload?: Record<string, unknown>;
  filters: [string, unknown][];
};

const state: {
  oldName: string;
  groupRows: { filter: ContactGroupFilter }[];
  rewriteLands: boolean;
  rewriteThrows: boolean;
  rewriteReports: string | null;
  groupsReadFails: boolean;
  contactsUpdateFails: boolean;
  queries: Query[];
} = {
  oldName: "חדש",
  groupRows: [],
  rewriteLands: true,
  rewriteThrows: false,
  rewriteReports: null,
  groupsReadFails: false,
  contactsUpdateFails: false,
  queries: [],
};

async function respond(q: Query) {
  state.queries.push(q);
  if (q.table === "contact_statuses") {
    if (q.op === "update") {
      return {
        data: {
          id: "s-1",
          name: (q.payload?.name as string | undefined) ?? state.oldName,
          system_type: "in_progress",
          color: (q.payload?.color as string | undefined) ?? "",
          position: 0,
        },
        error: null,
      };
    }
    if (q.op === "delete") return { data: null, error: null };
    return { data: { name: state.oldName, team_id: "team-1" }, error: null };
  }
  if (q.table === "contacts") {
    return {
      data: null,
      error: state.contactsUpdateFails ? { message: "denied" } : null,
    };
  }
  if (q.table === "contact_groups") {
    return state.groupsReadFails
      ? { data: null, error: { message: "timeout" } }
      : { data: state.groupRows, error: null };
  }
  return { data: null, error: null };
}

function from(table: string) {
  const q: Query = { table, filters: [] };
  const b: Record<string, unknown> = {};
  b.select = () => {
    q.op ??= "select";
    return b;
  };
  b.update = (payload: Record<string, unknown>) => {
    q.op = "update";
    q.payload = payload;
    return b;
  };
  b.delete = () => {
    q.op = "delete";
    return b;
  };
  b.eq = (col: string, value: unknown) => {
    q.filters.push([col, value]);
    return b;
  };
  b.order = () => b;
  b.single = () => respond(q);
  b.maybeSingle = () => respond(q);
  b.then = (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
    respond(q).then(resolve, reject);
  return b;
}

function rewriteRules(map: (statuses: string[]) => string[]) {
  if (state.rewriteThrows) throw new Error("network");
  // Spec 8 §21 — the rewrite now returns its own failures.
  if (state.rewriteReports) return { error: state.rewriteReports };
  if (!state.rewriteLands) return;
  state.groupRows = state.groupRows.map((r) => ({
    filter: { ...r.filter, statuses: map(r.filter.statuses ?? []) },
  }));
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "user-1" } } }) },
    from,
  }),
}));
vi.mock("@/lib/billing/dal-gate", () => ({ crmReadAllowed: async () => true }));
vi.mock("@/lib/db/teams", () => ({ getCurrentTeamId: async () => "team-1" }));
vi.mock("@/lib/db/contact-groups", () => ({
  renameStatusInGroupRules: async (_team: string, oldName: string, newName: string) =>
    rewriteRules((list) => list.map((s) => (s === oldName ? newName : s))),
  removeStatusFromGroupRules: async (_team: string, name: string) =>
    rewriteRules((list) => list.filter((s) => s !== name)),
}));

const {
  deleteContactStatus,
  groupRulesNameStatus,
  statusCascadeWarning,
  updateContactStatus,
} = await import("@/lib/db/contact-statuses");

beforeEach(() => {
  state.oldName = "חדש";
  state.groupRows = [
    { filter: { types: ["ליד"], statuses: ["חדש", "פעיל"] } },
    { filter: { statuses: ["פעיל"] } },
  ];
  state.rewriteLands = true;
  state.rewriteThrows = false;
  state.rewriteReports = null;
  state.groupsReadFails = false;
  state.contactsUpdateFails = false;
  state.queries = [];
});

describe("statusCascadeWarning", () => {
  it("is silent when every follow-up landed", () => {
    expect(statusCascadeWarning("rename", {})).toBeUndefined();
    expect(statusCascadeWarning("delete", { groups: false })).toBeUndefined();
  });

  it("names what didn't land, in short Hebrew", () => {
    expect(statusCascadeWarning("rename", { groups: true })).toContain("כללי קבוצות");
    expect(statusCascadeWarning("rename", { contacts: true })).toContain("אנשי הקשר");
    expect(statusCascadeWarning("rename", { contacts: true, groups: true })).toContain(
      "וכללי הקבוצות",
    );
    expect(statusCascadeWarning("delete", { groups: true })).toContain("נמחק");
  });
});

describe("groupRulesNameStatus", () => {
  it("finds a status in any rule, ignoring blanks and missing rules", () => {
    expect(groupRulesNameStatus([{ statuses: ["פעיל"] }, null], "פעיל")).toBe(true);
    expect(groupRulesNameStatus([{ types: ["ליד"] }, undefined], "פעיל")).toBe(false);
    expect(groupRulesNameStatus([], "פעיל")).toBe(false);
  });
});

describe("updateContactStatus — rename cascade", () => {
  it("renames contacts and rules with no warning when both land", async () => {
    const res = await updateContactStatus("s-1", { name: "ליד חדש" });
    expect(res.error).toBeUndefined();
    expect(res.data?.name).toBe("ליד חדש");
    expect(res.warning).toBeUndefined();
    const contactsUpdate = state.queries.find(
      (q) => q.table === "contacts" && q.op === "update",
    );
    expect(contactsUpdate?.payload).toEqual({ status: "ליד חדש" });
    expect(contactsUpdate?.filters).toContainEqual(["status", "חדש"]);
    expect(state.groupRows[0].filter.statuses).toEqual(["ליד חדש", "פעיל"]);
  });

  it("warns when a group rule still names the old status", async () => {
    // e.g. the rewrite was filtered out by row-level security: no error at all.
    state.rewriteLands = false;
    const res = await updateContactStatus("s-1", { name: "ליד חדש" });
    expect(res.data?.name).toBe("ליד חדש");
    expect(res.warning).toBe(statusCascadeWarning("rename", { groups: true }));
  });

  it("warns when the rewrite throws or the rules can't be read back", async () => {
    state.rewriteThrows = true;
    expect((await updateContactStatus("s-1", { name: "ליד חדש" })).warning).toBe(
      statusCascadeWarning("rename", { groups: true }),
    );

    state.rewriteThrows = false;
    state.groupsReadFails = true;
    expect((await updateContactStatus("s-1", { name: "ליד חדש" })).warning).toBe(
      statusCascadeWarning("rename", { groups: true }),
    );
  });

  it("warns when the contacts cascade fails", async () => {
    state.contactsUpdateFails = true;
    const res = await updateContactStatus("s-1", { name: "ליד חדש" });
    expect(res.error).toBeUndefined();
    expect(res.warning).toBe(statusCascadeWarning("rename", { contacts: true }));
  });

  it("runs no cascade for a change that isn't a rename", async () => {
    const res = await updateContactStatus("s-1", { color: "#123456" });
    expect(res.warning).toBeUndefined();
    expect(state.queries.some((q) => q.table === "contacts")).toBe(false);
    expect(state.queries.some((q) => q.table === "contact_groups")).toBe(false);
  });
});

describe("deleteContactStatus — rule cleanup", () => {
  it("drops the status from rules with no warning when that lands", async () => {
    const res = await deleteContactStatus("s-1");
    expect(res).toEqual({});
    expect(state.groupRows[0].filter.statuses).toEqual(["פעיל"]);
  });

  it("still deletes, but warns, when a rule keeps naming it", async () => {
    state.rewriteLands = false;
    const res = await deleteContactStatus("s-1");
    expect(res.error).toBeUndefined();
    expect(res.warning).toBe(statusCascadeWarning("delete", { groups: true }));
    expect(
      state.queries.some((q) => q.table === "contact_statuses" && q.op === "delete"),
    ).toBe(true);
  });
});

describe("Spec 8 §21 — the rule rewrite reports its own failure", () => {
  it("warns on a reported rename failure without reading the rules back", async () => {
    state.rewriteReports = "עדכון כללי הקבוצה נחסם";
    const res = await updateContactStatus("s-1", { name: "ליד חדש" });
    expect(res.data?.name).toBe("ליד חדש");
    expect(res.warning).toBe(statusCascadeWarning("rename", { groups: true }));
    expect(state.queries.some((q) => q.table === "contact_groups")).toBe(false);
  });

  it("warns on a reported delete failure", async () => {
    state.rewriteReports = "timeout";
    const res = await deleteContactStatus("s-1");
    expect(res.error).toBeUndefined();
    expect(res.warning).toBe(statusCascadeWarning("delete", { groups: true }));
  });
});
