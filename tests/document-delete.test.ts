import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * QA BUG-013 — deleting a document from /dashboard/documents.
 *
 *   · the delete asks PostgREST for the deleted ids back, so a delete that RLS
 *     filtered down to zero rows (which PostgREST answers with a plain 204,
 *     no error) is reported as a failure instead of a fake success;
 *   · a partial delete returns exactly the ids that went;
 *   · it is scoped to the current team;
 *   · storage is cleaned up only for rows actually deleted;
 *   · the server action revalidates only when something was deleted and turns
 *     a thrown error into a Hebrew message instead of an unhandled rejection.
 */

type Row = { id: string; team_id: string; pdf_path: string | null };

const state: {
  rows: Row[];
  /** Ids RLS lets this user delete (anything else is silently filtered). */
  deletable: Set<string>;
  deleteError: string | null;
  removedPaths: string[];
  filters: { op: string; col: string; val: unknown }[];
  revalidated: number;
  throwOnDelete: boolean;
} = {
  rows: [],
  deletable: new Set(),
  deleteError: null,
  removedPaths: [],
  filters: [],
  revalidated: 0,
  throwOnDelete: false,
};

/** Minimal PostgREST builder: select / delete with eq + in filters. */
function documentsTable() {
  let mode: "select" | "delete" = "select";
  let returning = false;
  const eqs: [string, unknown][] = [];
  const ins: [string, unknown[]][] = [];
  const match = (r: Row) =>
    eqs.every(([c, v]) => (r as Record<string, unknown>)[c] === v) &&
    ins.every(([c, v]) => v.includes((r as Record<string, unknown>)[c]));
  const b: Record<string, unknown> = {
    select: () => {
      if (mode === "delete") returning = true;
      return b;
    },
    delete: () => {
      if (state.throwOnDelete) throw new Error("network down");
      mode = "delete";
      return b;
    },
    eq: (col: string, val: unknown) => {
      eqs.push([col, val]);
      state.filters.push({ op: "eq", col, val });
      return b;
    },
    in: (col: string, val: unknown[]) => {
      ins.push([col, val]);
      state.filters.push({ op: "in", col, val });
      return b;
    },
    then: (resolve: (v: unknown) => void) => {
      if (mode === "select") {
        return resolve({ data: state.rows.filter(match), error: null });
      }
      if (state.deleteError) {
        return resolve({ data: null, error: { message: state.deleteError } });
      }
      const gone = state.rows.filter((r) => match(r) && state.deletable.has(r.id));
      state.rows = state.rows.filter((r) => !gone.includes(r));
      return resolve({
        data: returning ? gone.map((r) => ({ id: r.id })) : null,
        error: null,
      });
    },
  };
  return b;
}

const client = {
  auth: { getClaims: async () => ({ data: { claims: { sub: "user-1" } } }) },
  from: (table: string) => {
    if (table !== "documents") throw new Error(`unexpected table ${table}`);
    return documentsTable();
  },
  storage: {
    from: () => ({
      remove: async (paths: string[]) => {
        state.removedPaths.push(...paths);
        return { data: null, error: null };
      },
    }),
  },
};

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));
vi.mock("@/lib/supabase/admin", () => ({ tryCreateAdminClient: () => null }));
vi.mock("@/lib/db/teams", () => ({ getCurrentTeamId: async () => "team-1" }));
vi.mock("@/lib/billing/dal-gate", () => ({ crmReadAllowed: async () => true }));
vi.mock("@/lib/entitlements/server", () => ({
  consumeMonthlyQuota: async () => null,
}));
vi.mock("@/lib/analytics/events", () => ({ trackEventFireAndForget: vi.fn() }));
vi.mock("@/lib/billing/access", () => ({
  billingGateError: async () => null,
  billingReadGateError: async () => null,
}));
vi.mock("@/lib/db/notifications", () => ({ createNotification: vi.fn() }));
vi.mock("@/lib/db/current-actor", () => ({ getCurrentActor: vi.fn() }));
vi.mock("next/cache", () => ({
  revalidatePath: () => {
    state.revalidated++;
  },
}));

const { deleteDocuments, DOCUMENT_DELETE_DENIED_MESSAGE } = await import(
  "@/lib/db/documents"
);
const { deleteDocumentsAction } = await import(
  "@/app/dashboard/documents/actions"
);

beforeEach(() => {
  state.rows = [
    { id: "doc-1", team_id: "team-1", pdf_path: "user-1/doc-1/a.pdf" },
    { id: "doc-2", team_id: "team-1", pdf_path: null },
    { id: "doc-3", team_id: "team-1", pdf_path: "user-2/doc-3/c.pdf" },
    { id: "doc-x", team_id: "team-2", pdf_path: "user-9/doc-x/x.pdf" },
  ];
  state.deletable = new Set(["doc-1", "doc-2", "doc-3", "doc-x"]);
  state.deleteError = null;
  state.removedPaths = [];
  state.filters = [];
  state.revalidated = 0;
  state.throwOnDelete = false;
});

describe("deleteDocuments (DAL)", () => {
  it("deletes the row, returns its id and removes its PDF", async () => {
    const res = await deleteDocuments(["doc-1"]);
    expect(res).toEqual({ deletedIds: ["doc-1"] });
    expect(state.rows.map((r) => r.id)).not.toContain("doc-1");
    expect(state.removedPaths).toEqual(["user-1/doc-1/a.pdf"]);
  });

  it("reports an RLS-filtered (zero-row) delete as an error, not success", async () => {
    state.deletable = new Set(); // e.g. view-only role / read-only impersonation
    const res = await deleteDocuments(["doc-1"]);
    expect(res.error).toBe(DOCUMENT_DELETE_DENIED_MESSAGE);
    expect(res.deletedIds).toEqual([]);
    expect(state.rows.map((r) => r.id)).toContain("doc-1");
    expect(state.removedPaths).toEqual([]);
  });

  it("returns exactly the ids that went on a partial delete", async () => {
    state.deletable = new Set(["doc-2"]);
    const res = await deleteDocuments(["doc-1", "doc-2"]);
    expect(res.deletedIds).toEqual(["doc-2"]);
    expect(res.error).toBe(DOCUMENT_DELETE_DENIED_MESSAGE);
    // doc-1's file stays: its row was not deleted.
    expect(state.removedPaths).toEqual([]);
  });

  it("is scoped to the current team", async () => {
    const res = await deleteDocuments(["doc-x"]);
    expect(res.deletedIds).toEqual([]);
    expect(res.error).toBeTruthy();
    expect(state.rows.map((r) => r.id)).toContain("doc-x");
    expect(state.filters).toContainEqual({
      op: "eq",
      col: "team_id",
      val: "team-1",
    });
  });

  it("surfaces a database error in Hebrew", async () => {
    state.deleteError = "permission denied";
    const res = await deleteDocuments(["doc-1"]);
    expect(res.error).toContain("מחיקת המסמך נכשלה");
    expect(res.deletedIds).toBeUndefined();
  });

  it("ignores duplicate and empty ids", async () => {
    expect(await deleteDocuments([])).toEqual({ deletedIds: [] });
    const res = await deleteDocuments(["doc-2", "doc-2", ""]);
    expect(res).toEqual({ deletedIds: ["doc-2"] });
  });
});

describe("deleteDocumentsAction (server action)", () => {
  it("revalidates the documents page after a real delete", async () => {
    const res = await deleteDocumentsAction(["doc-3"]);
    expect(res).toEqual({ deletedIds: ["doc-3"] });
    expect(state.revalidated).toBe(1);
  });

  it("does not revalidate when nothing was deleted, and returns the error", async () => {
    state.deletable = new Set();
    const res = await deleteDocumentsAction(["doc-3"]);
    expect(res.error).toBe(DOCUMENT_DELETE_DENIED_MESSAGE);
    expect(state.revalidated).toBe(0);
  });

  it("turns a thrown error into a message instead of rejecting", async () => {
    state.throwOnDelete = true;
    const res = await deleteDocumentsAction(["doc-1"]);
    expect(res.error).toBe("מחיקת המסמך נכשלה. נסו שוב.");
  });

  it("rejects a malformed payload", async () => {
    const res = await deleteDocumentsAction("doc-1" as unknown as string[]);
    expect(res.error).toBeTruthy();
  });
});
