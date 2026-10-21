/**
 * Personal vs Team AI insights — reuse-or-generate over the `ai_insights`
 * table (migration 20261023130000).
 *
 * Why this exists (QA note 4.2): an OpenAI call per widget load / panel open
 * is wasted money when nothing the prompt reads has changed. Every generated
 * answer is stored with `input_hash` — a hash of exactly the prompt inputs —
 * and served back while the hash still matches:
 *
 *   - unchanged hash            → stored row, no model call;
 *   - changed hash              → regenerate, overwrite the row;
 *   - explicit refresh (force)  → regenerate, except within a short cooldown
 *                                 of the last generation for the same inputs
 *                                 (a double-click must not cost two calls —
 *                                 and a team row is shared by everyone).
 *
 * Only real model answers are stored. The heuristic fallback (free, and may
 * hold relative phrases that go stale) and the billing-gate message are
 * returned to the caller but never written — the caller signals that with
 * `store: false`.
 *
 * Storage failures are never fatal: a missing table (migration not pushed
 * yet) or an RLS refusal just means the answer isn't reused next time.
 *
 * This module has no server imports — the Supabase-backed store lives in
 * `lib/db/ai-insights.ts` and is injected, which keeps this testable.
 */

import { createHash } from "node:crypto";

export type InsightScope = "personal" | "team";
export type InsightKind = "dashboard" | "event";

/** Identity of one stored row. `userId` is ignored for team scope. */
export type InsightRowKey = {
  teamId: string;
  scope: InsightScope;
  userId: string;
  kind: InsightKind;
  subjectKey: string;
};

export type StoredInsight<T> = {
  inputHash: string;
  content: T;
  /** ISO timestamp of the last (re)generation. */
  updatedAt: string;
};

export interface InsightStore {
  read<T>(key: InsightRowKey): Promise<StoredInsight<T> | null>;
  write<T>(key: InsightRowKey, inputHash: string, content: T): Promise<boolean>;
}

/** Explicit refreshes inside this window reuse the row they'd overwrite. */
export const REFRESH_COOLDOWN_MS = 60 * 1000;

/** Bump to invalidate every stored row (e.g. when a prompt changes). */
export const INSIGHT_HASH_VERSION = "v1";

/** JSON with object keys sorted, so equal data hashes equal regardless of
 *  the order a producer happened to build the object in. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const o = v as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(o)
          .sort()
          .map((k) => [k, o[k]]),
      );
    }
    return v;
  });
}

/** Stable hash of prompt inputs. `salt` separates prompt families. */
export function hashInsightInput(salt: string, value: unknown): string {
  const h = createHash("sha256")
    .update(`${INSIGHT_HASH_VERSION}|${salt}|${canonicalJson(value)}`)
    .digest("base64url");
  return `${INSIGHT_HASH_VERSION}:${h.slice(0, 32)}`;
}

/** Whether `stored` may be served instead of generating. */
export function canReuseStoredInsight(
  stored: { inputHash: string; updatedAt: string } | null,
  inputHash: string,
  opts: { force?: boolean; now?: number } = {},
): boolean {
  if (!stored || stored.inputHash !== inputHash) return false;
  if (!opts.force) return true;
  const at = Date.parse(stored.updatedAt);
  const now = opts.now ?? Date.now();
  return Number.isFinite(at) && now - at >= 0 && now - at < REFRESH_COOLDOWN_MS;
}

/* Same-process dedupe: concurrent requests for the same row + inputs share
   one generation (two tabs opening the dashboard at once, or two teammates
   on the same server instance hitting a stale team row). */
const inflight = new Map<string, Promise<{ content: unknown; store: boolean }>>();

function rowId(key: InsightRowKey): string {
  return [
    key.teamId,
    key.scope,
    key.scope === "personal" ? key.userId : "-",
    key.kind,
    key.subjectKey,
  ].join("|");
}

export type ResolvedInsight<T> = {
  content: T;
  /** True when served from the store without a model call. */
  cached: boolean;
  /** True when this call wrote a fresh row. */
  stored: boolean;
};

export async function resolveStoredInsight<T>(args: {
  store: InsightStore;
  key: InsightRowKey;
  inputHash: string;
  force?: boolean;
  now?: number;
  /** Produce the answer. `store: false` = fallback / gate text — return it
   *  but never persist it. */
  generate: () => Promise<{ content: T; store: boolean }>;
}): Promise<ResolvedInsight<T>> {
  const { store, key, inputHash } = args;
  let existing: StoredInsight<T> | null = null;
  try {
    existing = await store.read<T>(key);
  } catch {
    existing = null;
  }
  if (
    existing &&
    canReuseStoredInsight(existing, inputHash, {
      force: args.force,
      now: args.now,
    })
  ) {
    return { content: existing.content, cached: true, stored: false };
  }

  const flightKey = `${rowId(key)}#${inputHash}`;
  let pending = inflight.get(flightKey) as
    | Promise<{ content: T; store: boolean }>
    | undefined;
  const owner = !pending;
  if (!pending) {
    pending = args.generate().finally(() => inflight.delete(flightKey));
    inflight.set(flightKey, pending);
  }
  const res = await pending;
  let stored = false;
  // Only the request that ran the generation writes it.
  if (owner && res.store) {
    try {
      stored = await store.write(key, inputHash, res.content);
    } catch {
      stored = false;
    }
  }
  return { content: res.content, cached: false, stored };
}

/** Test hook. */
export function __resetInsightStoreInflight(): void {
  inflight.clear();
}
