/**
 * Note 4.2 — reuse "תובנות Label AI" instead of paying for a fresh OpenAI
 * call every time an event panel opens.
 *
 * Store: the viewer's browser (an in-memory map + localStorage), keyed by a
 * hash of exactly the event fields the prompt reads. Why not a DB column:
 *   - the insight is display-only and derived purely from fields the viewer
 *     already sees, so a per-browser copy reveals nothing and needs no RLS;
 *   - no migration / sync-path changes (Google sync rewrites event rows, and
 *     a stored insight would need invalidating there too) — the content key
 *     invalidates itself: change the title/description/attendees/time and
 *     the key changes, change anything the prompt ignores and it doesn't;
 *   - the cost being fixed is the same person reopening the same meeting.
 * The trade-off is one generation per browser rather than per team.
 *
 * Only real AI answers are cached. The heuristic fallback is free and
 * contains a relative phrase ("בעוד כ-3 שעות") that goes stale, and the
 * billing-gate message must not stick once the gate opens.
 */

/** Bump when the prompt changes so old answers stop matching. */
const KEY_VERSION = "v1";
const STORAGE_KEY = "labelcrm-event-insights";
const MAX_ENTRIES = 200;
const TTL_MS = 30 * 24 * 60 * 60 * 1000;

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

type Entry = { text: string; at: number };
type Store = Record<string, Entry>;

export type InsightStorage = Pick<Storage, "getItem" | "setItem">;

function browserStorage(): InsightStorage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null; // blocked storage (Safari private mode, policies)
  }
}

function readStore(storage: InsightStorage | null): Store {
  if (!storage) return {};
  try {
    const raw = storage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

const memory = new Map<string, string>();
const inflight = new Map<string, Promise<{ text: string; cacheable: boolean }>>();

export function getCachedInsight(
  key: string,
  storage: InsightStorage | null = browserStorage(),
  now: number = Date.now(),
): string | null {
  const hit = memory.get(key);
  if (hit !== undefined) return hit;
  const entry = readStore(storage)[key];
  if (!entry || typeof entry.text !== "string") return null;
  if (now - entry.at > TTL_MS) return null;
  memory.set(key, entry.text);
  return entry.text;
}

export function setCachedInsight(
  key: string,
  text: string,
  storage: InsightStorage | null = browserStorage(),
  now: number = Date.now(),
): void {
  memory.set(key, text);
  if (!storage) return;
  try {
    const store = readStore(storage);
    store[key] = { text, at: now };
    // Drop expired entries, then the oldest beyond the cap.
    const kept = Object.entries(store)
      .filter(([, e]) => e && now - e.at <= TTL_MS)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX_ENTRIES);
    storage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Quota / blocked storage — the in-memory copy still serves this tab.
  }
}

/**
 * Cached insight for `key`, or run `generate` once (concurrent callers for
 * the same key share the in-flight request) and cache its answer when
 * `cacheable` — i.e. it came from the model, not the fallback.
 */
export async function getOrGenerateInsight(
  key: string,
  generate: () => Promise<{ text: string; cacheable: boolean }>,
  storage: InsightStorage | null = browserStorage(),
): Promise<string> {
  const cached = getCachedInsight(key, storage);
  if (cached !== null) return cached;
  let pending = inflight.get(key);
  if (!pending) {
    pending = generate().finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  const res = await pending;
  if (res.cacheable) setCachedInsight(key, res.text, storage);
  return res.text;
}

/** Test hook — forget the in-memory layer. */
export function __resetInsightMemory(): void {
  memory.clear();
  inflight.clear();
}
