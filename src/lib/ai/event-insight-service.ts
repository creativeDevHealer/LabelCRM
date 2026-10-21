/**
 * Calendar event "תובנות Label AI" — server-side reuse (Personal insights).
 *
 * A meeting-prep tip is about one meeting the viewer is looking at, so it is
 * a PERSONAL insight: stored in `ai_insights` as scope 'personal', kind
 * 'event', subject_key = the event id, input_hash = the same prompt-field
 * hash the browser cache used (`eventInsightKey`). That replaces the old
 * localStorage cache, so reopening the meeting on another device reuses the
 * answer too; changing a field the prompt reads changes the hash and
 * regenerates, changing anything else doesn't.
 *
 * Only real model answers are stored — the heuristic fallback (it contains a
 * relative phrase like "בעוד כ-3 שעות" that goes stale) and the billing-gate
 * message are returned but never written.
 *
 * Metering: serving a stored row is a read (billingReadGateError); only a
 * miss runs `generate`, which carries the metered write gate — the same
 * "cache hit is free" behaviour the browser cache had.
 *
 * Server-only.
 */

import { billingReadGateError } from "@/lib/billing/access";
import { insightViewer, supabaseInsightStore } from "@/lib/db/ai-insights";
import {
  eventInsightKey,
  type InsightKeyInput,
} from "@/lib/calendar/insight-cache";
import {
  resolveStoredInsight,
  type InsightStore,
} from "@/lib/ai/insight-store";

export type EventInsightResult = { text: string; source: "ai" | "heuristic" };

type StoredEventInsight = { text: string };

/** Event ids are uuids (or provider ids); anything odd isn't used as a key. */
function validEventId(id: unknown): id is string {
  return (
    typeof id === "string" && /^[A-Za-z0-9_\-:.@]{1,120}$/.test(id)
  );
}

export async function getEventInsight(
  input: InsightKeyInput,
  eventId: string | undefined,
  generate: (input: InsightKeyInput) => Promise<EventInsightResult>,
  store: InsightStore = supabaseInsightStore,
): Promise<EventInsightResult> {
  const readGate = await billingReadGateError();
  if (readGate) return { text: readGate, source: "heuristic" };

  const viewer = await insightViewer();
  if (!viewer) return generate(input);

  const inputHash = eventInsightKey(input);
  try {
    const res = await resolveStoredInsight<StoredEventInsight & {
      source?: EventInsightResult["source"];
    }>({
      store: {
        read: async <T>(key: Parameters<InsightStore["read"]>[0]) => {
          const row = await store.read<T>(key);
          const text = (row?.content as StoredEventInsight | undefined)?.text;
          return row && typeof text === "string" && text.trim() ? row : null;
        },
        // Persist the text only — `source` is implied ('ai') for stored rows.
        write: (key, hash, content) =>
          store.write(key, hash, {
            text: (content as unknown as StoredEventInsight).text,
          }),
      },
      key: {
        teamId: viewer.team.id,
        scope: "personal",
        userId: viewer.userId,
        kind: "event",
        // Without an id (older client bundle) the row is keyed by the hash.
        subjectKey: validEventId(eventId) ? eventId : `hash:${inputHash}`,
      },
      inputHash,
      generate: async () => {
        const r = await generate(input);
        return {
          content: { text: r.text, source: r.source },
          store: r.source === "ai",
        };
      },
    });
    return {
      text: res.content.text,
      source: res.cached ? "ai" : (res.content.source ?? "heuristic"),
    };
  } catch {
    return generate(input);
  }
}
