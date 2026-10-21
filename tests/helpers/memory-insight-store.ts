import type {
  InsightRowKey,
  InsightStore,
  StoredInsight,
} from "@/lib/ai/insight-store";

/** In-memory `ai_insights` keyed the way the unique constraint is. */
export function memoryStore() {
  const rows = new Map<string, StoredInsight<unknown>>();
  const id = (k: InsightRowKey) =>
    [k.teamId, k.scope, k.scope === "personal" ? k.userId : "-", k.kind, k.subjectKey].join("|");
  const writes: { key: InsightRowKey; hash: string; content: unknown }[] = [];
  const store: InsightStore = {
    read: async <T>(k: InsightRowKey) =>
      (rows.get(id(k)) as StoredInsight<T> | undefined) ?? null,
    write: async (k, hash, content) => {
      writes.push({ key: k, hash, content });
      rows.set(id(k), {
        inputHash: hash,
        content,
        updatedAt: new Date().toISOString(),
      });
      return true;
    },
  };
  return { store, rows, writes };
}

