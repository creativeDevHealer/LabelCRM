import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  REFRESH_COOLDOWN_MS,
  __resetInsightStoreInflight,
  canReuseStoredInsight,
  canonicalJson,
  hashInsightInput,
  resolveStoredInsight,
  type InsightRowKey,
  type InsightStore,
} from "@/lib/ai/insight-store";
import { memoryStore } from "./helpers/memory-insight-store";

const key: InsightRowKey = {
  teamId: "t1",
  scope: "personal",
  userId: "u1",
  kind: "dashboard",
  subjectKey: "dashboard:2026-10-01:2026-10-31",
};

beforeEach(() => __resetInsightStoreInflight());

describe("hashInsightInput", () => {
  it("ignores object key order", () => {
    expect(hashInsightInput("s", { a: 1, b: [1, 2] })).toBe(
      hashInsightInput("s", { b: [1, 2], a: 1 }),
    );
    expect(canonicalJson({ b: 1, a: { d: 1, c: 2 } })).toBe(
      '{"a":{"c":2,"d":1},"b":1}',
    );
  });
  it("changes with the data and with the salt", () => {
    expect(hashInsightInput("s", { a: 1 })).not.toBe(hashInsightInput("s", { a: 2 }));
    expect(hashInsightInput("dashboard:team", { a: 1 })).not.toBe(
      hashInsightInput("dashboard:personal", { a: 1 }),
    );
  });
});

describe("canReuseStoredInsight", () => {
  const now = Date.parse("2026-10-22T12:00:00Z");
  const fresh = { inputHash: "h", updatedAt: new Date(now - 1000).toISOString() };
  const old = { inputHash: "h", updatedAt: new Date(now - REFRESH_COOLDOWN_MS - 1).toISOString() };

  it("reuses on an unchanged hash", () => {
    expect(canReuseStoredInsight(old, "h", { now })).toBe(true);
  });
  it("regenerates on a changed hash or no row", () => {
    expect(canReuseStoredInsight(old, "other", { now })).toBe(false);
    expect(canReuseStoredInsight(null, "h", { now })).toBe(false);
  });
  it("explicit refresh regenerates, except right after a generation", () => {
    expect(canReuseStoredInsight(old, "h", { now, force: true })).toBe(false);
    expect(canReuseStoredInsight(fresh, "h", { now, force: true })).toBe(true);
  });
});

describe("resolveStoredInsight", () => {
  it("generates once, then reuses while the hash is unchanged", async () => {
    const { store, writes } = memoryStore();
    const generate = vi.fn(async () => ({ content: ["A"], store: true }));
    const a = await resolveStoredInsight({ store, key, inputHash: "h1", generate });
    const b = await resolveStoredInsight({ store, key, inputHash: "h1", generate });
    expect(a).toMatchObject({ content: ["A"], cached: false, stored: true });
    expect(b).toMatchObject({ content: ["A"], cached: true });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(writes).toHaveLength(1);
  });

  it("regenerates and overwrites when the hash changes", async () => {
    const { store, rows } = memoryStore();
    let n = 0;
    const generate = vi.fn(async () => ({ content: [`v${++n}`], store: true }));
    await resolveStoredInsight({ store, key, inputHash: "h1", generate });
    const r = await resolveStoredInsight({ store, key, inputHash: "h2", generate });
    expect(r).toMatchObject({ content: ["v2"], cached: false });
    expect(rows.size).toBe(1);
    expect([...rows.values()][0].inputHash).toBe("h2");
  });

  it("never stores a fallback answer", async () => {
    const { store, writes } = memoryStore();
    const generate = vi.fn(async () => ({ content: ["heuristic"], store: false }));
    await resolveStoredInsight({ store, key, inputHash: "h1", generate });
    await resolveStoredInsight({ store, key, inputHash: "h1", generate });
    expect(writes).toHaveLength(0);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("personal rows are per user; team rows are shared", async () => {
    const { store, rows } = memoryStore();
    const gen = (v: string) => async () => ({ content: [v], store: true });
    await resolveStoredInsight({ store, key, inputHash: "h", generate: gen("u1") });
    const u2 = await resolveStoredInsight({
      store,
      key: { ...key, userId: "u2" },
      inputHash: "h",
      generate: gen("u2"),
    });
    expect(u2).toMatchObject({ content: ["u2"], cached: false });
    const teamKey = { ...key, scope: "team" as const };
    await resolveStoredInsight({ store, key: teamKey, inputHash: "h", generate: gen("team") });
    const other = await resolveStoredInsight({
      store,
      key: { ...teamKey, userId: "u9" },
      inputHash: "h",
      generate: gen("never"),
    });
    expect(other).toMatchObject({ content: ["team"], cached: true });
    expect(rows.size).toBe(3);
  });

  it("dedupes concurrent generations for the same row + inputs", async () => {
    const { store, writes } = memoryStore();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const generate = vi.fn(async () => {
      await gate;
      return { content: ["once"], store: true };
    });
    const a = resolveStoredInsight({ store, key, inputHash: "h", generate });
    const b = resolveStoredInsight({ store, key, inputHash: "h", generate });
    release();
    expect(await a).toMatchObject({ content: ["once"] });
    expect(await b).toMatchObject({ content: ["once"] });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(writes).toHaveLength(1);
  });

  it("storage failures are not fatal", async () => {
    const store: InsightStore = {
      read: async () => {
        throw new Error("relation ai_insights does not exist");
      },
      write: async () => {
        throw new Error("rls");
      },
    };
    const r = await resolveStoredInsight({
      store,
      key,
      inputHash: "h",
      generate: async () => ({ content: ["x"], store: true }),
    });
    expect(r).toMatchObject({ content: ["x"], cached: false, stored: false });
  });
});
