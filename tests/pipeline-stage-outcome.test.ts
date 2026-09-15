import { describe, expect, it } from "vitest";
import {
  DEFAULT_PIPELINE_STAGES,
  isOpenStage,
  matchesSystemSegment,
  pipelineItemMatchesTextSearch,
  stageColor,
  stageMatchesSystemSegment,
  stageOutcome,
  stageTypeForOutcome,
  stageTypeOutcome,
  type Pipeline,
  type PipelineItem,
  type PipelineStage,
} from "@/lib/db/pipeline-types";

/**
 * Spec 8 §10 — a pipeline status has no category any more. It may carry an
 * optional outcome mark (הצלחה / ללא הצלחה / לא רלוונטי), stored in the old
 * `stage.type` field; every unmarked status is open.
 */

const stage = (over: Partial<PipelineStage> = {}): PipelineStage => ({
  key: "s",
  label: "סטטוס",
  color: "",
  ...over,
});

describe("stageOutcome / isOpenStage", () => {
  it("reads the three outcome marks", () => {
    expect(stageOutcome(stage({ type: "success" }))).toBe("success");
    expect(stageOutcome(stage({ type: "failure" }))).toBe("failure");
    expect(stageOutcome(stage({ type: "irrelevant" }))).toBe("irrelevant");
  });

  it("treats every old open type — and a missing type — as open", () => {
    for (const type of ["start", "process", "pause", undefined] as const) {
      expect(stageOutcome(stage({ type }))).toBeNull();
      expect(isOpenStage(stage({ type }))).toBe(true);
    }
  });

  it("reads raw jsonb values too (entitlements count)", () => {
    expect(stageTypeOutcome("success")).toBe("success");
    expect(stageTypeOutcome("in_progress")).toBeNull();
    expect(stageTypeOutcome(null)).toBeNull();
  });
});

describe("stageTypeForOutcome", () => {
  it("stores the outcome itself when one is picked", () => {
    expect(stageTypeForOutcome("failure", "start")).toBe("failure");
  });

  it("clearing the mark keeps an old open type untouched", () => {
    expect(stageTypeForOutcome(null, "start")).toBe("start");
    expect(stageTypeForOutcome(null, "pause")).toBe("pause");
  });

  it("clearing a former outcome — or a new stage — becomes plain open", () => {
    expect(stageTypeForOutcome(null, "success")).toBe("process");
    expect(stageTypeForOutcome(null)).toBe("process");
  });
});

describe("stageColor", () => {
  it("uses the status's own colour, whatever its outcome", () => {
    // Picking an outcome used to repaint the status in the category colour.
    expect(stageColor(stage({ type: "success", color: "#123456" }))).toBe(
      "#123456",
    );
  });

  it("falls back to the old type colour for rows saved without one", () => {
    expect(stageColor(stage({ type: "success", color: "" }))).toBe("#8B9BFF");
    expect(stageColor(stage({ color: "not-a-colour" }))).toBe("#7DD3FC");
  });

  it("keeps the default board looking as it did", () => {
    for (const s of DEFAULT_PIPELINE_STAGES) {
      expect(stageColor(s)).toBe(s.color);
    }
  });
});

describe("system tabs follow the outcome marks", () => {
  const pipeline = {
    id: "p",
    name: "",
    description: "",
    stages: [
      stage({ key: "a", type: "start" }),
      stage({ key: "b", type: "pause" }),
      stage({ key: "won", type: "success" }),
      stage({ key: "lost", type: "failure" }),
      stage({ key: "nr", type: "irrelevant" }),
    ],
    fieldDefs: [],
    position: 0,
    createdAt: "",
  } as Pipeline;
  const item = (stageKey: string) => ({ stageKey }) as PipelineItem;

  it("puts every unmarked status under פרויקטים פעילים", () => {
    expect(matchesSystemSegment("active", item("a"), pipeline)).toBe(true);
    expect(matchesSystemSegment("active", item("b"), pipeline)).toBe(true);
    expect(matchesSystemSegment("active", item("won"), pipeline)).toBe(false);
  });

  it("slices the three outcome tabs by their own mark", () => {
    expect(matchesSystemSegment("won", item("won"), pipeline)).toBe(true);
    expect(matchesSystemSegment("lost", item("lost"), pipeline)).toBe(true);
    expect(matchesSystemSegment("lost", item("nr"), pipeline)).toBe(false);
    expect(matchesSystemSegment("not_relevant", item("nr"), pipeline)).toBe(
      true,
    );
    expect(stageMatchesSystemSegment("won", pipeline.stages[0])).toBe(false);
  });
});

describe("pipeline search", () => {
  const pipeline = {
    id: "p",
    name: "",
    description: "",
    stages: [stage({ key: "follow_up", label: "פולו-אפ", type: "process" })],
    fieldDefs: [],
    position: 0,
    createdAt: "",
  } as Pipeline;
  const item = {
    id: "i1",
    title: "פרויקט",
    description: "",
    stageKey: "follow_up",
    contactName: "",
    contactPhone: "",
    contactEmail: "",
    assignee: "",
    source: "",
    priority: "בינונית",
    customFields: {},
  } as unknown as PipelineItem;

  it("matches the status name", () => {
    expect(pipelineItemMatchesTextSearch(item, "פולו", pipeline)).toBe(true);
  });

  it("no longer matches the hidden category name", () => {
    expect(pipelineItemMatchesTextSearch(item, "בתהליך", pipeline)).toBe(false);
  });
});
