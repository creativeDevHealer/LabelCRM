import { describe, expect, it } from "vitest";

import {
  SYNC_RETURN_MIN_GAP_MS,
  chatListBody,
  interpretAutoSync,
  shouldSyncOnReturn,
} from "@/lib/whatsapp/inbox-sync";

/**
 * Spec 8 §13.1 / §13.3 — what the WhatsApp inbox says about history sync.
 * The screen had a sync indicator the user could miss, an empty-state that
 * contradicted it, and ignored the server's "another tab is syncing" answer.
 */

describe("interpretAutoSync", () => {
  it("shows another tab's run and keeps following it", () => {
    expect(interpretAutoSync({ syncing: true })).toEqual({
      syncing: true,
      recheck: true,
      unsupported: false,
    });
  });

  it("ends the sync state on a finished, throttled or failed run", () => {
    const done = { syncing: false, recheck: false, unsupported: false };
    expect(interpretAutoSync({ imported: 12 })).toEqual(done);
    expect(interpretAutoSync({ syncing: false })).toEqual(done);
    expect(interpretAutoSync({})).toEqual(done);
    // A failure is not retried from the client: the inbox still works, and
    // the next return to the tab asks again.
    expect(interpretAutoSync({ error: "סנכרון ההיסטוריה נכשל" })).toEqual(done);
  });

  it("reports an engine that cannot import history", () => {
    expect(interpretAutoSync({ unsupported: true })).toEqual({
      syncing: false,
      recheck: false,
      unsupported: true,
    });
  });
});

describe("shouldSyncOnReturn", () => {
  it("does not ask again inside the floor", () => {
    expect(shouldSyncOnReturn(1_000, 1_000 + SYNC_RETURN_MIN_GAP_MS - 1)).toBe(
      false,
    );
  });

  it("asks again once the floor has passed", () => {
    expect(shouldSyncOnReturn(1_000, 1_000 + SYNC_RETURN_MIN_GAP_MS)).toBe(true);
  });

  it("never floors a visit that has not attempted a sync yet", () => {
    expect(shouldSyncOnReturn(0, Date.now())).toBe(true);
  });
});

describe("chatListBody", () => {
  const idle = { visible: 0, syncing: false, syncChecked: false };

  it("is loading before the first list load, syncing or not", () => {
    expect(chatListBody({ ...idle, total: null })).toBe("loading");
    expect(chatListBody({ ...idle, total: null, syncing: true })).toBe(
      "loading",
    );
  });

  it("never claims 'no conversations' before the first sync has answered", () => {
    expect(chatListBody({ ...idle, total: 0 })).toBe("loading");
  });

  it("an empty inbox during a sync says it is syncing", () => {
    expect(chatListBody({ ...idle, total: 0, syncing: true })).toBe(
      "first-sync",
    );
    expect(
      chatListBody({ ...idle, total: 0, syncing: true, syncChecked: true }),
    ).toBe("first-sync");
  });

  it("is empty only once the sync has answered and nothing arrived", () => {
    expect(chatListBody({ ...idle, total: 0, syncChecked: true })).toBe("empty");
  });

  it("tells filters-hide-everything apart from an empty inbox", () => {
    expect(chatListBody({ ...idle, total: 5, syncChecked: true })).toBe(
      "no-match",
    );
  });

  it("keeps showing the list during a sync over existing conversations", () => {
    expect(
      chatListBody({ total: 5, visible: 5, syncing: true, syncChecked: false }),
    ).toBe("list");
  });
});
