import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetInsightMemory,
  eventInsightKey,
  getCachedInsight,
  getOrGenerateInsight,
  setCachedInsight,
  type InsightKeyInput,
  type InsightStorage,
} from "@/lib/calendar/insight-cache";

const base: InsightKeyInput = {
  title: "פגישת היכרות",
  startsAt: "2026-10-23T08:00:00.000Z",
  endsAt: "2026-10-23T09:00:00.000Z",
  allDay: false,
  location: "תל אביב",
  description: "לדבר על הצעת מחיר",
  participants: ["dana@example.com", "Avi"],
  linkedEntity: "",
  meetLink: null,
};

function memStorage(): InsightStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}

describe("eventInsightKey", () => {
  it("is stable for identical event info", () => {
    expect(eventInsightKey(base)).toBe(eventInsightKey({ ...base }));
  });

  it("ignores attendee order, case and surrounding whitespace", () => {
    const shuffled = {
      ...base,
      title: `  ${base.title} `,
      participants: [" avi", "DANA@example.com "],
    };
    expect(eventInsightKey(shuffled)).toBe(eventInsightKey(base));
  });

  it("treats equivalent timestamps as equal", () => {
    expect(
      eventInsightKey({ ...base, startsAt: "2026-10-23T08:00:00+00:00" }),
    ).toBe(eventInsightKey(base));
  });

  it.each<[string, Partial<InsightKeyInput>]>([
    ["title", { title: "פגישת סגירה" }],
    ["description", { description: "אחר" }],
    ["attendees", { participants: ["dana@example.com"] }],
    ["start time", { startsAt: "2026-10-23T08:15:00.000Z" }],
    ["end time", { endsAt: "2026-10-23T09:30:00.000Z" }],
    ["all-day", { allDay: true }],
    ["location", { location: "זום" }],
    ["meet link presence", { meetLink: "https://meet.google.com/x" }],
  ])("changes when the %s changes", (_label, patch) => {
    expect(eventInsightKey({ ...base, ...patch })).not.toBe(
      eventInsightKey(base),
    );
  });

  it("only uses linkedEntity when there are no participants (as the prompt does)", () => {
    expect(eventInsightKey({ ...base, linkedEntity: "לקוח א" })).toBe(
      eventInsightKey(base),
    );
    const noPeople = { ...base, participants: [] };
    expect(eventInsightKey({ ...noPeople, linkedEntity: "לקוח א" })).not.toBe(
      eventInsightKey(noPeople),
    );
  });
});

describe("insight cache", () => {
  beforeEach(() => __resetInsightMemory());

  it("generates once, then reuses the answer", async () => {
    const storage = memStorage();
    const key = eventInsightKey(base);
    const generate = vi.fn(async () => ({ text: "תובנה", cacheable: true }));
    expect(await getOrGenerateInsight(key, generate, storage)).toBe("תובנה");
    expect(await getOrGenerateInsight(key, generate, storage)).toBe("תובנה");
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("survives a reload via storage", async () => {
    const storage = memStorage();
    const key = eventInsightKey(base);
    await getOrGenerateInsight(
      key,
      async () => ({ text: "שמור", cacheable: true }),
      storage,
    );
    __resetInsightMemory(); // new page load
    const generate = vi.fn(async () => ({ text: "חדש", cacheable: true }));
    expect(await getOrGenerateInsight(key, generate, storage)).toBe("שמור");
    expect(generate).not.toHaveBeenCalled();
  });

  it("regenerates when the event info changes", async () => {
    const storage = memStorage();
    const generate = vi.fn(async () => ({ text: "x", cacheable: true }));
    await getOrGenerateInsight(eventInsightKey(base), generate, storage);
    await getOrGenerateInsight(
      eventInsightKey({ ...base, title: "אחר" }),
      generate,
      storage,
    );
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("does not cache fallback answers", async () => {
    const storage = memStorage();
    const key = eventInsightKey(base);
    const generate = vi.fn(async () => ({ text: "heuristic", cacheable: false }));
    await getOrGenerateInsight(key, generate, storage);
    await getOrGenerateInsight(key, generate, storage);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(storage.data.size).toBe(0);
  });

  it("shares one request between concurrent opens", async () => {
    const storage = memStorage();
    const key = eventInsightKey(base);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const generate = vi.fn(async () => {
      await gate;
      return { text: "once", cacheable: true };
    });
    const a = getOrGenerateInsight(key, generate, storage);
    const b = getOrGenerateInsight(key, generate, storage);
    release();
    expect(await Promise.all([a, b])).toEqual(["once", "once"]);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("expires entries after the TTL", () => {
    const storage = memStorage();
    const t0 = Date.UTC(2026, 9, 1);
    setCachedInsight("k", "old", storage, t0);
    __resetInsightMemory();
    expect(getCachedInsight("k", storage, t0 + 31 * 24 * 3600 * 1000)).toBeNull();
    expect(getCachedInsight("k", storage, t0 + 1000)).toBe("old");
  });

  it("tolerates corrupt or missing storage", () => {
    const storage = memStorage();
    storage.data.set("labelcrm-event-insights", "{not json");
    expect(getCachedInsight("k", storage)).toBeNull();
    expect(getCachedInsight("k", null)).toBeNull();
    setCachedInsight("k", "v", null);
    expect(getCachedInsight("k", null)).toBe("v"); // memory layer
  });
});
