/**
 * A tiny chainable stand-in for the Supabase query builder.
 *
 * Every `from(table)` call records the operation (select / update / delete /
 * insert), its payload and its filters. When the chain is awaited — or ends in
 * `maybeSingle()` / `single()` — the recorded call is handed to `resolve`,
 * which returns the `{ data, error }` the test wants. Tests then assert on
 * `calls` to see exactly what was written.
 */

export type FakeCall = {
  table: string;
  op: "select" | "update" | "delete" | "insert" | "upsert";
  payload?: unknown;
  columns?: string;
  filters: Array<[string, string, unknown]>;
  terminal?: "maybeSingle" | "single";
};

export type FakeResult = { data?: unknown; error?: { message: string } | null; count?: number };

export function fakeSupabase(
  resolve: (call: FakeCall) => FakeResult,
  claims: Record<string, unknown> = {},
) {
  const calls: FakeCall[] = [];

  function builder(table: string) {
    const call: FakeCall = { table, op: "select", filters: [] };
    const settle = () => {
      calls.push(call);
      const r = resolve(call);
      return { data: r.data ?? null, error: r.error ?? null, count: r.count };
    };
    const chain: Record<string, unknown> = {};
    const filter =
      (kind: string) =>
      (col: string, val: unknown) => {
        call.filters.push([kind, col, val]);
        return chain;
      };
    Object.assign(chain, {
      select: (columns?: string) => {
        // `.update(...).select()` keeps the update op.
        if (call.op === "select") call.columns = columns;
        return chain;
      },
      update: (payload: unknown) => {
        call.op = "update";
        call.payload = payload;
        return chain;
      },
      delete: () => {
        call.op = "delete";
        return chain;
      },
      insert: (payload: unknown) => {
        call.op = "insert";
        call.payload = payload;
        return chain;
      },
      upsert: (payload: unknown) => {
        call.op = "upsert";
        call.payload = payload;
        return chain;
      },
      eq: filter("eq"),
      neq: filter("neq"),
      in: filter("in"),
      is: filter("is"),
      ilike: filter("ilike"),
      order: () => chain,
      range: () => chain,
      limit: () => chain,
      maybeSingle: async () => {
        call.terminal = "maybeSingle";
        return settle();
      },
      single: async () => {
        call.terminal = "single";
        return settle();
      },
      then: (
        onFulfilled: (v: unknown) => unknown,
        onRejected?: (e: unknown) => unknown,
      ) => Promise.resolve(settle()).then(onFulfilled, onRejected),
    });
    return chain;
  }

  const client = {
    from: (table: string) => builder(table),
    auth: {
      getClaims: async () => ({ data: { claims } }),
    },
  };
  return { client, calls };
}

/** Value of the first filter of `kind` on `col` in a recorded call. */
export function filterValue(
  call: FakeCall,
  kind: string,
  col: string,
): unknown {
  return call.filters.find(([k, c]) => k === kind && c === col)?.[2];
}
