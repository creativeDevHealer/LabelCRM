/**
 * WhatsApp inbox — what the screen says about history sync. Spec 8 §13.1/§13.3.
 *
 * Pure (no React, no server imports) so the rules can be tested without
 * mounting the inbox. The sync itself is unchanged: `autoSyncWhatsAppAction`
 * over the throttled, locked `lib/waha/auto-sync`.
 */

/** The shape `autoSyncWhatsAppAction` answers with. */
export type AutoSyncAnswer = {
  syncing?: boolean;
  imported?: number;
  unsupported?: boolean;
  error?: string;
};

/**
 * The action answers only once its import is OVER, so "the server started a
 * run" cannot be read off the answer. What can: a throttled or
 * already-running answer is a couple of small queries and comes back well
 * inside this window, so an answer still outstanding after it is a real
 * import. The sync state appears then, and never as a flash on an ordinary
 * navigation.
 */
export const SYNC_REVEAL_MS = 700;

/** While another tab or teammate holds the sync lock, how often to ask
 *  whether their run has finished. */
export const SYNC_JOIN_RECHECK_MS = 8000;

/**
 * §13.3 — coming back to the tab re-runs the sync (the server still throttles
 * it). `focus` and `visibilitychange` usually fire together, and a quick
 * alt-tab is not "coming back"; this floor keeps both from asking at all.
 */
export const SYNC_RETURN_MIN_GAP_MS = 60_000;

export type SyncStep = {
  /** Show the sync state. */
  syncing: boolean;
  /** Ask again after `SYNC_JOIN_RECHECK_MS` — someone else's run is live. */
  recheck: boolean;
  /** The engine has no history endpoint; say so once, never retry. */
  unsupported: boolean;
};

export function interpretAutoSync(res: AutoSyncAnswer): SyncStep {
  // `syncing: true` means another tab or teammate is importing right now. For
  // this user that is still a sync in progress — rows are about to land — so
  // it is shown, and followed until it ends, rather than ignored.
  if (res.syncing) return { syncing: true, recheck: true, unsupported: false };
  return {
    syncing: false,
    recheck: false,
    unsupported: Boolean(res.unsupported),
  };
}

export function shouldSyncOnReturn(lastAttemptAt: number, now: number): boolean {
  return now - lastAttemptAt >= SYNC_RETURN_MIN_GAP_MS;
}

export type ChatListBody = "loading" | "first-sync" | "empty" | "no-match" | "list";

/**
 * What the conversation list shows.
 *
 * The ordering is §13.1's point: an empty inbox during the first sync must
 * say "syncing", not "no conversations yet" — and before the first sync has
 * answered it claims neither (skeleton rows), because neither is known yet.
 */
export function chatListBody(input: {
  /** Total conversations; null until the first list load. */
  total: number | null;
  /** Conversations left after the filters. */
  visible: number;
  syncing: boolean;
  /** The first sync attempt of this visit has answered. */
  syncChecked: boolean;
}): ChatListBody {
  if (input.total === null) return "loading";
  if (input.total === 0) {
    if (input.syncing) return "first-sync";
    return input.syncChecked ? "empty" : "loading";
  }
  return input.visible === 0 ? "no-match" : "list";
}
