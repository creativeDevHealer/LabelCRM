import { describe, it, expect, beforeEach } from "vitest";
import { MemoryDb, type Row } from "./helpers/memory-db";
import {
  listBinRows,
  moveRowsToBin,
  purgePermittedBinRows,
  restoreBinRows,
  type Db,
  type EngineCtx,
} from "@/lib/recycle-bin/engine";
import { RECYCLE_BIN_MODULE, type RecycleBinEntityType } from "@/lib/recycle-bin/types";

/**
 * Recycle Bin — whole pipelines and whole calendars: ONE bin row each, a
 * single restore brings back everything inside, purge removes everything
 * (and the files only they used).
 */

const TEAM = "team-1";
let db: MemoryDb;

const TABLE_MODULE: Record<string, string> = {
  pipelines: "pipeline",
  pipeline_items: "pipeline",
  pipeline_item_activities: "pipeline",
  pipeline_item_attachments: "pipeline",
  calendars: "calendar",
  calendar_events: "calendar",
};

function userCtx(userId: string, perms: Record<string, "view" | "edit">): EngineCtx {
  const can = (m: string, level: "view" | "edit") =>
    level === "view" ? !!perms[m] : perms[m] === "edit";
  const base = db.client(
    {
      read: (table, row) => {
        if (row.team_id !== TEAM) return false;
        if (table === "recycle_bin") {
          return can(RECYCLE_BIN_MODULE[row.entity_type as RecycleBinEntityType], "edit");
        }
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
  return {
    user: {
      ...base,
      rpc: async (_n: string, a: { p_module: string }) => ({
        data: can(a.p_module, "edit") ? [TEAM] : [],
        error: null,
      }),
    } as unknown as Db,
    admin: db.client() as unknown as Db,
    userId,
    actorName: "דנה",
  };
}
const owner = () => userCtx("u-owner", { pipeline: "edit", calendar: "edit", contacts: "edit" });

const ids = (t: string) => db.table(t).map((r: Row) => r.id).sort();

beforeEach(() => {
  db = new MemoryDb();
  db.users = new Set(["u-owner"]);
  db.fks = [
    { table: "pipeline_items", column: "pipeline_id", ref: "pipelines" },
    { table: "pipeline_items", column: "contact_id", ref: "contacts" },
    { table: "pipeline_item_activities", column: "item_id", ref: "pipeline_items" },
    { table: "pipeline_item_attachments", column: "item_id", ref: "pipeline_items" },
    { table: "calendar_events", column: "calendar_id", ref: "calendars" },
  ];
  db.onDelete = [
    { parent: "pipelines", child: "pipeline_items", column: "pipeline_id", mode: "cascade" },
    { parent: "pipeline_items", child: "pipeline_item_activities", column: "item_id", mode: "cascade" },
    { parent: "pipeline_items", child: "pipeline_item_attachments", column: "item_id", mode: "cascade" },
    { parent: "pipeline_items", child: "facebook_leads", column: "pipeline_item_id", mode: "set null" },
    { parent: "calendars", child: "calendar_events", column: "calendar_id", mode: "cascade" },
  ];
  // calendar_events_origin_on_insert / calendars_origin_on_insert.
  db.beforeInsert.calendar_events = (r) => {
    if (r.source === "google") r.origin = "google";
  };
  db.beforeInsert.calendars = (r) => {
    if (r.external_calendar_id) r.origin = "google";
  };

  db.seed("contacts", [{ id: "c-1", team_id: TEAM }]);
  db.seed("pipelines", [
    {
      id: "pl-1",
      team_id: TEAM,
      user_id: "u-owner",
      name: "מכירות",
      stages: [{ key: "new", label: "ליד חדש", color: "#A6E22D" }],
      created_at: "2026-03-01T00:00:00Z",
    },
    { id: "pl-2", team_id: TEAM, user_id: "u-owner", name: "שירות" },
  ]);
  db.seed("pipeline_items", [
    { id: "p-1", team_id: TEAM, user_id: "u-owner", pipeline_id: "pl-1", title: "עסקה א", contact_id: "c-1", stage_key: "new" },
    { id: "p-2", team_id: TEAM, user_id: "u-owner", pipeline_id: "pl-1", title: "עסקה ב", contact_id: null, stage_key: "new" },
    { id: "p-9", team_id: TEAM, user_id: "u-owner", pipeline_id: "pl-2", title: "אחר" },
  ]);
  db.seed("pipeline_item_activities", [
    { id: "pia-1", item_id: "p-1", team_id: TEAM, user_id: "u-owner", body: "שיחה" },
  ]);
  db.seed("pipeline_item_attachments", [
    { id: "pat-1", item_id: "p-2", team_id: TEAM, user_id: "u-owner", url: "https://x/storage/v1/object/public/pipeline-attachments/u-owner/p-2/a.pdf" },
  ]);
  db.seed("facebook_leads", [{ id: "fl-1", pipeline_item_id: "p-1" }]);
  db.addObject("pipeline-attachments", "u-owner/p-2/a.pdf");

  db.seed("calendars", [
    { id: "cal-1", team_id: TEAM, user_id: "u-owner", name: "פגישות", position: 0, origin: "crm", external_calendar_id: null },
    { id: "cal-g", team_id: TEAM, user_id: "u-owner", name: "Google", position: 1, origin: "google", external_calendar_id: "work@gmail.com" },
  ]);
  db.seed("calendar_events", [
    { id: "e-1", team_id: TEAM, user_id: "u-owner", calendar_id: "cal-1", title: "א", source: "google", external_id: "g-1", origin: "crm" },
    { id: "e-2", team_id: TEAM, user_id: "u-owner", calendar_id: "cal-1", title: "ב", source: "local", external_id: null, origin: "crm" },
  ]);
});

describe("pipeline → bin", () => {
  it("is ONE bin row holding the pipeline, every project, their timelines, attachments and links", async () => {
    const res = await moveRowsToBin(owner(), "pipeline", ["pl-1"]);
    expect(res.error).toBeUndefined();
    expect(db.table("recycle_bin")).toHaveLength(1);
    const [bin] = db.table("recycle_bin");
    expect(bin).toMatchObject({
      entity_type: "pipeline",
      entity_id: "pl-1",
      title: "מכירות",
      details: "2 פרויקטים",
    });
    const p = bin.payload as {
      row: Row;
      children: Record<string, Row[]>;
      links: { table: string; column: string; value: string; ids: string[] }[];
    };
    expect(p.row.stages).toEqual([{ key: "new", label: "ליד חדש", color: "#A6E22D" }]);
    expect(p.children.pipeline_items.map((r) => r.id).sort()).toEqual(["p-1", "p-2"]);
    expect(p.children.pipeline_item_activities.map((r) => r.id)).toEqual(["pia-1"]);
    expect(p.children.pipeline_item_attachments.map((r) => r.id)).toEqual(["pat-1"]);
    expect(p.links).toEqual([
      { table: "facebook_leads", column: "pipeline_item_id", of: "pipeline_items", value: "p-1", ids: ["fl-1"] },
    ]);
    expect(bin.storage_objects).toEqual([
      expect.objectContaining({ bucket: "pipeline-attachments", path: "u-owner/p-2/a.pdf" }),
    ]);

    // Cascade happened; the other pipeline is untouched; files kept.
    expect(ids("pipelines")).toEqual(["pl-2"]);
    expect(ids("pipeline_items")).toEqual(["p-9"]);
    expect(db.table("facebook_leads")[0].pipeline_item_id).toBeNull();
    expect(db.removedObjects).toEqual([]);
  });

  it("one restore brings the whole pipeline back with original ids and links", async () => {
    const del = await moveRowsToBin(owner(), "pipeline", ["pl-1"]);
    const res = await restoreBinRows(owner(), del.binIds);
    expect(res.failed).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(ids("pipelines")).toEqual(["pl-1", "pl-2"]);
    expect(db.table("pipelines").find((r) => r.id === "pl-1")).toMatchObject({
      name: "מכירות",
      created_at: "2026-03-01T00:00:00Z",
    });
    expect(ids("pipeline_items")).toEqual(["p-1", "p-2", "p-9"]);
    expect(db.table("pipeline_items").find((r) => r.id === "p-1")!.contact_id).toBe("c-1");
    expect(ids("pipeline_item_activities")).toEqual(["pia-1"]);
    expect(ids("pipeline_item_attachments")).toEqual(["pat-1"]);
    expect(db.table("facebook_leads")[0].pipeline_item_id).toBe("p-1");
    expect(db.table("recycle_bin")).toEqual([]);
  });

  it("clears a project's contact link when that contact is gone, and says so", async () => {
    const del = await moveRowsToBin(owner(), "pipeline", ["pl-1"]);
    db.tables.contacts = [];
    const res = await restoreBinRows(owner(), del.binIds);
    expect(db.table("pipeline_items").find((r) => r.id === "p-1")!.contact_id).toBeNull();
    expect(res.warnings.join(" ")).toContain("איש הקשר");
  });

  it("permanent delete removes everything inside, including the projects' files", async () => {
    const del = await moveRowsToBin(owner(), "pipeline", ["pl-1"]);
    const res = await purgePermittedBinRows(owner(), del.binIds);
    expect(res.purgedIds).toEqual(del.binIds);
    expect(db.removedObjects).toEqual(["pipeline-attachments/u-owner/p-2/a.pdf"]);
    expect(db.table("recycle_bin")).toEqual([]);
    expect(ids("pipeline_items")).toEqual(["p-9"]);
  });

  it("keeps a file that a live attachment still uses", async () => {
    db.seed("pipeline_item_attachments", [
      { id: "pat-9", item_id: "p-9", team_id: TEAM, url: "https://x/storage/v1/object/public/pipeline-attachments/u-owner/p-2/a.pdf" },
    ]);
    const del = await moveRowsToBin(owner(), "pipeline", ["pl-1"]);
    await purgePermittedBinRows(owner(), del.binIds);
    expect(db.removedObjects).toEqual([]);
  });

  it("a project binned on its own asks for its pipeline first, and both restore cleanly in that order", async () => {
    const delItem = await moveRowsToBin(owner(), "pipeline_item", ["p-1"]);
    const delPipe = await moveRowsToBin(owner(), "pipeline", ["pl-1"]);
    expect(db.table("recycle_bin")).toHaveLength(2);
    // The pipeline's snapshot doesn't include the separately-binned project.
    const pipeBin = db.table("recycle_bin").find((b) => b.entity_type === "pipeline")!;
    expect((pipeBin.payload as { children: Record<string, Row[]> }).children.pipeline_items.map((r) => r.id)).toEqual(["p-2"]);

    const first = await restoreBinRows(owner(), delItem.binIds);
    expect(first.restored).toEqual([]);
    expect(first.failed[0].error).toContain("יש לשחזר קודם את הפייפליין");
    expect(db.table("recycle_bin")).toHaveLength(2);

    const pipe = await restoreBinRows(owner(), delPipe.binIds);
    expect(pipe.failed).toEqual([]);
    expect(ids("pipeline_items")).toEqual(["p-2", "p-9"]);
    expect(db.table("recycle_bin").map((b) => b.entity_type)).toEqual(["pipeline_item"]);

    const item = await restoreBinRows(owner(), delItem.binIds);
    expect(item.failed).toEqual([]);
    expect(ids("pipeline_items")).toEqual(["p-1", "p-2", "p-9"]);
    expect(db.table("facebook_leads")[0].pipeline_item_id).toBe("p-1");
  });

  it("restoring both together works regardless of the order requested", async () => {
    const delItem = await moveRowsToBin(owner(), "pipeline_item", ["p-1"]);
    const delPipe = await moveRowsToBin(owner(), "pipeline", ["pl-1"]);
    const res = await restoreBinRows(owner(), [...delItem.binIds, ...delPipe.binIds]);
    expect(res.failed).toEqual([]);
    expect(ids("pipeline_items")).toEqual(["p-1", "p-2", "p-9"]);
  });

  it("a project whose pipeline is gone for good still says it can't be restored", async () => {
    const delItem = await moveRowsToBin(owner(), "pipeline_item", ["p-1"]);
    db.tables.pipelines = db.table("pipelines").filter((p) => p.id !== "pl-1");
    const res = await restoreBinRows(owner(), delItem.binIds);
    expect(res.failed[0].error).toContain("נמחק לצמיתות");
  });

  it("only pipeline editors see or act on a binned pipeline", async () => {
    const del = await moveRowsToBin(owner(), "pipeline", ["pl-1"]);
    const viewer = userCtx("u-x", { pipeline: "view", calendar: "edit" });
    expect(await listBinRows(viewer.user, TEAM)).toEqual([]);
    const res = await restoreBinRows(viewer, del.binIds);
    expect(res.denied).toEqual(del.binIds);
    const listed = await listBinRows(owner().user, TEAM);
    expect(listed[0]).toMatchObject({ entityType: "pipeline", details: "2 פרויקטים" });
  });
});

describe("calendar → bin", () => {
  it("is ONE bin row; one restore brings back the calendar and every event, Google links and origins intact", async () => {
    const del = await moveRowsToBin(owner(), "calendar", ["cal-1"]);
    expect(db.table("recycle_bin")).toHaveLength(1);
    expect(db.table("recycle_bin")[0]).toMatchObject({
      entity_type: "calendar",
      title: "פגישות",
      details: "2 אירועים",
    });
    expect(db.table("calendar_events")).toEqual([]);

    const res = await restoreBinRows(owner(), del.binIds);
    expect(res.failed).toEqual([]);
    expect(ids("calendars")).toEqual(["cal-1", "cal-g"]);
    expect(ids("calendar_events")).toEqual(["e-1", "e-2"]);
    const e1 = db.table("calendar_events").find((r) => r.id === "e-1")!;
    expect(e1).toMatchObject({ external_id: "g-1", source: "google", origin: "crm" });
    expect(res.restored[0].children.calendar_events.map((r) => r.id).sort()).toEqual(["e-1", "e-2"]);
  });

  it("an event binned on its own asks for its binned calendar first", async () => {
    const delEv = await moveRowsToBin(owner(), "calendar_event", ["e-2"]);
    const delCal = await moveRowsToBin(owner(), "calendar", ["cal-1"]);
    const res = await restoreBinRows(owner(), delEv.binIds);
    expect(res.failed[0].error).toContain("יש לשחזר קודם את היומן");
    await restoreBinRows(owner(), delCal.binIds);
    const again = await restoreBinRows(owner(), delEv.binIds);
    expect(again.failed).toEqual([]);
    expect(db.table("calendar_events").find((r) => r.id === "e-2")!.calendar_id).toBe("cal-1");
  });

  it("a Google calendar the sync re-created meanwhile comes back as a Label calendar; re-imported events are skipped and counted", async () => {
    db.uniques = [
      { table: "calendars", columns: ["user_id", "external_calendar_id"], name: "calendars_user_external_unique" },
      { table: "calendar_events", columns: ["user_id", "external_id"], name: "calendar_events_unique_google_external" },
    ];
    db.seed("calendar_events", [
      { id: "eg-1", team_id: TEAM, user_id: "u-owner", calendar_id: "cal-g", title: "g1", source: "google", external_id: "x-1", origin: "google" },
      { id: "eg-2", team_id: TEAM, user_id: "u-owner", calendar_id: "cal-g", title: "g2", source: "google", external_id: "x-2", origin: "google" },
    ]);
    const del = await moveRowsToBin(owner(), "calendar", ["cal-g"]);
    // While it sat in the bin, the sync re-created the mirror and re-imported x-1.
    db.seed("calendars", [{ id: "cal-g2", team_id: TEAM, user_id: "u-owner", external_calendar_id: "work@gmail.com", origin: "google" }]);
    db.seed("calendar_events", [{ id: "eg-9", team_id: TEAM, user_id: "u-owner", calendar_id: "cal-g2", external_id: "x-1" }]);

    const res = await restoreBinRows(owner(), del.binIds);
    expect(res.failed).toEqual([]);
    expect(db.table("calendars").find((c) => c.id === "cal-g")!.external_calendar_id).toBeNull();
    expect(ids("calendar_events")).toEqual(["e-1", "e-2", "eg-2", "eg-9"]);
    const w = res.warnings.join(" | ");
    expect(w).toContain("שוחזר כיומן של Label");
    expect(w).toContain("אירוע אחד כבר קיים ביומן");
  });
});
