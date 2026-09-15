import { describe, expect, it } from "vitest";
import {
  HE_COLLATOR,
  sortByPrecomputed,
  windowGroups,
} from "@/lib/incremental-rows";
import { buildContactRelationCounts } from "@/lib/contact-relation-counts";

/**
 * Spec 8 §21 — the big tables mount a window of rows at a time, and sort by
 * precomputed keys. These pin that neither changes what the user sees: the
 * windowed rows are exactly the first N of the grouped list (headers keep
 * their full counts), and the sort orders rows exactly as the old
 * `localeCompare(…, "he")` comparator did, ties in their original order.
 */

const group = (key: string, rows: string[]) => ({ key, label: key, rows });

describe("windowGroups", () => {
  const groups = [group("a", ["a1", "a2", "a3"]), group("b", ["b1", "b2"])];

  it("returns every row when the window covers the list", () => {
    const w = windowGroups(groups, 10);
    expect(w.map((g) => g.rows)).toEqual([
      ["a1", "a2", "a3"],
      ["b1", "b2"],
    ]);
  });

  it("cuts across a group boundary and keeps the group's full size", () => {
    const w = windowGroups(groups, 4);
    expect(w.map((g) => g.rows)).toEqual([["a1", "a2", "a3"], ["b1"]]);
    expect(w[1].group.rows).toHaveLength(2);
  });

  it("drops groups that no row of fits", () => {
    expect(windowGroups(groups, 3).map((g) => g.group.key)).toEqual(["a"]);
    expect(windowGroups(groups, 0)).toEqual([]);
  });

  it("skips empty groups", () => {
    const w = windowGroups([group("x", []), ...groups], 1);
    expect(w.map((g) => g.group.key)).toEqual(["a"]);
  });
});

describe("sortByPrecomputed", () => {
  const names = ["שרה", "אבי", "בני", "אבי", "", "דנה", "Zed", "alpha"];
  const rows = names.map((name, i) => ({ id: i, name }));

  const legacySort = (dir: "asc" | "desc") =>
    [...rows].sort((a, b) => {
      const cmp = a.name.localeCompare(b.name, "he");
      return dir === "asc" ? cmp : -cmp;
    });

  it("orders exactly like the old localeCompare comparator, both ways", () => {
    for (const dir of ["asc", "desc"] as const) {
      const d = dir === "asc" ? 1 : -1;
      const sorted = sortByPrecomputed(
        rows,
        (r) => ({ group: "", sort: r.name }),
        null,
        (a, b) => d * HE_COLLATOR.compare(a, b),
      );
      expect(sorted.map((r) => r.id)).toEqual(legacySort(dir).map((r) => r.id));
    }
  });

  it("sorts by group first, then value, ties keeping their order", () => {
    const data = [
      { g: "b", v: "2", id: 1 },
      { g: "a", v: "2", id: 2 },
      { g: "b", v: "1", id: 3 },
      { g: "a", v: "2", id: 4 },
    ];
    const sorted = sortByPrecomputed(
      data,
      (r) => ({ group: r.g, sort: r.v }),
      (a, b) => a.localeCompare(b),
      (a, b) => a.localeCompare(b),
    );
    expect(sorted.map((r) => r.id)).toEqual([2, 4, 3, 1]);
  });

  it("reads each row's keys once", () => {
    let reads = 0;
    sortByPrecomputed(
      rows,
      (r) => {
        reads++;
        return { group: "", sort: r.name };
      },
      null,
      (a, b) => HE_COLLATOR.compare(a, b),
    );
    expect(reads).toBe(rows.length);
  });

  it("keeps the input order when nothing sorts", () => {
    const out = sortByPrecomputed(rows, () => ({ group: "", sort: "" }), null, null);
    expect(out).toEqual(rows);
    expect(out).not.toBe(rows);
  });
});

describe("buildContactRelationCounts", () => {
  it("combines server counts with the project links", () => {
    const counts = buildContactRelationCounts(
      { c1: 2, c3: 0 },
      [{ contactId: "c1" }, { contactId: "c2" }, { contactId: "c1" }, { contactId: null }],
      { c2: 1, c4: 0 },
    );
    expect(counts).toEqual({
      c1: { tasks: 2, projects: 2, meetings: 0 },
      c2: { tasks: 0, projects: 1, meetings: 1 },
    });
  });
});
