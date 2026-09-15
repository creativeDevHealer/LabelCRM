import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ContactGroupFilter } from "@/lib/db/contact-groups-types";

/**
 * Spec 8 §21 — renaming or deleting a contact status rewrites the rule-based
 * groups that name it. That rewrite used to swallow every failure (callers
 * could only notice by reading the rules back). It now returns its error: a
 * failed read, a failed update, or an update row-level security filtered out,
 * which comes back with no error at all — only an empty `select` gives it
 * away. Supabase is stubbed; the DAL function is the production code.
 */

type Row = { id: string; filter: ContactGroupFilter };
type Query = {
  table: string;
  op: "select" | "update";
  payload?: { filter: ContactGroupFilter };
  filters: [string, unknown][];
};

const state = {
  rows: [] as Row[],
  readError: null as string | null,
  writeError: null as string | null,
  blocked: new Set<string>(),
  writes: [] as { id: string; filter: ContactGroupFilter }[],
  queries: 0,
};

function respond(q: Query) {
  state.queries++;
  if (q.op === "select") {
    return state.readError
      ? { data: null, error: { message: state.readError } }
      : { data: state.rows, error: null };
  }
  const id = q.filters.find(([col]) => col === "id")?.[1] as string;
  if (state.writeError) return { data: null, error: { message: state.writeError } };
  if (state.blocked.has(id)) return { data: [], error: null };
  state.writes.push({ id, filter: q.payload!.filter });
  return { data: [{ id }], error: null };
}

function from(table: string) {
  const q: Query = { table, op: "select", filters: [] };
  const b: Record<string, unknown> = {};
  b.select = () => b;
  b.update = (payload: { filter: ContactGroupFilter }) => {
    q.op = "update";
    q.payload = payload;
    return b;
  };
  b.eq = (col: string, value: unknown) => {
    q.filters.push([col, value]);
    return b;
  };
  b.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve(respond(q)).then(resolve, reject);
  return b;
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from }) }));
vi.mock("@/lib/billing/dal-gate", () => ({ crmReadAllowed: async () => true }));
vi.mock("@/lib/db/teams", () => ({ getCurrentTeamId: async () => "team-1" }));

const {
  GROUP_RULE_WRITE_BLOCKED,
  removeStatusFromGroupRules,
  renameStatusInGroupRules,
} = await import("@/lib/db/contact-groups");

beforeEach(() => {
  state.rows = [
    { id: "g1", filter: { types: ["ליד"], statuses: ["חדש", "פעיל"] } },
    { id: "g2", filter: { statuses: ["פעיל"] } },
  ];
  state.readError = null;
  state.writeError = null;
  state.blocked = new Set();
  state.writes = [];
  state.queries = 0;
});

describe("renameStatusInGroupRules", () => {
  it("rewrites only the rules naming the status, and reports success", async () => {
    expect(await renameStatusInGroupRules("team-1", "חדש", "ליד חדש")).toEqual({});
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0].id).toBe("g1");
    expect(state.writes[0].filter.statuses).toEqual(["ליד חדש", "פעיל"]);
  });

  it("reports an update row-level security filtered out", async () => {
    state.blocked.add("g1");
    expect(await renameStatusInGroupRules("team-1", "חדש", "ליד חדש")).toEqual({
      error: GROUP_RULE_WRITE_BLOCKED,
    });
  });

  it("reports a failed update", async () => {
    state.writeError = "permission denied";
    expect(await renameStatusInGroupRules("team-1", "פעיל", "סגור")).toEqual({
      error: "permission denied",
    });
  });

  it("reports a failed read and writes nothing", async () => {
    state.readError = "timeout";
    expect(await renameStatusInGroupRules("team-1", "חדש", "ליד חדש")).toEqual({
      error: "timeout",
    });
    expect(state.writes).toHaveLength(0);
  });

  it("does nothing for a rename to the same name", async () => {
    expect(await renameStatusInGroupRules("team-1", "חדש", "חדש")).toEqual({});
    expect(state.queries).toBe(0);
  });
});

describe("removeStatusFromGroupRules", () => {
  it("drops the status from every rule naming it, even to an empty rule", async () => {
    expect(await removeStatusFromGroupRules("team-1", "פעיל")).toEqual({});
    expect(state.writes.map((w) => w.id).sort()).toEqual(["g1", "g2"]);
    const g1 = state.writes.find((w) => w.id === "g1")!;
    expect(g1.filter.statuses ?? []).toEqual(["חדש"]);
  });

  it("reports the first failure among several rules", async () => {
    state.blocked.add("g2");
    expect(await removeStatusFromGroupRules("team-1", "פעיל")).toEqual({
      error: GROUP_RULE_WRITE_BLOCKED,
    });
  });
});
