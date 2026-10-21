/**
 * Note 4.2 — reuse "תובנות Label AI" instead of paying for a fresh OpenAI
 * call every time an event panel opens.
 *
 * Personal insights (Ron, 2026-10-22): the durable copy now lives on the
 * SERVER — `ai_insights` (scope personal, kind event, subject = event id,
 * input_hash = `eventInsightKey`), read and written by
 * `generateEventInsightAction` (lib/ai/event-insight-service). That makes
 * the insight follow the user to another device; the previous per-browser
 * localStorage copy is no longer read or written (and is cleared once).
 *
 * What stays here, with the same exported API so CalendarView is unchanged:
 *   - `eventInsightKey` — the hash of exactly the event fields the prompt
 *     reads; the server uses the same function for `input_hash`;
 *   - a per-tab memory layer, so reopening a meeting in the same tab renders
 *     instantly without a round-trip;
 *   - in-flight de-duplication: concurrent callers for one key share one
 *     request.
 *
 * Only real AI answers are kept (memory) / stored (server). The heuristic
 * fallback is free and contains a relative phrase ("בעוד כ-3 שעות") that goes
 * stale, and the billing-gate message must not stick once the gate opens.
 */

/** Bump when the prompt changes so old answers stop matching. */
const KEY_VERSION = "v1";

export type InsightKeyInput = {
  title: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  location?: string;
  description?: string;
  participants?: string[];
  linkedEntity?: string;
  meetLink?: string | null;
};

/** Normalise an ISO-ish timestamp so "…Z" and "…+00:00" key the same. */
function normTime(v: string): string {
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? v.trim() : new Date(ms).toISOString();
}

/**
 * Deterministic cache key over the fields generateEventInsightAction puts
 * in its prompt. Whitespace and attendee order don't matter; anything the
 * prompt doesn't read (reminder, colour, availability…) isn't included, so
 * editing it doesn't trigger a regeneration.
 */
export function eventInsightKey(input: InsightKeyInput): string {
  const participants = (input.participants ?? [])
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean)
    .sort();
  const canonical = JSON.stringify([
    KEY_VERSION,
    input.title.trim(),
    normTime(input.startsAt),
    normTime(input.endsAt),
    input.allDay,
    (input.location ?? "").trim(),
    (input.description ?? "").trim(),
    participants,
    // The prompt only falls back to linkedEntity when there are no
    // participants, and only notes whether a Meet link exists.
    participants.length === 0 ? (input.linkedEntity ?? "").trim() : "",
    !!input.meetLink,
  ]);
  return `${KEY_VERSION}:${hash53(canonical)}`;
}

/** cyrb53 — small, fast, well-distributed 53-bit string hash. */
function hash53(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Kept for API compatibility — the storage argument is now ignored. */
export type InsightStorage = Pick<Storage, "getItem" | "setItem">;

/** The retired localStorage cache — removed once per tab so stale copies of
 *  meeting details don't linger in the browser. */
const LEGACY_STORAGE_KEY = "labelcrm-event-insights";
let legacyCleared = false;
function clearLegacyStore(): void {
  if (legacyCleared) return;
  legacyCleared = true;
  try {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    }
  } catch {
    // blocked storage — nothing to clear
  }
}

const MAX_MEMORY_ENTRIES = 200;
const memory = new Map<string, string>();
const inflight = new Map<string, Promise<{ text: string; cacheable: boolean }>>();

export function getCachedInsight(
  key: string,
  _storage?: InsightStorage | null,
  _now?: number,
): string | null {
  void _storage;
  void _now;
  return memory.get(key) ?? null;
}

export function setCachedInsight(
  key: string,
  text: string,
  _storage?: InsightStorage | null,
  _now?: number,
): void {
  void _storage;
  void _now;
  memory.delete(key);
  memory.set(key, text);
  // Map keeps insertion order — evict the oldest beyond the cap.
  while (memory.size > MAX_MEMORY_ENTRIES) {
    const oldest = memory.keys().next().value;
    if (oldest === undefined) break;
    memory.delete(oldest);
  }
}

/**
 * This tab's copy for `key`, or run `generate` once (concurrent callers for
 * the same key share the in-flight request) and keep its answer when
 * `cacheable` — i.e. it came from the model, not the fallback. `generate`
 * is the server action, which itself reuses the user's stored insight.
 */
export async function getOrGenerateInsight(
  key: string,
  generate: () => Promise<{ text: string; cacheable: boolean }>,
  _storage?: InsightStorage | null,
): Promise<string> {
  void _storage;
  clearLegacyStore();
  const cached = getCachedInsight(key);
  if (cached !== null) return cached;
  let pending = inflight.get(key);
  if (!pending) {
    pending = generate().finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  const res = await pending;
  if (res.cacheable) setCachedInsight(key, res.text);
  return res.text;
}

/** Test hook — forget the in-memory layer. */
export function __resetInsightMemory(): void {
  memory.clear();
  inflight.clear();
  legacyCleared = false;
}
