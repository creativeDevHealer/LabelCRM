import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * QA 31/08 §13 — "whenever a user opens the WhatsApp section, the system should
 * automatically synchronize/import the latest conversation history."
 *
 * The feature is trivial to ask for and easy to build badly. Opening a screen
 * is not a rare event — people tab back, navigate between modules, refresh, and
 * open a second window — and each import walks up to 100 conversations through
 * the WAHA server. Wiring it straight to a component mount would point a
 * denial-of-service at our own WhatsApp infrastructure, multiplied by every
 * member of a shared workspace.
 *
 * So the rules that make "on open" safe are the ones worth locking down here:
 * a recent sync is skipped, a running sync is not started twice, a crashed one
 * self-heals, and the lock is always released.
 */

const importWhatsAppHistory = vi.fn();

vi.mock("@/lib/waha/history", () => ({
  importWhatsAppHistory: (...a: unknown[]) => importWhatsAppHistory(...a),
}));

/** Mutable row backing the fake `whatsapp_sync_state` table. */
let state: {
  last_history_sync_at: string | null;
  sync_started_at: string | null;
};

/** Whether the conditional UPDATE that claims the lock should match a row.
 *  Stands in for Postgres evaluating the `.or(...)` predicate. */
let claimMatches = true;

const updates: Record<string, unknown>[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  tryCreateAdminClient: () => ({
    from() {
      const builder: Record<string, unknown> = {};
      builder.upsert = async () => ({ data: null, error: null });
      builder.select = () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: state, error: null }),
        }),
        // Reached at the end of the claim chain: update().eq().or().select()
        then: (r: (v: unknown) => void) =>
          r({ data: claimMatches ? [{ workspace_user_id: "u1" }] : [], error: null }),
      });
      builder.update = (payload: Record<string, unknown>) => {
        updates.push(payload);
        Object.assign(state, payload);
        return builder;
      };
      builder.eq = () => builder;
      builder.or = () => builder;
      builder.then = (r: (v: unknown) => void) => r({ data: null, error: null });
      return builder;
    },
  }),
}));

import { autoSyncWhatsAppHistory } from "@/lib/waha/auto-sync";

const minutesAgo = (n: number) =>
  new Date(Date.now() - n * 60 * 1000).toISOString();

const run = (force = false) =>
  autoSyncWhatsAppHistory({
    session: "w-u1",
    workspaceUserId: "u1",
    teamId: "t1",
    force,
  });

beforeEach(() => {
  vi.clearAllMocks();
  updates.length = 0;
  claimMatches = true;
  state = { last_history_sync_at: null, sync_started_at: null };
  importWhatsAppHistory.mockResolvedValue({
    chats: 2,
    messages: 7,
    unsupported: false,
  });
});

describe("autoSyncWhatsAppHistory", () => {
  it("runs on a workspace that has never synced", async () => {
    // A freshly connected inbox is empty. Making someone wait out the throttle
    // to see anything at all would be the wrong trade, so the throttle is keyed
    // on a RECORDED sync rather than on elapsed time alone.
    const res = await run();

    expect(res.ran).toBe(true);
    expect(res.messages).toBe(7);
    expect(importWhatsAppHistory).toHaveBeenCalledTimes(1);
  });

  it("skips a sync that ran moments ago", async () => {
    state.last_history_sync_at = minutesAgo(1);

    const res = await run();

    expect(res.ran).toBe(false);
    expect(res.reason).toBe("throttled");
    expect(importWhatsAppHistory).not.toHaveBeenCalled();
  });

  it("runs again once the history is stale", async () => {
    state.last_history_sync_at = minutesAgo(30);

    const res = await run();

    expect(res.ran).toBe(true);
    expect(importWhatsAppHistory).toHaveBeenCalledTimes(1);
  });

  it("honours an explicit refresh even when throttled", async () => {
    // The manual "sync now" button means "I want this now"; obeying the
    // throttle there would make the button look broken.
    state.last_history_sync_at = minutesAgo(1);

    const res = await run(true);

    expect(res.ran).toBe(true);
    expect(importWhatsAppHistory).toHaveBeenCalledTimes(1);
  });

  it("does not start a second sync while one is already running", async () => {
    // Two tabs opening the inbox at the same moment both read "nothing
    // running". The conditional UPDATE is what serialises them: only one
    // matches the predicate, and the loser is told to wait rather than
    // launching a duplicate walk of the phone.
    claimMatches = false;
    state.sync_started_at = minutesAgo(1);

    const res = await run();

    expect(res.ran).toBe(false);
    expect(res.reason).toBe("in-progress");
    expect(importWhatsAppHistory).not.toHaveBeenCalled();
  });

  it("records the attempt even when nothing new came back", async () => {
    // The throttle is about how recently we ASKED, not about what came back.
    // An empty inbox is the common case, and treating it as "not synced yet"
    // would retry immediately, forever.
    importWhatsAppHistory.mockResolvedValue({
      chats: 0,
      messages: 0,
      unsupported: false,
    });

    const res = await run();

    expect(res.ran).toBe(true);
    expect(state.last_history_sync_at).toBeTruthy();
    expect(state.sync_started_at).toBeNull();
  });

  it("releases the lock when the import throws", async () => {
    // Without this a single transient WAHA error would stop the workspace
    // syncing for the whole lock TTL.
    importWhatsAppHistory.mockRejectedValue(new Error("waha down"));

    const res = await run();

    expect(res.ran).toBe(false);
    expect(res.reason).toBe("unavailable");
    expect(state.sync_started_at).toBeNull();
  });

  it("passes the engine's 'no chats endpoint' answer through", async () => {
    // Distinct from "found nothing": retrying will never help, and the UI says
    // so rather than showing a bare zero.
    importWhatsAppHistory.mockResolvedValue({
      chats: 0,
      messages: 0,
      unsupported: true,
    });

    const res = await run();

    expect(res.unsupported).toBe(true);
  });
});
