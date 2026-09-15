import { describe, expect, it } from "vitest";
import {
  EMPTY_GROUP_LABEL,
  NO_DATE_GROUP_LABEL,
  categoryBucket,
  compareGroupKeys,
  customFieldGroupKind,
  dateBucket,
  dateGroupKey,
  groupOptionsFromColumns,
  groupRows,
  resolveGroupKey,
} from "@/lib/grouping";
import {
  dynamicFieldGroupKind,
  groupPipelineItems,
  normalizePipelineGroupKey,
  pipelineColumnLabel,
  pipelineGroupOptions,
  type Pipeline,
  type PipelineColKey,
  type PipelineItem,
} from "@/lib/db/pipeline-types";

/**
 * Spec 8 §7 + §23 — "סדר לפי עמודה" is the same panel with the same behaviour
 * in every module, but its options are derived from that module's OWN columns
 * (categories + dates; never free text, unique values, numbers or multi-value
 * fields). Projects used to offer a fixed four-item list that ignored the
 * board's columns and custom fields.
 */

const day = (d: string) => `D:${d}`; // stand-in for a module's date formatter

describe("groupOptionsFromColumns", () => {
  it("keeps only groupable columns, in table order, with the header label", () => {
    expect(
      groupOptionsFromColumns([
        { key: "fullName", label: "שם מלא", kind: "none" },
        { key: "status", label: "סטטוס", kind: "category" },
        { key: "phone", label: "טלפון", kind: "none" },
        { key: "createdAt", label: "תאריך יצירה", kind: "date" },
      ]),
    ).toEqual([
      { key: "status", label: "סטטוס" },
      { key: "createdAt", label: "תאריך יצירה" },
    ]);
  });

  it("drops a duplicate key (first occurrence wins)", () => {
    expect(
      groupOptionsFromColumns([
        { key: "status", label: "סטטוס", kind: "category" },
        { key: "status", label: "אחר", kind: "category" },
      ]),
    ).toEqual([{ key: "status", label: "סטטוס" }]);
  });
});

describe("resolveGroupKey", () => {
  const options = [{ key: "status", label: "סטטוס" }];
  it("keeps a key that is still an option", () => {
    expect(resolveGroupKey("status", options)).toBe("status");
  });
  it("falls back to no grouping for a deleted / foreign column", () => {
    expect(resolveGroupKey("cf_gone", options)).toBeNull();
    expect(resolveGroupKey(null, options)).toBeNull();
    expect(resolveGroupKey("", options)).toBeNull();
  });
});

describe("customFieldGroupKind", () => {
  it("groups only by date custom fields (text / number are per-row)", () => {
    expect(customFieldGroupKind("date")).toBe("date");
    expect(customFieldGroupKind("text")).toBe("none");
    expect(customFieldGroupKind("number")).toBe("none");
  });
});

describe("dateGroupKey — one calendar-day bucket for every module", () => {
  it("keeps the literal day of a date-only value", () => {
    expect(dateGroupKey("2026-09-15")).toBe("2026-09-15");
  });

  it("keeps the literal day of a zone-less picker date-time", () => {
    // Same day regardless of the time — reminders at 09:00 and 18:30 share a group.
    expect(dateGroupKey("2026-09-15T09:00")).toBe("2026-09-15");
    expect(dateGroupKey("2026-09-15T18:30")).toBe("2026-09-15");
    expect(dateGroupKey("2026-09-15 18:30:00")).toBe("2026-09-15");
  });

  it("resolves a zoned timestamp to its Israel day, whatever the machine's zone", () => {
    // 22:30 UTC on 14/09 is 01:30 on 15/09 in Israel (IDT, UTC+3).
    expect(dateGroupKey("2026-09-14T22:30:00+00:00")).toBe("2026-09-15");
    expect(dateGroupKey("2026-09-14T22:30:00.000Z")).toBe("2026-09-15");
    // Midday stays on the same day.
    expect(dateGroupKey("2026-09-14T12:00:00Z")).toBe("2026-09-14");
  });

  it("returns '' for empty or unparseable values", () => {
    expect(dateGroupKey(null)).toBe("");
    expect(dateGroupKey(undefined)).toBe("");
    expect(dateGroupKey("")).toBe("");
    expect(dateGroupKey("not a date")).toBe("");
    expect(dateGroupKey("2026-13-01")).toBe("");
  });
});

describe("buckets", () => {
  it("labels a date bucket with the module's formatter", () => {
    expect(dateBucket("2026-09-15T10:00", day)).toEqual({
      key: "2026-09-15",
      label: "D:2026-09-15",
    });
  });

  it("puts undated rows in 'ללא תאריך'", () => {
    expect(dateBucket(null, day)).toEqual({ key: "", label: NO_DATE_GROUP_LABEL });
  });

  it("maps a category value to its display label", () => {
    expect(categoryBucket("new_lead", () => "ליד חדש")).toEqual({
      key: "new_lead",
      label: "ליד חדש",
    });
    expect(categoryBucket("  ")).toEqual({ key: "", label: EMPTY_GROUP_LABEL });
  });
});

describe("compareGroupKeys / groupRows", () => {
  it("orders dates chronologically, empty last", () => {
    const keys = ["", "2026-10-01", "2026-09-15"].sort((a, b) =>
      compareGroupKeys(a, b, "date"),
    );
    expect(keys).toEqual(["2026-09-15", "2026-10-01", ""]);
  });

  it("orders categories by the configured order, unknown after, empty last", () => {
    const order = ["פתוח", "בתהליך", "הושלם"];
    const keys = ["", "zzz", "הושלם", "פתוח", "aaa"].sort((a, b) =>
      compareGroupKeys(a, b, "category", order),
    );
    expect(keys).toEqual(["פתוח", "הושלם", "aaa", "zzz", ""]);
  });

  it("groups rows, keeping their incoming (sorted) order inside a group", () => {
    const rows = [
      { id: 1, s: "ב" },
      { id: 2, s: "" },
      { id: 3, s: "א" },
      { id: 4, s: "ב" },
    ];
    const groups = groupRows(rows, (r) => categoryBucket(r.s), "category", ["א", "ב"]);
    expect(groups.map((g) => [g.label, g.rows.map((r) => r.id)])).toEqual([
      ["א", [3]],
      ["ב", [1, 4]],
      [EMPTY_GROUP_LABEL, [2]],
    ]);
  });
});

/* ---------------------------------------------------------------------------
 * Projects — options derived from the board's own columns + fieldDefs.
 * ------------------------------------------------------------------------ */

const board: Pipeline = {
  id: "b1",
  name: "לידים",
  description: "",
  position: 0,
  createdAt: "",
  stages: [
    { key: "new_lead", label: "ליד חדש", color: "#000" },
    { key: "won", label: "נסגר", color: "#000", type: "success" },
  ],
  fieldDefs: [
    { key: "city", label: "עיר", type: "dropdown", options: ["חיפה", "תל אביב"] },
    { key: "tags", label: "תגיות", type: "multi", options: ["a", "b"] },
    { key: "notes", label: "הערות", type: "text" },
    { key: "budget", label: "תקציב", type: "currency" },
    { key: "meeting", label: "פגישה", type: "date" },
    { key: "vip", label: "VIP", type: "checkbox" },
    { key: "signed", label: "חתם?", type: "boolean" },
  ],
};

const item = (id: string, patch: Partial<PipelineItem> = {}): PipelineItem => ({
  id,
  pipelineId: "b1",
  title: `פרויקט ${id}`,
  description: "",
  stageKey: "new_lead",
  contactId: null,
  contactName: "",
  contactPhone: "",
  contactEmail: "",
  source: "",
  assigneeId: null,
  assignee: "",
  priority: "בינונית",
  valueAmount: null,
  deadline: null,
  followUpAt: null,
  reminderAt: null,
  lastStageChangeAt: "2026-09-01T10:00:00",
  position: 0,
  customFields: {},
  createdBy: null,
  createdAt: "2026-09-01T10:00:00",
  ...patch,
});

describe("pipelineGroupOptions", () => {
  const keys = pipelineGroupOptions(board).map((o) => o.key);

  it("offers the board's categorical + date columns, incl. its custom fields", () => {
    expect(keys).toEqual([
      "stage",
      "contact",
      "assignee",
      "priority",
      "source",
      "followUpAt",
      "deadline",
      "reminderAt",
      "lastStageChangeAt",
      "createdAt",
      "dyn:city",
      "dyn:meeting",
      "dyn:vip",
      "dyn:signed",
    ]);
  });

  it("never offers free text, amounts or multi-value fields", () => {
    for (const k of ["title", "description", "value", "dyn:notes", "dyn:budget", "dyn:tags"]) {
      expect(keys).not.toContain(k);
    }
  });

  it("labels every option exactly like the table header", () => {
    for (const o of pipelineGroupOptions(board)) {
      expect(o.label).toBe(pipelineColumnLabel(o.key as PipelineColKey, board));
    }
  });

  it("differs per board — a board without custom fields has none of them", () => {
    const plain = pipelineGroupOptions({ ...board, fieldDefs: [] }).map((o) => o.key);
    expect(plain.some((k) => k.startsWith("dyn:"))).toBe(false);
    expect(plain).toContain("stage");
  });

  it("classifies dynamic field types", () => {
    expect(dynamicFieldGroupKind("dropdown")).toBe("category");
    expect(dynamicFieldGroupKind("boolean")).toBe("category");
    expect(dynamicFieldGroupKind("date")).toBe("date");
    expect(dynamicFieldGroupKind("multi")).toBe("none");
    expect(dynamicFieldGroupKind("number")).toBe("none");
  });
});

describe("normalizePipelineGroupKey — saved views keep working", () => {
  it("passes the old keys through (they are column keys)", () => {
    expect(normalizePipelineGroupKey("none")).toBe("none");
    expect(normalizePipelineGroupKey("stage")).toBe("stage");
    expect(normalizePipelineGroupKey("followUpAt")).toBe("followUpAt");
    expect(normalizePipelineGroupKey("createdAt")).toBe("createdAt");
  });

  it("maps the pre-Spec-5.3 'status' key onto the stage", () => {
    expect(normalizePipelineGroupKey("status")).toBe("stage");
  });

  it("keeps a custom-field key and rejects garbage", () => {
    expect(normalizePipelineGroupKey("dyn:city")).toBe("dyn:city");
    expect(normalizePipelineGroupKey("bogus")).toBe("none");
    expect(normalizePipelineGroupKey(42)).toBe("none");
    expect(normalizePipelineGroupKey(null)).toBe("none");
  });
});

describe("groupPipelineItems", () => {
  const labels = (key: PipelineColKey, items: PipelineItem[]) =>
    groupPipelineItems(items, key, board, day).map((g) => [
      g.label,
      g.rows.map((r) => r.id),
    ]);

  it("groups by stage in board order, labelled with the stage name", () => {
    expect(
      labels("stage", [item("1", { stageKey: "won" }), item("2"), item("3", { stageKey: "won" })]),
    ).toEqual([
      ["ליד חדש", ["2"]],
      ["נסגר", ["1", "3"]],
    ]);
  });

  it("groups by priority in priority order", () => {
    expect(
      labels("priority", [item("1", { priority: "נמוכה" }), item("2", { priority: "קריטית" })]),
    ).toEqual([
      ["קריטית", ["2"]],
      ["נמוכה", ["1"]],
    ]);
  });

  it("groups by assignee, unassigned last", () => {
    expect(
      labels("assignee", [item("1"), item("2", { assignee: "דנה" })]),
    ).toEqual([
      ["דנה", ["2"]],
      [EMPTY_GROUP_LABEL, ["1"]],
    ]);
  });

  it("buckets a date column per day, chronologically, undated last", () => {
    expect(
      labels("deadline", [
        item("1", { deadline: "2026-10-01" }),
        item("2"),
        item("3", { deadline: "2026-09-20T09:00" }),
        item("4", { deadline: "2026-09-20T17:00" }),
      ]),
    ).toEqual([
      ["D:2026-09-20", ["3", "4"]],
      ["D:2026-10-01", ["1"]],
      [NO_DATE_GROUP_LABEL, ["2"]],
    ]);
  });

  it("groups by a dropdown custom field in its option order", () => {
    expect(
      labels("dyn:city", [
        item("1", { customFields: { city: "תל אביב" } }),
        item("2", { customFields: { city: "חיפה" } }),
      ]),
    ).toEqual([
      ["חיפה", ["2"]],
      ["תל אביב", ["1"]],
    ]);
  });

  it("treats an untouched checkbox as unchecked, an unanswered yes/no as empty", () => {
    const items = [item("1", { customFields: { vip: true, signed: false } }), item("2")];
    expect(labels("dyn:vip", items)).toEqual([
      ["כן", ["1"]],
      ["לא", ["2"]],
    ]);
    expect(labels("dyn:signed", items)).toEqual([
      ["לא", ["1"]],
      [EMPTY_GROUP_LABEL, ["2"]],
    ]);
  });

  it("groups by a custom date field", () => {
    expect(
      labels("dyn:meeting", [item("1", { customFields: { meeting: "2026-09-15" } })]),
    ).toEqual([["D:2026-09-15", ["1"]]]);
  });
});
