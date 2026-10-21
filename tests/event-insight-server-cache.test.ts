import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStore } from "./helpers/memory-insight-store";
import {
  __resetInsightMemory,
  eventInsightKey,
  getOrGenerateInsight,
  type InsightKeyInput,
} from "@/lib/calendar/insight-cache";

/**
 * Calendar event insights — Personal, stored server-side (`ai_insights`,
 * scope personal, kind event, subject = event id, input_hash = the same
 * prompt-field hash the browser cache used).
 */

const state = {
  readGate: null as string | null,
  viewer: { userId: "u1", email: "", team: { id: "t1", ownerUserId: "owner" } } as
    | { userId: string; email: string; team: { id: string; ownerUserId: string } }
    | null,
};

vi.mock("@/lib/billing/access", () => ({
  billingReadGateError: async () => state.readGate,
}));
vi.mock("@/lib/db/ai-insights", () => ({
  insightViewer: async () => state.viewer,
  supabaseInsightStore: { read: async () => null, write: async () => false },
}));

const { getEventInsight } = await import("@/lib/ai/event-insight-service");
const { __resetInsightStoreInflight } = await import("@/lib/ai/insight-store");

const event: InsightKeyInput = {
  title: "פגישת היכרות",
  startsAt: "2026-10-23T08:00:00.000Z",
  endsAt: "2026-10-23T09:00:00.000Z",
  allDay: false,
  location: "תל אביב",
  description: "",
  participants: ["dana@example.com"],
  linkedEntity: "",
  meetLink: null,
};

beforeEach(() => {
  state.readGate = null;
  state.viewer = { userId: "u1", email: "", team: { id: "t1", ownerUserId: "owner" } };
  __resetInsightStoreInflight();
  __resetInsightMemory();
});

describe("getEventInsight", () => {
  it("stores a model answer as a personal row keyed by the event id + prompt hash", async () => {
    const { store, writes } = memoryStore();
    const generate = vi.fn(async () => ({ text: "תובנה", source: "ai" as const }));
    const res = await getEventInsight(event, "evt-1", generate, store);
    expect(res).toEqual({ text: "תובנה", source: "ai" });
    expect(writes).toHaveLength(1);
    expect(writes[0].key).toEqual({
      teamId: "t1",
      scope: "personal",
      userId: "u1",
      kind: "event",
      subjectKey: "evt-1",
    });
    expect(writes[0].hash).toBe(eventInsightKey(event));
    expect(writes[0].content).toEqual({ text: "תובנה" });
  });

  it("reuses the stored answer from another device / tab (no generation)", async () => {
    const { store } = memoryStore();
    await getEventInsight(event, "evt-1", async () => ({ text: "שמור", source: "ai" }), store);
    __resetInsightMemory(); // a different browser: empty memory layer
    const generate = vi.fn(async () => ({ text: "חדש", source: "ai" as const }));
    const res = await getEventInsight(event, "evt-1", generate, store);
    expect(res).toEqual({ text: "שמור", source: "ai" });
    expect(generate).not.toHaveBeenCalled();
  });

  it("regenerates when a prompt field changes, not when anything else does", async () => {
    const { store, rows } = memoryStore();
    const generate = vi.fn(async (i: InsightKeyInput) => ({
      text: `על ${i.title}`,
      source: "ai" as const,
    }));
    await getEventInsight(event, "evt-1", generate, store);
    await getEventInsight({ ...event, participants: [" DANA@example.com "] }, "evt-1", generate, store);
    expect(generate).toHaveBeenCalledTimes(1);
    const res = await getEventInsight({ ...event, title: "פגישת סגירה" }, "evt-1", generate, store);
    expect(res.text).toBe("על פגישת סגירה");
    expect(generate).toHaveBeenCalledTimes(2);
    expect(rows.size).toBe(1); // one row per event, overwritten
  });

  it("keys rows per user", async () => {
    const { store, rows } = memoryStore();
    await getEventInsight(event, "evt-1", async () => ({ text: "a", source: "ai" }), store);
    state.viewer = { userId: "u2", email: "", team: { id: "t1", ownerUserId: "owner" } };
    const generate = vi.fn(async () => ({ text: "b", source: "ai" as const }));
    expect((await getEventInsight(event, "evt-1", generate, store)).text).toBe("b");
    expect(generate).toHaveBeenCalledTimes(1);
    expect(rows.size).toBe(2);
  });

  it("never stores the heuristic fallback or the billing-gate message", async () => {
    const { store, writes } = memoryStore();
    await getEventInsight(event, "evt-1", async () => ({ text: "בעוד כ-3 שעות", source: "heuristic" }), store);
    // The write gate inside generate returns the billing message as heuristic.
    await getEventInsight(event, "evt-1", async () => ({ text: "נדרש מנוי", source: "heuristic" }), store);
    expect(writes).toHaveLength(0);

    state.readGate = "נדרש מנוי";
    const generate = vi.fn(async () => ({ text: "x", source: "ai" as const }));
    expect(await getEventInsight(event, "evt-1", generate, store)).toEqual({
      text: "נדרש מנוי",
      source: "heuristic",
    });
    expect(generate).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
  });

  it("falls back to the prompt hash as the subject when no id is sent", async () => {
    const { store, writes } = memoryStore();
    await getEventInsight(event, undefined, async () => ({ text: "a", source: "ai" }), store);
    expect(writes[0].key.subjectKey).toBe(`hash:${eventInsightKey(event)}`);
  });

  it("signed-out callers still get an answer, nothing stored", async () => {
    state.viewer = null;
    const { store, writes } = memoryStore();
    const res = await getEventInsight(event, "evt-1", async () => ({ text: "a", source: "ai" }), store);
    expect(res.text).toBe("a");
    expect(writes).toHaveLength(0);
  });
});

describe("browser layer + server together", () => {
  it("concurrent panel opens share one request; the server generates once", async () => {
    const { store } = memoryStore();
    const model = vi.fn(async () => ({ text: "once", source: "ai" as const }));
    const key = eventInsightKey(event);
    const open = () =>
      getOrGenerateInsight(key, async () => {
        const r = await getEventInsight(event, "evt-1", model, store);
        return { text: r.text, cacheable: r.source === "ai" };
      });
    expect(await Promise.all([open(), open()])).toEqual(["once", "once"]);
    expect(model).toHaveBeenCalledTimes(1);
  });
});
