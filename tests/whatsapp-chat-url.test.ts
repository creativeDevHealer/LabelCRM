import { describe, expect, it } from "vitest";

import {
  CHAT_ENTRY_KEY,
  chatHref,
  chatIdFromSearch,
  isOwnChatEntry,
  ownChatEntryState,
  parseChatId,
  planChatClose,
  planChatOpen,
  planDeepLink,
} from "@/lib/whatsapp/chat-url";

/**
 * Spec 8 — the phone's back gesture closes an open WhatsApp thread instead of
 * leaving the page. These are the URL + history rules behind it.
 */

const ID = "3f2c9a1e-7b44-4d2a-9c1e-0a1b2c3d4e5f";

describe("parseChatId / chatIdFromSearch", () => {
  it("reads a row id from ?chat=", () => {
    expect(chatIdFromSearch(`?chat=${ID}`)).toBe(ID);
    expect(chatIdFromSearch(`?tab=x&chat=${ID}`)).toBe(ID);
  });

  it("ignores a missing, empty or malformed value", () => {
    expect(chatIdFromSearch("")).toBeNull();
    expect(chatIdFromSearch("?chat=")).toBeNull();
    expect(chatIdFromSearch("?chat=<script>")).toBeNull();
    expect(chatIdFromSearch("?chat=a%2Fb")).toBeNull();
    expect(parseChatId("x".repeat(65))).toBeNull();
    expect(parseChatId(null)).toBeNull();
    expect(parseChatId(undefined)).toBeNull();
  });
});

describe("chatHref", () => {
  const loc = { pathname: "/dashboard/whatsapp", search: "", hash: "" };

  it("sets and removes the parameter", () => {
    expect(chatHref(loc, ID)).toBe(`/dashboard/whatsapp?chat=${ID}`);
    expect(chatHref({ ...loc, search: `?chat=${ID}` }, null)).toBe(
      "/dashboard/whatsapp",
    );
  });

  it("replaces an existing chat rather than adding a second", () => {
    expect(chatHref({ ...loc, search: "?chat=old" }, ID)).toBe(
      `/dashboard/whatsapp?chat=${ID}`,
    );
  });

  it("keeps other parameters and the hash", () => {
    expect(
      chatHref({ ...loc, search: "?utm=a&chat=old", hash: "#top" }, null),
    ).toBe("/dashboard/whatsapp?utm=a#top");
    expect(chatHref({ ...loc, search: "?utm=a" }, ID)).toBe(
      `/dashboard/whatsapp?utm=a&chat=${ID}`,
    );
  });
});

describe("isOwnChatEntry", () => {
  it("recognises only the entries the inbox pushed", () => {
    expect(isOwnChatEntry(ownChatEntryState())).toBe(true);
    // Next's router copies its own keys next to ours.
    expect(
      isOwnChatEntry({ __NA: true, [CHAT_ENTRY_KEY]: true, other: 1 }),
    ).toBe(true);
    expect(isOwnChatEntry({ __NA: true })).toBe(false);
    expect(isOwnChatEntry({ [CHAT_ENTRY_KEY]: "true" })).toBe(false);
    expect(isOwnChatEntry(null)).toBe(false);
    expect(isOwnChatEntry(undefined)).toBe(false);
  });
});

describe("planChatOpen", () => {
  it("pushes only when a phone swaps the list for a thread", () => {
    expect(planChatOpen({ singlePane: true, chatOpen: false })).toBe("push");
  });

  it("replaces when switching threads, so back still means 'the list'", () => {
    expect(planChatOpen({ singlePane: true, chatOpen: true })).toBe("replace");
  });

  it("never adds entries on the two-pane layout", () => {
    expect(planChatOpen({ singlePane: false, chatOpen: false })).toBe(
      "replace",
    );
    expect(planChatOpen({ singlePane: false, chatOpen: true })).toBe(
      "replace",
    );
  });
});

describe("planChatClose", () => {
  it("steps back through an entry we pushed", () => {
    expect(planChatClose(true)).toBe("back");
  });

  it("rewrites the URL when the entry is not ours", () => {
    expect(planChatClose(false)).toBe("replace");
  });
});

describe("planDeepLink", () => {
  it("re-stacks a fresh deep link on a phone so back lands on the list", () => {
    expect(planDeepLink({ singlePane: true, ownEntry: false })).toBe(
      "restack",
    );
  });

  it("leaves our own entry (back/forward, reload) and desktop alone", () => {
    expect(planDeepLink({ singlePane: true, ownEntry: true })).toBe("keep");
    expect(planDeepLink({ singlePane: false, ownEntry: false })).toBe("keep");
    expect(planDeepLink({ singlePane: false, ownEntry: true })).toBe("keep");
  });
});
