import { describe, it, expect, vi, beforeEach } from "vitest";
import { DEFAULT_PIPELINE_STAGES, type PipelineStage } from "@/lib/db/pipeline-types";

/**
 * Spec 8 §10 — boards carry their own statuses. A new item used to default to
 * `stage_key: "new_lead"` whenever no stage was given, a key a custom board
 * may not have — the item then sat in no column at all. It now starts in the
 * target board's FIRST status, and a key the board doesn't have is treated
 * the same way.
 */

const CUSTOM: PipelineStage[] = [
  { key: "intake", label: "קליטה", color: "#000" },
  { key: "design", label: "עיצוב", color: "#000" },
  { key: "delivered", label: "נמסר", type: "success", color: "#000" },
];

const state: {
  board: { stages: PipelineStage[] | null } | null;
  inserted: Record<string, unknown>[];
} = { board: null, inserted: [] };

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "user-1" } } }) },
    from: (table: string) => {
      if (table === "pipelines") {
        const builder: Record<string, unknown> = {};
        for (const m of ["select", "eq"]) builder[m] = () => builder;
        builder.maybeSingle = async () => ({ data: state.board, error: null });
        return builder;
      }
      return {
        insert: (row: Record<string, unknown>) => {
          state.inserted.push(row);
          return {
            select: () => ({
              single: async () => ({
                data: {
                  id: "item-1",
                  last_stage_change_at: null,
                  created_at: "2026-09-15T00:00:00.000Z",
                  ...row,
                },
                error: null,
              }),
            }),
          };
        },
      };
    },
  }),
}));

vi.mock("@/lib/billing/dal-gate", () => ({ crmReadAllowed: async () => true }));
vi.mock("@/lib/entitlements/server", () => ({
  checkAbsoluteQuota: async () => null,
  requireFeature: async () => null,
}));
vi.mock("@/lib/db/teams", () => ({ getCurrentTeamId: async () => "team-1" }));
vi.mock("@/lib/analytics/events", () => ({
  trackEventFireAndForget: vi.fn(),
  trackEvent: vi.fn(),
}));

const { createPipelineItem, resolveItemStageKey } = await import(
  "@/lib/db/pipelines"
);

beforeEach(() => {
  state.board = { stages: CUSTOM };
  state.inserted = [];
});

describe("resolveItemStageKey", () => {
  it("keeps a key the board has", () => {
    expect(resolveItemStageKey("design", CUSTOM)).toBe("design");
    expect(resolveItemStageKey(" design ", CUSTOM)).toBe("design");
  });

  it("starts in the board's first status when no stage is given", () => {
    expect(resolveItemStageKey(undefined, CUSTOM)).toBe("intake");
    expect(resolveItemStageKey(null, CUSTOM)).toBe("intake");
    expect(resolveItemStageKey("  ", CUSTOM)).toBe("intake");
  });

  it("treats a key the board doesn't have like no key", () => {
    expect(resolveItemStageKey("new_lead", CUSTOM)).toBe("intake");
  });

  it("uses the default board's statuses when the board has none stored", () => {
    expect(resolveItemStageKey(undefined, [])).toBe(DEFAULT_PIPELINE_STAGES[0].key);
    expect(resolveItemStageKey(undefined, null)).toBe(DEFAULT_PIPELINE_STAGES[0].key);
    expect(resolveItemStageKey("proposal", null)).toBe("proposal");
  });
});

describe("createPipelineItem — starting status", () => {
  it("puts an item with no stage in the custom board's first status", async () => {
    const res = await createPipelineItem({ pipelineId: "p-1", title: "פרויקט" });
    expect(res.error).toBeUndefined();
    expect(state.inserted[0].stage_key).toBe("intake");
  });

  it("keeps an explicit stage the board has", async () => {
    await createPipelineItem({ pipelineId: "p-1", stageKey: "delivered" });
    expect(state.inserted[0].stage_key).toBe("delivered");
  });

  it("does not write a stage key the board doesn't have", async () => {
    // e.g. the assistant sending "" for an empty list, or a guessed key.
    await createPipelineItem({ pipelineId: "p-1", stageKey: "new_lead" });
    await createPipelineItem({ pipelineId: "p-1", stageKey: "" });
    expect(state.inserted.map((r) => r.stage_key)).toEqual(["intake", "intake"]);
  });

  it("refuses when the target board can't be found, instead of guessing", async () => {
    state.board = null;
    const res = await createPipelineItem({ pipelineId: "missing" });
    expect(res.error).toBeTruthy();
    expect(state.inserted).toHaveLength(0);
  });
});
