import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryDb, type Row } from "./helpers/memory-db";

/**
 * QA BUG-013 + Recycle Bin — deleting a document from /dashboard/documents.
 *
 *   · the delete reports exactly which ids went: a delete RLS filters down to
 *     zero rows (PostgREST answers a plain 204) is a failure, not a fake
 *     success, and a partial delete returns the ids that did go;
 *   · it is scoped to the current team;
 *   · deleted documents move to the Recycle Bin (restorable) — the PDF stays
 *     in storage (it is removed only at purge), and the monthly document
 *     allowance (billing_usage_counters) is never touched;
 *   · the server action revalidates only when something was deleted and turns
 *     a thrown error into a Hebrew message instead of an unhandled rejection.
 */

const state = {
  db: new MemoryDb(),
  /** Documents RLS lets this user delete (anything else is silently skipped). */
  deletable: new Set<string>(),
  revalidated: 0,
  throwOnDelete: false,
};

function userClient() {
  const c = state.db.client(
    {
      read: (table, row) => table !== "documents" || row.team_id === "team-1" || row.team_id === "team-2",
      write: (table, row) => table !== "documents" || state.deletable.has(row.id as string),
    },
    { sub: "user-1" },
  );
  return {
    ...c,
    from: (table: string) => {
      if (state.throwOnDelete && table === "documents") throw new Error("network down");
      return c.from(table);
    },
    rpc: async () => ({ data: ["team-1", "team-2"], error: null }),
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => userClient() }));
vi.mock("@/lib/supabase/admin", () => ({
  tryCreateAdminClient: () => state.db.client(),
}));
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
vi.mock("@/lib/db/current-actor", () => ({
  getCurrentActor: async () => ({ author: "דנה", role: "" }),
}));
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

const ids = (table: string) => state.db.table(table).map((r: Row) => r.id);

beforeEach(() => {
  const db = new MemoryDb();
  db.seed("documents", [
    { id: "doc-1", team_id: "team-1", user_id: "user-1", title: "חוזה", doc_number: "חתימה-001", pdf_path: "user-1/doc-1/a.pdf" },
    { id: "doc-2", team_id: "team-1", user_id: "user-1", title: "", doc_number: "חתימה-002", pdf_path: null },
    { id: "doc-3", team_id: "team-1", user_id: "user-2", title: "הצעה", doc_number: "חתימה-003", pdf_path: "user-2/doc-3/c.pdf" },
    { id: "doc-x", team_id: "team-2", user_id: "user-9", title: "", doc_number: "חתימה-001", pdf_path: "user-9/doc-x/x.pdf" },
  ]);
  db.seed("document_activities", [
    { id: "act-1", document_id: "doc-1", team_id: "team-1", body: "נשלח" },
  ]);
  db.seed("billing_usage_counters", [
    { team_id: "team-1", metric: "documents_monthly", used: 7 },
  ]);
  db.onDelete.push({ parent: "documents", child: "document_activities", column: "document_id", mode: "cascade" });
  db.addObject("documents", "user-1/doc-1/a.pdf");
  db.addObject("documents", "user-2/doc-3/c.pdf");
  state.db = db;
  state.deletable = new Set(["doc-1", "doc-2", "doc-3", "doc-x"]);
  state.revalidated = 0;
  state.throwOnDelete = false;
});

describe("deleteDocuments (DAL)", () => {
  it("moves the document to the bin and returns its id + bin id", async () => {
    const res = await deleteDocuments(["doc-1"]);
    expect(res.error).toBeUndefined();
    expect(res.deletedIds).toEqual(["doc-1"]);
    expect(res.binIds).toHaveLength(1);
    expect(ids("documents")).not.toContain("doc-1");

    const [bin] = state.db.table("recycle_bin");
    expect(bin).toMatchObject({
      id: res.binIds![0],
      team_id: "team-1",
      entity_type: "document",
      entity_id: "doc-1",
      title: "חוזה (חתימה-001)",
      deleted_by: "user-1",
      deleted_by_name: "דנה",
    });
    const payload = bin.payload as { row: Row; children: Record<string, Row[]> };
    expect(payload.row.pdf_path).toBe("user-1/doc-1/a.pdf");
    expect(payload.children.document_activities.map((a) => a.id)).toEqual(["act-1"]);
  });

  it("no longer removes the PDF from storage — only the purge does", async () => {
    await deleteDocuments(["doc-1", "doc-3"]);
    expect(state.db.removedObjects).toEqual([]);
    expect(state.db.storage.documents.has("user-1/doc-1/a.pdf")).toBe(true);
    const bin = state.db.table("recycle_bin").find((b) => b.entity_id === "doc-1")!;
    expect(bin.storage_objects).toEqual([
      { bucket: "documents", path: "user-1/doc-1/a.pdf" },
      { bucket: "documents", prefix: "user-1/doc-1" },
    ]);
  });

  it("never reads or writes the monthly document allowance", async () => {
    await deleteDocuments(["doc-1"]);
    expect(state.db.log.some((l) => l.table === "billing_usage_counters")).toBe(false);
    expect(state.db.table("billing_usage_counters")[0].used).toBe(7);
  });

  it("reports an RLS-filtered (zero-row) delete as an error, not success", async () => {
    state.deletable = new Set(); // e.g. view-only role / read-only impersonation
    const res = await deleteDocuments(["doc-1"]);
    expect(res.error).toBe(DOCUMENT_DELETE_DENIED_MESSAGE);
    expect(res.deletedIds).toEqual([]);
    expect(ids("documents")).toContain("doc-1");
    // No snapshot is left behind for a row that is still live.
    expect(state.db.table("recycle_bin")).toEqual([]);
  });

  it("returns exactly the ids that went on a partial delete", async () => {
    state.deletable = new Set(["doc-2"]);
    const res = await deleteDocuments(["doc-1", "doc-2"]);
    expect(res.deletedIds).toEqual(["doc-2"]);
    expect(res.error).toBe(DOCUMENT_DELETE_DENIED_MESSAGE);
    expect(state.db.table("recycle_bin").map((b) => b.entity_id)).toEqual(["doc-2"]);
  });

  it("is scoped to the current team", async () => {
    const res = await deleteDocuments(["doc-x"]);
    expect(res.deletedIds).toEqual([]);
    expect(res.error).toBeTruthy();
    expect(ids("documents")).toContain("doc-x");
  });

  it("surfaces a database error in Hebrew and keeps the row", async () => {
    state.db.failOn["documents:delete"] = "permission denied";
    const res = await deleteDocuments(["doc-1"]);
    expect(res.error).toContain("נכשלה");
    expect(res.deletedIds).toEqual([]);
    expect(ids("documents")).toContain("doc-1");
    expect(state.db.table("recycle_bin")).toEqual([]);
  });

  it("does not delete when the snapshot cannot be written", async () => {
    state.db.failOn["recycle_bin:insert"] = "disk full";
    const res = await deleteDocuments(["doc-1"]);
    expect(res.error).toContain("המחיקה בוטלה");
    expect(ids("documents")).toContain("doc-1");
  });

  it("ignores duplicate and empty ids", async () => {
    expect(await deleteDocuments([])).toEqual({ deletedIds: [] });
    const res = await deleteDocuments(["doc-2", "doc-2", ""]);
    expect(res.deletedIds).toEqual(["doc-2"]);
    expect(res.error).toBeUndefined();
  });
});

describe("deleteDocumentsAction (server action)", () => {
  it("revalidates the documents page after a real delete", async () => {
    const res = await deleteDocumentsAction(["doc-3"]);
    expect(res.deletedIds).toEqual(["doc-3"]);
    expect(res.binIds).toHaveLength(1);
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
