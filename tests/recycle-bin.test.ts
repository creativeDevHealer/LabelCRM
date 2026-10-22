import { describe, it, expect, beforeEach } from "vitest";
import { MemoryDb, type Row } from "./helpers/memory-db";
import {
  BIN_DELETE_DENIED,
  listBinRows,
  moveRowsToBin,
  purgeExpiredBinRows,
  purgePermittedBinRows,
  restoreBinRows,
  type Db,
  type EngineCtx,
} from "@/lib/recycle-bin/engine";
import { pipelineAttachmentPath } from "@/lib/recycle-bin/specs";
import {
  RECYCLE_BIN_MODULE,
  daysRemaining,
  type RecycleBinEntityType,
} from "@/lib/recycle-bin/types";

/**
 * Recycle Bin engine, against an in-memory database that enforces primary
 * keys, foreign keys and ON DELETE CASCADE / SET NULL like Postgres does.
 */

type Perms = Partial<Record<string, "view" | "edit">>;

const TEAM = "team-1";
const OTHER_TEAM = "team-2";

let db: MemoryDb;

const TABLE_MODULE: Record<string, string> = {
  contacts: "contacts",
  contact_activities: "contacts",
  contact_documents: "contacts",
  contact_group_members: "contacts",
  tasks: "tasks",
  task_activities: "tasks",
  pipeline_items: "pipeline",
  pipeline_item_activities: "pipeline",
  pipeline_item_attachments: "pipeline",
  documents: "documents",
  document_activities: "documents",
  calendar_events: "calendar",
  calendars: "calendar",
};

/** The caller's client: RLS by module permission in TEAM, like the real
 *  team_select / team_delete policies and the recycle_bin select policy. */
function userCtx(userId: string, perms: Perms): EngineCtx {
  const can = (module: string, level: "view" | "edit") => {
    const p = perms[module];
    return level === "view" ? p === "view" || p === "edit" : p === "edit";
  };
  const binModule = (row: Row) =>
    RECYCLE_BIN_MODULE[row.entity_type as RecycleBinEntityType];
  const base = db.client(
    {
      read: (table, row) => {
        if (row.team_id !== TEAM) return false;
        if (table === "recycle_bin") return can(binModule(row), "edit");
        const mod = TABLE_MODULE[table];
        return mod ? can(mod, "view") : true;
      },
      write: (table) => {
        const mod = TABLE_MODULE[table];
        return mod ? can(mod, "edit") : false;
      },
    },
    { sub: userId },
  );
  const user = {
    ...base,
    rpc: async (_name: string, args: { p_module: string }) => ({
      data: can(args.p_module, "edit") ? [TEAM] : [],
      error: null,
    }),
  } as unknown as Db;
  return {
    user,
    admin: db.client() as unknown as Db,
    userId,
    actorName: "דנה כהן",
  };
}

const owner = () =>
  userCtx("u-owner", {
    contacts: "edit",
    tasks: "edit",
    pipeline: "edit",
    documents: "edit",
    calendar: "edit",
  });

beforeEach(() => {
  db = new MemoryDb();
  db.users = new Set(["u-owner", "u-member"]);
  db.primaryKeys.contact_group_members = ["group_id", "contact_id"];
  // FKs that restore must respect.
  db.fks = [
    { table: "contacts", column: "user_id", ref: "auth.users" },
    { table: "tasks", column: "user_id", ref: "auth.users" },
    { table: "task_activities", column: "user_id", ref: "auth.users" },
    { table: "tasks", column: "linked_contact_id", ref: "contacts" },
    { table: "pipeline_items", column: "pipeline_id", ref: "pipelines" },
    { table: "calendar_events", column: "calendar_id", ref: "calendars" },
    { table: "contact_group_members", column: "group_id", ref: "contact_groups" },
  ];
  db.onDelete = [
    { parent: "contacts", child: "contact_activities", column: "contact_id", mode: "cascade" },
    { parent: "contacts", child: "contact_documents", column: "contact_id", mode: "cascade" },
    { parent: "contacts", child: "contact_group_members", column: "contact_id", mode: "cascade" },
    { parent: "contacts", child: "tasks", column: "linked_contact_id", mode: "set null" },
    { parent: "contacts", child: "documents", column: "recipient_contact_id", mode: "set null" },
    { parent: "contacts", child: "pipeline_items", column: "contact_id", mode: "set null" },
    { parent: "contacts", child: "facebook_leads", column: "contact_id", mode: "set null" },
    { parent: "tasks", child: "task_activities", column: "task_id", mode: "cascade" },
    { parent: "pipeline_items", child: "pipeline_item_activities", column: "item_id", mode: "cascade" },
    { parent: "pipeline_items", child: "pipeline_item_attachments", column: "item_id", mode: "cascade" },
  ];

  db.seed("teams", [{ id: TEAM }, { id: OTHER_TEAM }]);
  db.seed("contact_groups", [{ id: "g-1", team_id: TEAM }]);
  db.seed("contacts", [
    { id: "c-1", team_id: TEAM, user_id: "u-member", full_name: "רון לוי", created_at: "2026-01-02T10:00:00Z" },
    { id: "c-2", team_id: TEAM, user_id: "u-owner", full_name: "", company: "אקמה", created_at: "2026-01-03T10:00:00Z" },
  ]);
  db.seed("contact_activities", [
    { id: "ca-1", contact_id: "c-1", team_id: TEAM, user_id: "u-member", body: "שיחה" },
    { id: "ca-2", contact_id: "c-1", team_id: TEAM, user_id: "u-owner", body: "פגישה" },
  ]);
  db.seed("contact_documents", [
    { id: "cd-1", contact_id: "c-1", team_id: TEAM, user_id: "u-member", file_name: "ת.ז.pdf", file_path: "u-member/c-1/123_id.pdf" },
  ]);
  db.seed("contact_group_members", [{ group_id: "g-1", contact_id: "c-1", team_id: TEAM }]);
  db.seed("tasks", [
    { id: "t-1", team_id: TEAM, user_id: "u-member", title: "להתקשר", linked_contact_id: "c-1", status: "פתוח", created_at: "2026-02-01T08:00:00Z" },
  ]);
  db.seed("task_activities", [
    { id: "ta-1", task_id: "t-1", team_id: TEAM, user_id: "u-member", body: "עודכן" },
  ]);
  db.seed("pipelines", [{ id: "pl-1", team_id: TEAM }]);
  db.seed("pipeline_items", [
    { id: "p-1", team_id: TEAM, user_id: "u-owner", pipeline_id: "pl-1", title: "עסקה", contact_id: "c-1" },
  ]);
  db.seed("pipeline_item_attachments", [
    { id: "pa-1", item_id: "p-1", team_id: TEAM, user_id: "u-owner", name: "x.pdf", url: "https://x.supabase.co/storage/v1/object/public/pipeline-attachments/u-owner/p-1/1_x.pdf" },
  ]);
  db.seed("documents", [
    { id: "d-1", team_id: TEAM, user_id: "u-owner", title: "חוזה", doc_number: "חתימה-001", recipient_contact_id: "c-1", pdf_path: "u-owner/d-1/h.pdf" },
  ]);
  db.seed("facebook_leads", [{ id: "fl-1", contact_id: "c-1" }]);
  db.seed("calendars", [
    { id: "cal-1", team_id: TEAM, position: 0, created_at: "2026-01-01" },
    { id: "cal-2", team_id: TEAM, position: 1, created_at: "2026-01-01" },
  ]);
  db.seed("calendar_events", [
    { id: "e-1", team_id: TEAM, user_id: "u-owner", calendar_id: "cal-2", title: "פגישה", external_id: "g-123", source: "google", source_calendar_id: "primary", origin: "crm" },
  ]);
  db.addObject("contact-documents", "u-member/c-1/123_id.pdf");
});

describe("delete → bin: snapshot", () => {
  it("captures the row, its cascaded children and the references SET NULL would blank", async () => {
    const res = await moveRowsToBin(owner(), "contact", ["c-1"]);
    expect(res.error).toBeUndefined();
    expect(res.movedIds).toEqual(["c-1"]);

    // Really gone, children cascaded, references nulled — like Postgres.
    expect(db.table("contacts").map((r) => r.id)).toEqual(["c-2"]);
    expect(db.table("contact_activities")).toEqual([]);
    expect(db.table("tasks")[0].linked_contact_id).toBeNull();
    expect(db.table("pipeline_items")[0].contact_id).toBeNull();

    const [bin] = db.table("recycle_bin");
    expect(bin).toMatchObject({
      id: res.binIds[0],
      team_id: TEAM,
      entity_type: "contact",
      entity_id: "c-1",
      title: "רון לוי",
      deleted_by: "u-owner",
      deleted_by_name: "דנה כהן",
    });
    const p = bin.payload as {
      row: Row;
      children: Record<string, Row[]>;
      refs: Record<string, string[]>;
    };
    expect(p.row).toMatchObject({ id: "c-1", created_at: "2026-01-02T10:00:00Z" });
    expect(p.children.contact_activities.map((r) => r.id).sort()).toEqual(["ca-1", "ca-2"]);
    expect(p.children.contact_documents.map((r) => r.id)).toEqual(["cd-1"]);
    expect(p.children.contact_group_members).toEqual([
      { group_id: "g-1", contact_id: "c-1", team_id: TEAM },
    ]);
    expect(p.refs).toEqual({
      "tasks.linked_contact_id": ["t-1"],
      "documents.recipient_contact_id": ["d-1"],
      "pipeline_items.contact_id": ["p-1"],
      "facebook_leads.contact_id": ["fl-1"],
    });
    // Files are kept for a restore; purge removes them.
    expect(bin.storage_objects).toEqual([
      { bucket: "contact-documents", path: "u-member/c-1/123_id.pdf" },
    ]);
    expect(db.removedObjects).toEqual([]);
  });

  it("captures task timelines and project attachments", async () => {
    await moveRowsToBin(owner(), "task", ["t-1"]);
    await moveRowsToBin(owner(), "pipeline_item", ["p-1"]);
    const task = db.table("recycle_bin").find((b) => b.entity_type === "task")!;
    const item = db.table("recycle_bin").find((b) => b.entity_type === "pipeline_item")!;
    expect((task.payload as { children: Record<string, Row[]> }).children.task_activities[0].id).toBe("ta-1");
    expect((item.payload as { children: Record<string, Row[]> }).children.pipeline_item_attachments[0].id).toBe("pa-1");
    expect(item.storage_objects).toEqual([
      {
        bucket: "pipeline-attachments",
        path: "u-owner/p-1/1_x.pdf",
        url: "https://x.supabase.co/storage/v1/object/public/pipeline-attachments/u-owner/p-1/1_x.pdf",
      },
    ]);
  });

  it("deletes nothing when the snapshot cannot be written", async () => {
    db.failOn["recycle_bin:insert"] = "boom";
    const res = await moveRowsToBin(owner(), "contact", ["c-1"]);
    expect(res.error).toContain("המחיקה בוטלה");
    expect(res.movedIds).toEqual([]);
    expect(db.table("contacts").map((r) => r.id)).toContain("c-1");
    expect(db.table("contact_activities")).toHaveLength(2);
  });

  it("removes the snapshot again when the delete itself fails", async () => {
    db.failOn["contacts:delete"] = "deadlock";
    const res = await moveRowsToBin(owner(), "contact", ["c-1"]);
    expect(res.error).toContain("deadlock");
    expect(db.table("contacts").map((r) => r.id)).toContain("c-1");
    expect(db.table("recycle_bin")).toEqual([]);
  });
});

describe("restore", () => {
  it("re-inserts the row and its children with their ORIGINAL ids and re-attaches references", async () => {
    const del = await moveRowsToBin(owner(), "contact", ["c-1"]);
    const res = await restoreBinRows(owner(), del.binIds);
    expect(res.failed).toEqual([]);
    expect(res.restored.map((r) => r.entityId)).toEqual(["c-1"]);

    const contact = db.table("contacts").find((r) => r.id === "c-1")!;
    expect(contact).toMatchObject({
      user_id: "u-member", // original author, not the restorer
      created_at: "2026-01-02T10:00:00Z",
      full_name: "רון לוי",
    });
    expect(db.table("contact_activities").map((r) => r.id).sort()).toEqual(["ca-1", "ca-2"]);
    expect(db.table("contact_documents").map((r) => r.id)).toEqual(["cd-1"]);
    expect(db.table("contact_group_members")).toHaveLength(1);
    expect(db.table("tasks")[0].linked_contact_id).toBe("c-1");
    expect(db.table("documents")[0].recipient_contact_id).toBe("c-1");
    expect(db.table("pipeline_items")[0].contact_id).toBe("c-1");
    expect(db.table("facebook_leads")[0].contact_id).toBe("c-1");
    expect(db.table("recycle_bin")).toEqual([]);
  });

  it("does not clobber a reference that was re-linked while the contact was in the bin", async () => {
    const del = await moveRowsToBin(owner(), "contact", ["c-1"]);
    db.table("pipeline_items")[0].contact_id = "c-2";
    await restoreBinRows(owner(), del.binIds);
    expect(db.table("pipeline_items")[0].contact_id).toBe("c-2");
    expect(db.table("tasks")[0].linked_contact_id).toBe("c-1");
  });

  it("restores what it can and reports what it can't", async () => {
    // Task linked to a contact that is deleted too (and not restored) …
    const delTask = await moveRowsToBin(owner(), "task", ["t-1"]);
    await moveRowsToBin(owner(), "contact", ["c-1"]);
    // … and whose timeline author has left (auth user gone).
    db.users.delete("u-member");
    const res = await restoreBinRows(owner(), delTask.binIds);
    expect(res.failed).toEqual([]);
    const task = db.table("tasks").find((r) => r.id === "t-1")!;
    expect(task.linked_contact_id).toBeNull();
    expect(task.user_id).toBe("u-owner"); // handed to the restorer
    expect(db.table("task_activities").map((r) => r.id)).toEqual(["ta-1"]);
    expect(res.warnings.join(" ")).toContain("איש הקשר");
  });

  it("restores a contact before a task restored together with it, so the link survives", async () => {
    const delTask = await moveRowsToBin(owner(), "task", ["t-1"]);
    const delContact = await moveRowsToBin(owner(), "contact", ["c-1"]);
    await restoreBinRows(owner(), [...delTask.binIds, ...delContact.binIds]);
    expect(db.table("tasks").find((r) => r.id === "t-1")!.linked_contact_id).toBe("c-1");
  });

  it("refuses a project whose pipeline is gone and keeps it in the bin", async () => {
    const del = await moveRowsToBin(owner(), "pipeline_item", ["p-1"]);
    db.tables.pipelines = [];
    const res = await restoreBinRows(owner(), del.binIds);
    expect(res.restored).toEqual([]);
    expect(res.failed[0].error).toContain("הפייפליין");
    expect(db.table("recycle_bin")).toHaveLength(1);
  });

  it("calendar: falls back to another calendar, and drops the dead Google id when the Google copy was deleted", async () => {
    const del = await moveRowsToBin(owner(), "calendar_event", ["e-1"], {
      meta: { googleDeleted: true },
    });
    db.tables.calendars = db.table("calendars").filter((c) => c.id !== "cal-2");
    const res = await restoreBinRows(owner(), del.binIds);
    const ev = db.table("calendar_events").find((r) => r.id === "e-1")!;
    expect(ev).toMatchObject({
      calendar_id: "cal-1",
      external_id: null,
      source: "local",
      source_calendar_id: null,
      origin: "crm",
    });
    expect(res.warnings.join(" ")).toContain("ליומן אחר");
    expect(res.restored[0].originalRow.external_id).toBe("g-123");
  });

  it("calendar: keeps the Google id when the Google copy still exists, and the Label origin", async () => {
    // calendar_events_origin_on_insert: source = 'google' ⇒ origin = 'google'.
    db.beforeInsert.calendar_events = (r) => {
      if (r.source === "google") r.origin = "google";
    };
    const del = await moveRowsToBin(owner(), "calendar_event", ["e-1"]);
    await restoreBinRows(owner(), del.binIds);
    expect(db.table("calendar_events")[0]).toMatchObject({
      external_id: "g-123",
      origin: "crm", // a Label meeting must not become "from Google"
    });
  });

  it("a second restore of a stale entry reports 'already exists' and clears it", async () => {
    const del = await moveRowsToBin(owner(), "task", ["t-1"]);
    const binRow = { ...db.table("recycle_bin")[0] };
    await restoreBinRows(owner(), del.binIds);
    db.seed("recycle_bin", [binRow]); // e.g. two tabs restoring at once
    const res = await restoreBinRows(owner(), del.binIds);
    expect(res.restored).toEqual([]);
    expect(res.failed).toEqual([]);
    expect(res.warnings.join(" ")).toContain("כבר קיים");
    expect(db.table("recycle_bin")).toEqual([]);
  });

  it("refuses a snapshot filed under another team", async () => {
    const del = await moveRowsToBin(owner(), "task", ["t-1"]);
    const bin = db.table("recycle_bin")[0];
    (bin.payload as { row: Row }).row.team_id = OTHER_TEAM;
    const res = await restoreBinRows(owner(), del.binIds);
    expect(res.failed[0].error).toContain("פגומים");
    expect(db.table("tasks")).toEqual([]);
  });
});

describe("permissions", () => {
  it("a user without delete permission cannot delete, and no snapshot is written", async () => {
    const viewer = userCtx("u-member", { tasks: "view" });
    const res = await moveRowsToBin(viewer, "task", ["t-1"]);
    expect(res.error).toBe(BIN_DELETE_DENIED);
    expect(db.table("tasks")).toHaveLength(1);
    expect(db.table("recycle_bin")).toEqual([]);
  });

  it("only rows of entity types the user may delete are listed, restorable or purgeable", async () => {
    const delContact = await moveRowsToBin(owner(), "contact", ["c-2"]);
    const delTask = await moveRowsToBin(owner(), "task", ["t-1"]);
    const member = userCtx("u-member", { contacts: "view", tasks: "edit" });

    const listed = await listBinRows(member.user, TEAM);
    expect(listed.map((r) => r.entityType)).toEqual(["task"]);

    const restore = await restoreBinRows(member, delContact.binIds);
    expect(restore.restored).toEqual([]);
    expect(restore.denied).toEqual(delContact.binIds);
    expect(db.table("contacts").map((r) => r.id)).not.toContain("c-2");

    const purge = await purgePermittedBinRows(member, delContact.binIds);
    expect(purge.purgedIds).toEqual([]);
    expect(purge.denied).toEqual(delContact.binIds);
    expect(db.table("recycle_bin")).toHaveLength(2);

    // The owner sees everything.
    const all = await listBinRows(owner().user, TEAM);
    expect(all.map((r) => r.entityType).sort()).toEqual(["contact", "task"]);
    expect(delTask.binIds).toHaveLength(1);
  });

  it("restore re-checks writable_team_ids even when the row is readable", async () => {
    const del = await moveRowsToBin(owner(), "task", ["t-1"]);
    const ctx = owner();
    (ctx.user as unknown as { rpc: unknown }).rpc = async () => ({ data: [], error: null });
    const res = await restoreBinRows(ctx, del.binIds);
    expect(res.denied).toEqual(del.binIds);
    expect(db.table("tasks")).toEqual([]);
  });
});

describe("purge", () => {
  function seedBin(id: string, purgeAfter: string, storage: Row[]) {
    db.seed("recycle_bin", [
      {
        id,
        team_id: TEAM,
        entity_type: "document",
        entity_id: `doc-${id}`,
        title: id,
        payload: { v: 1, row: {}, children: {}, refs: {}, meta: {} },
        storage_objects: storage,
        purge_after: purgeAfter,
      },
    ]);
  }

  it("removes only expired entries, and only storage nothing else still uses", async () => {
    db.addObject("documents", "u-1/doc-old/a.pdf");
    db.addObject("documents", "u-1/doc-old/older.pdf");
    db.addObject("documents", "u-1/doc-new/b.pdf");
    db.addObject("documents", "shared/s.pdf");
    // A live document still points at shared/s.pdf (a duplicate).
    db.seed("documents", [{ id: "live", team_id: TEAM, pdf_path: "shared/s.pdf" }]);

    seedBin("old", "2026-10-01T00:00:00.000Z", [
      { bucket: "documents", path: "u-1/doc-old/a.pdf" },
      { bucket: "documents", prefix: "u-1/doc-old" },
      { bucket: "documents", path: "shared/s.pdf" },
    ]);
    seedBin("new", "2026-11-20T00:00:00.000Z", [
      { bucket: "documents", path: "u-1/doc-new/b.pdf" },
    ]);

    const res = await purgeExpiredBinRows(
      db.client() as unknown as Db,
      new Date("2026-10-22T03:00:00.000Z"),
    );
    expect(res.purgedIds).toEqual(["old"]);
    expect(db.table("recycle_bin").map((r) => r.id)).toEqual(["new"]);
    expect(db.removedObjects.sort()).toEqual([
      "documents/u-1/doc-old/a.pdf",
      "documents/u-1/doc-old/older.pdf",
    ]);
    expect(db.storage.documents.has("shared/s.pdf")).toBe(true);
    expect(db.storage.documents.has("u-1/doc-new/b.pdf")).toBe(true);
  });

  it("keeps a file another (unexpired) bin entry still needs", async () => {
    db.addObject("documents", "u-1/doc-a/a.pdf");
    seedBin("a", "2026-10-01T00:00:00.000Z", [{ bucket: "documents", path: "u-1/doc-a/a.pdf" }]);
    seedBin("b", "2026-11-01T00:00:00.000Z", [{ bucket: "documents", path: "u-1/doc-a/a.pdf" }]);
    await purgeExpiredBinRows(db.client() as unknown as Db, new Date("2026-10-22T00:00:00Z"));
    expect(db.removedObjects).toEqual([]);
    expect(db.table("recycle_bin").map((r) => r.id)).toEqual(["b"]);
  });

  it("manual purge of a deleted contact removes its files", async () => {
    const del = await moveRowsToBin(owner(), "contact", ["c-1"]);
    const res = await purgePermittedBinRows(owner(), del.binIds);
    expect(res.purgedIds).toEqual(del.binIds);
    expect(db.removedObjects).toEqual(["contact-documents/u-member/c-1/123_id.pdf"]);
    expect(db.table("recycle_bin")).toEqual([]);
  });
});

describe("helpers", () => {
  it("daysRemaining rounds up and never goes below zero", () => {
    const now = Date.parse("2026-10-22T12:00:00Z");
    expect(daysRemaining("2026-11-21T12:00:00Z", now)).toBe(30);
    expect(daysRemaining("2026-10-22T13:00:00Z", now)).toBe(1);
    expect(daysRemaining("2026-10-21T12:00:00Z", now)).toBe(0);
    expect(daysRemaining("garbage", now)).toBe(0);
  });

  it("parses pipeline attachment storage paths from public URLs only", () => {
    expect(
      pipelineAttachmentPath(
        "https://x.supabase.co/storage/v1/object/public/pipeline-attachments/u/i/a%20b.pdf?t=1",
      ),
    ).toBe("u/i/a b.pdf");
    expect(pipelineAttachmentPath("https://example.com/file.pdf")).toBeNull();
  });
});

// BUG-015 — found only against the live database: `contacts.phone_normalised`
// is `generated always … stored`, the snapshot is `select *`, and Postgres
// refuses an insert that writes a generated column. Every contact restore
// failed. The in-memory db now rejects generated columns the same way.
describe("restore and generated columns (BUG-015)", () => {
  it("restores a contact whose snapshot carries the generated phone_normalised", async () => {
    db.generatedColumns.contacts = ["phone_normalised"];
    // The live row carries the computed value, as `select *` returns it.
    db.seed("contacts", [
      { id: "c-gen", team_id: TEAM, user_id: "u-owner", full_name: "גל", phone: "050-1234567", phone_normalised: "972501234567" },
    ]);
    const ctx = owner();
    const moved = await moveRowsToBin(ctx, "contact", ["c-gen"], { teamId: TEAM });
    expect(moved.binIds).toHaveLength(1);

    const res = await restoreBinRows(ctx, moved.binIds);
    expect(res.failed).toEqual([]);
    expect(res.restored.map((r) => r.entityId)).toEqual(["c-gen"]);
    expect(db.table("contacts").some((r) => r.id === "c-gen")).toBe(true);
  });

  it("still restores when a generated column it doesn't know about is refused", async () => {
    // A generated column added by a future migration: the engine drops the
    // column Postgres names and retries instead of failing the restore.
    db.generatedColumns.tasks = ["title_search"];
    db.seed("tasks", [
      { id: "t-gen", team_id: TEAM, user_id: "u-owner", title: "משימה", status: "פתוח", title_search: "משימה" },
    ]);
    const ctx = owner();
    const moved = await moveRowsToBin(ctx, "task", ["t-gen"], { teamId: TEAM });
    const res = await restoreBinRows(ctx, moved.binIds);
    expect(res.failed).toEqual([]);
    expect(db.table("tasks").some((r) => r.id === "t-gen")).toBe(true);
  });
});
