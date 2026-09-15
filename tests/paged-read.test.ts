import { describe, expect, it } from "vitest";
import { fetchAllRows } from "@/lib/db/paged-read";

/**
 * Spec 8 §21 — team-wide lists are range-paged past PostgREST's max_rows (1,000
 * on hosted Supabase), and `fetchAllRows` does it without the extra "is there
 * more?" round trip `fetchAllPages` needs: the first page carries the exact
 * row count. These pin the request counts, because the whole point is that the
 * common one-page list costs ONE request, while a capped server still yields
 * every row.
 */

type Call = { from: number; to: number; withCount: boolean };

/** A fake PostgREST: `total` rows, at most `maxRows` per response. */
function server(total: number, maxRows = 1000, sendCount = true) {
  const calls: Call[] = [];
  const rows = Array.from({ length: total }, (_, i) => i);
  const fetchPage = async (from: number, to: number, withCount: boolean) => {
    calls.push({ from, to, withCount });
    const end = Math.min(to + 1, from + maxRows);
    return {
      data: rows.slice(from, end),
      error: null,
      count: withCount && sendCount ? total : null,
    };
  };
  return { calls, fetchPage, rows };
}

describe("fetchAllRows — counted range paging", () => {
  it("reads a small list in a single request", async () => {
    const s = server(37);
    const { rows, error } = await fetchAllRows(s.fetchPage);
    expect(error).toBeNull();
    expect(rows).toEqual(s.rows);
    expect(s.calls).toHaveLength(1);
  });

  it("asks for the count on the first page only", async () => {
    const s = server(2500);
    await fetchAllRows(s.fetchPage);
    expect(s.calls.map((c) => c.withCount)).toEqual([true, false, false]);
  });

  it("does not probe past a list of exactly one full page", async () => {
    // fetchAllPages alone would need a second, empty request to know.
    const s = server(1000);
    const { rows } = await fetchAllRows(s.fetchPage);
    expect(rows).toHaveLength(1000);
    expect(s.calls).toHaveLength(1);
  });

  it("reads every row of a list past the 1,000-row cap", async () => {
    const s = server(2345);
    const { rows } = await fetchAllRows(s.fetchPage);
    expect(rows).toEqual(s.rows);
    expect(s.calls.map((c) => c.from)).toEqual([0, 1000, 2000]);
  });

  it("stays complete when max_rows is smaller than the page size", async () => {
    // A short page must not be mistaken for the last one.
    const s = server(1200, 500);
    const { rows } = await fetchAllRows(s.fetchPage);
    expect(rows).toEqual(s.rows);
    expect(s.calls.map((c) => c.from)).toEqual([0, 500, 1000]);
  });

  it("reads an empty list in one request", async () => {
    const s = server(0);
    const { rows } = await fetchAllRows(s.fetchPage);
    expect(rows).toEqual([]);
    expect(s.calls).toHaveLength(1);
  });

  it("falls back to the empty-page rule when no count comes back", async () => {
    const s = server(37, 1000, false);
    const { rows } = await fetchAllRows(s.fetchPage);
    expect(rows).toEqual(s.rows);
    expect(s.calls).toHaveLength(2);
  });

  it("stops at the first error and reports it with what was read", async () => {
    let n = 0;
    const { rows, error } = await fetchAllRows<number>(async (from) => {
      n++;
      if (from >= 1000) return { data: null, error: { message: "boom" } };
      return {
        data: Array.from({ length: 1000 }, (_, i) => i),
        error: null,
        count: 3000,
      };
    });
    expect(error).toBe("boom");
    expect(rows).toHaveLength(1000);
    expect(n).toBe(2);
  });
});
