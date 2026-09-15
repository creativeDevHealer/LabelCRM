/**
 * Spec 8 — which WhatsApp conversation is open, as a URL + a history entry.
 *
 * On a phone the inbox shows one pane at a time (list → thread). Opening a
 * conversation used to be a pure state change, so the phone's back gesture —
 * the way everyone leaves a thread — left the WhatsApp page altogether.
 *
 * Now the open conversation lives in `?chat=<id>`:
 *
 *   - Phone, opening from the list: `history.pushState` a new entry, marked as
 *     ours in its state. Back (gesture, browser, or the in-app arrow via
 *     `history.back()`) pops it and the thread closes onto the list.
 *   - Anything else — switching conversation while one is open, the two-pane
 *     layout, closing an entry we did not push — `replaceState`, so no stray
 *     entries pile up and the URL still says what is on screen.
 *   - A deep link `?chat=<id>` opens that conversation. On a phone the entry
 *     is re-stacked as list + thread, so back lands on the list rather than
 *     leaving.
 *
 * Next's App Router patches both history methods: it copies its own state into
 * the entry and keeps `useSearchParams` in sync, without a server round-trip
 * (docs: linking-and-navigating → "Native History API"). Our marker rides
 * alongside its keys.
 *
 * Everything here is pure so the rules can be tested without a browser.
 */

/** The query parameter carrying the open conversation's row id. */
export const CHAT_PARAM = "chat";

/** Key in `history.state` marking an entry pushed by the inbox itself. */
export const CHAT_ENTRY_KEY = "labelcrmWaChat";

/**
 * Row ids are uuids. Anything else in the URL (a hand-edited link, a stale
 * format) is ignored rather than sent to the server.
 */
const CHAT_ID_RE = /^[A-Za-z0-9-]{1,64}$/;

export function parseChatId(value: string | null | undefined): string | null {
  const v = value?.trim();
  return v && CHAT_ID_RE.test(v) ? v : null;
}

/** The conversation a query string asks for (`?chat=<id>`), if valid. */
export function chatIdFromSearch(search: string): string | null {
  return parseChatId(new URLSearchParams(search).get(CHAT_PARAM));
}

/**
 * The same location with `?chat=` set to `chatId`, or removed for null. Other
 * query parameters and the hash are kept. Returned relative (path + query +
 * hash), which is what `pushState` / `replaceState` take.
 */
export function chatHref(
  loc: { pathname: string; search: string; hash?: string },
  chatId: string | null,
): string {
  const params = new URLSearchParams(loc.search);
  if (chatId) params.set(CHAT_PARAM, chatId);
  else params.delete(CHAT_PARAM);
  const qs = params.toString();
  return `${loc.pathname}${qs ? `?${qs}` : ""}${loc.hash ?? ""}`;
}

/** True when the current history entry was pushed by the inbox. */
export function isOwnChatEntry(state: unknown): boolean {
  return (
    typeof state === "object" &&
    state !== null &&
    (state as Record<string, unknown>)[CHAT_ENTRY_KEY] === true
  );
}

/** The state object to push / replace for an entry the inbox owns. */
export function ownChatEntryState(): Record<string, true> {
  return { [CHAT_ENTRY_KEY]: true };
}

/**
 * Opening a conversation: a new entry only when it takes the list's place on
 * screen — a phone, with no thread open yet. Switching threads, or any open
 * on the two-pane layout, rewrites the current entry instead.
 */
export function planChatOpen(opts: {
  singlePane: boolean;
  chatOpen: boolean;
}): "push" | "replace" {
  return opts.singlePane && !opts.chatOpen ? "push" : "replace";
}

/**
 * Closing the thread from the in-app back arrow. If we pushed this entry,
 * step back through history so the stack stays what the browser thinks it is
 * (and the popstate handler does the closing). Otherwise — a deep link, or
 * the desktop layout — there is nothing of ours to pop: rewrite the URL.
 */
export function planChatClose(ownEntry: boolean): "back" | "replace" {
  return ownEntry ? "back" : "replace";
}

/**
 * A conversation arriving in the URL on load. On a phone, an entry we did not
 * push is re-stacked (this entry becomes the list, a pushed one the thread),
 * so back returns to the list. Our own entry — reached again by back/forward
 * or a reload — is already stacked correctly.
 */
export function planDeepLink(opts: {
  singlePane: boolean;
  ownEntry: boolean;
}): "restack" | "keep" {
  return opts.singlePane && !opts.ownEntry ? "restack" : "keep";
}
