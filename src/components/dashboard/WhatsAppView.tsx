"use client";

/**
 * WhatsApp inbox — conversation list + thread + composer.
 *
 * Reads the conversations the WAHA webhook persists (whatsapp_chats /
 * whatsapp_messages) and replies through the same provider the broadcast worker
 * uses, so a reply and a campaign normalise numbers identically.
 *
 * The original spec asked for "WhatsApp Web inside the system". Embedding
 * web.whatsapp.com is impossible — it sends `X-Frame-Options: DENY` — so this
 * renders our own inbox over the WAHA session instead, which also delivers the
 * part an iframe never could: conversation rows are team-scoped, so every
 * member of the workspace sees the same inbox for the connected number.
 *
 * Polling, not realtime: the webhook writes server-side, and a 5s list / 10s
 * thread poll is enough for a CRM inbox without a socket layer. Swapping in
 * Supabase realtime later only replaces the two refresh callbacks.
 *
 * ---------------------------------------------------------------------------
 * QA 31/08 added most of what is on this screen. In section order:
 *
 *   §13  history syncs automatically on open, with a visible indicator.
 *        (Spec 8 §13.3 later removed the manual "sync now" button: sync is
 *        automatic only, and re-runs when the user comes back to the tab.)
 *   §14  group chats are shown, with an All | Private | Groups filter.
 *   §15  voice notes, recorded in the composer.
 *   §16  emoji picker.
 *   §17  image and file attachments, and inbound media finally RENDERS
 *        instead of showing "[image]".
 *   §18  favourites, with a filter.
 *   §19  conversations are matched to CRM contacts by phone number.
 *   §20-§23  the header became a CRM summary: name, number, status, task
 *        count, and one-click access to the contact and its tasks.
 *   §24  "+ הוספה לאנשי קשר" for a number with no contact yet.
 *   §25  the two panes stack on a phone — see LAYOUT below.
 *
 * Dev Corrections (WhatsApp UI/UX) then turned the list itself into a CRM
 * working view — the point being to know who someone is BEFORE opening the
 * conversation:
 *
 *   §1  every row carries the contact's CRM status as a compact chip, in the
 *       team's own Hebrew status names and each status's own colour.
 *   §2  a filter control beside the search box: in-contacts / not-in-contacts,
 *       and any number of CRM statuses at once. Composes with הכל/פרטי/קבוצות.
 *   §3  a "לא שמור" marker on conversations with nobody behind them in the CRM.
 *   §4  warmth — soft status colours, a clearly marked selected row, the
 *       WhatsApp paper ground behind the thread, and unread rows that actually
 *       look unread.
 *
 * LAYOUT. This was a fixed 300px list beside a thread, which on a phone left
 * the thread about 60px wide. It is now one pane at a time on a phone: the
 * list until a conversation is picked, then the thread with a back button.
 *
 * Spec 8 §13.1 then made the inbox use the screen: it fills the dashboard
 * shell's height instead of a hard-coded calc, the 1200px column became
 * 1600px, the page title folded into the list header, and both panes share
 * one bordered frame split by a divider (WhatsApp Web's shape) rather than two
 * cards with a gap. Two panes from `md`, the list widening with the screen
 * (320 → 340 → 380 → 420px). On a phone it is edge to edge, and the composer
 * clears the home indicator (`env(safe-area-inset-bottom)`).
 */

import * as React from "react";

import {
  listChatsAction,
  loadThreadAction,
  sendWhatsAppReplyAction,
  sendWhatsAppMediaAction,
  autoSyncWhatsAppAction,
  setChatFavoriteAction,
  createContactFromChatAction,
} from "@/app/dashboard/whatsapp/actions";
// Types come from the DAL, not from the "use server" module — see the note
// there. `import type` is fully erased, so this pulls no server code into the
// client bundle.
import type { WhatsAppChat, WhatsAppMessage } from "@/lib/db/whatsapp";
import type { ContactStatusDef } from "@/lib/db/contact-statuses";
import { describeMessageType, mediaKindOf } from "@/lib/whatsapp/media";
import {
  buildStatusColorMap,
  resolveStatusColors,
  softStatusColors,
  type SoftStatusColors,
} from "@/lib/contact-status-colors";
import { WahaConnectPanel } from "@/components/dashboard/WahaConnectPanel";
import { wahaStatusAction } from "@/app/dashboard/integrations/waha-actions";
import { EmojiPicker } from "@/components/dashboard/EmojiPicker";
import type { ContactFocus } from "@/components/dashboard/WhatsAppContactDrawer";
import { getContactAction } from "@/app/dashboard/contacts/actions";
import type { Contact } from "@/lib/db/contact-types";
import {
  SYNC_JOIN_RECHECK_MS,
  SYNC_REVEAL_MS,
  chatListBody,
  interpretAutoSync,
  shouldSyncOnReturn,
} from "@/lib/whatsapp/inbox-sync";
import {
  chatHref,
  chatIdFromSearch,
  isOwnChatEntry,
  ownChatEntryState,
  planChatClose,
  planChatOpen,
  planDeepLink,
} from "@/lib/whatsapp/chat-url";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { Skeleton } from "@/components/ui/Skeleton";
import { Toast, useToast } from "@/components/ui/Toast";

/**
 * Spec 8 §14 — the contact drawer is the contacts page's own `ContactDrawer`,
 * which brings the whole contacts module with it. Loaded on first use (and
 * warmed when a header button is hovered) so it never weighs on the inbox's
 * first paint.
 */
const loadContactDrawer = () =>
  import("@/components/dashboard/WhatsAppContactDrawer");
const WhatsAppContactDrawer = React.lazy(() =>
  loadContactDrawer().then((m) => ({ default: m.WhatsAppContactDrawer })),
);

const LIST_POLL_MS = 5000;
const THREAD_POLL_MS = 10000;

/**
 * Spec 8 — below Tailwind's `md` (768px) the inbox is one pane at a time
 * (§25), so opening a conversation replaces the list on screen and earns a
 * history entry of its own (lib/whatsapp/chat-url).
 */
const SINGLE_PANE_QUERY = "(max-width: 767.98px)";

function isSinglePane(): boolean {
  return window.matchMedia(SINGLE_PANE_QUERY).matches;
}

/** §17 — mirrors `MAX_OUTBOUND_BYTES` on the server. Checked here only so the
 *  user gets an instant answer instead of uploading 40MB to be refused. */
const MAX_ATTACHMENT_BYTES = 16 * 1024 * 1024;

/** §14 — the filter the client asked for, in the client's own order. */
type ChatFilter = "all" | "private" | "groups";

const FILTERS: { id: ChatFilter; label: string }[] = [
  { id: "all", label: "הכל" },
  { id: "private", label: "פרטי" },
  { id: "groups", label: "קבוצות" },
];

/** Dev Corrections §2 — "באנשי קשר / לא באנשי קשר", on top of the three above. */
type ContactFilter = "all" | "saved" | "unsaved";

const CONTACT_FILTERS: { id: ContactFilter; label: string }[] = [
  { id: "all", label: "הכל" },
  { id: "saved", label: "באנשי קשר" },
  { id: "unsaved", label: "לא באנשי קשר" },
];

/**
 * Dev Corrections §4 — the paper behind the thread.
 *
 * "A very subtle WhatsApp-style background in the message area." Not the real
 * doodle wallpaper (it is WhatsApp's artwork, not ours): a warm paper tone
 * carrying a sparse tile of faint marks, at an opacity where you register
 * texture rather than a pattern. The classic green outbound bubble and the
 * white inbound one both already read against a warm ground — which is why
 * WhatsApp uses one — where the CRM's cool grey left them looking washed out.
 */
const THREAD_PAPER = "#F2ECE4";
const THREAD_PAPER_TILE =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='44' height='44' viewBox='0 0 44 44'%3E%3Cg fill='none' stroke='%23000000' stroke-opacity='0.035' stroke-width='1.1' stroke-linecap='round'%3E%3Cpath d='M7 9h5M9.5 6.5v5'/%3E%3Cpath d='M32 34h5M34.5 31.5v5'/%3E%3Ccircle cx='34' cy='11' r='2.4'/%3E%3Ccircle cx='10' cy='33' r='2.4'/%3E%3C/g%3E%3C/svg%3E\")";

function fmtTime(iso: string): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("he-IL", { day: "2-digit", month: "2-digit" });
}

/** WhatsApp's ack ladder, rendered the way users already recognise it. */
function AckMark({ ack }: { ack: number | null }) {
  if (ack == null) return null;
  const read = ack >= 3;
  return (
    <span
      aria-label={read ? "נקרא" : ack >= 2 ? "נמסר" : "נשלח"}
      className={read ? "text-[#53BDEB]" : "text-[var(--color-fg-subtle)]"}
    >
      {ack >= 2 ? "✓✓" : "✓"}
    </span>
  );
}

/**
 * What to call a conversation.
 *
 * A WhatsApp chat is addressed either by phone ("…@c.us") or by an opaque
 * "linked id" ("…@lid"). Falling back to the raw id made a LID conversation
 * display a meaningless 14-digit number that reads as a wrong phone number.
 *
 * Order: the CRM contact's name when there is one (§21 — a matched contact is
 * the name the business actually uses), then the name WhatsApp gave us, then a
 * REAL phone, and only then a generic label — never the raw identifier.
 */
function chatTitle(chat: WhatsAppChat): string {
  return (
    chat.contact?.fullName.trim() ||
    chat.displayName?.trim() ||
    chat.phone?.trim() ||
    (chat.isGroup ? "קבוצה ללא שם" : "שיחה ללא שם")
  );
}

export function WhatsAppView({
  statuses = [],
}: {
  /** Dev Corrections §1/§2 — the team's configured CRM statuses, in their
   *  configured order, resolved server-side by the page. Names are whatever
   *  the team typed (Hebrew), so nothing here may hardcode a status. */
  statuses?: ContactStatusDef[];
}) {
  const [connected, setConnected] = React.useState<boolean | null>(null);
  const [chats, setChats] = React.useState<WhatsAppChat[] | null>(null);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [thread, setThread] = React.useState<WhatsAppMessage[]>([]);
  const [activeChat, setActiveChat] = React.useState<WhatsAppChat | null>(null);
  const [draft, setDraft] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** Spec 8 §13.3 — only ever "this server cannot import history" now; the
   *  manual sync's result line went with its button. */
  const [notice, setNotice] = React.useState<string | null>(null);

  /** §13 — true while a history sync is genuinely running (this tab's or
   *  another's), for the sync state. */
  const [syncing, setSyncing] = React.useState(false);
  /** Spec 8 §13.1 — the first sync attempt of this visit has answered. Until
   *  it has, an empty list is "not known yet", not "no conversations". */
  const [syncChecked, setSyncChecked] = React.useState(false);
  /** §14/§18 — list filters. */
  const [filter, setFilter] = React.useState<ChatFilter>("all");
  const [favoritesOnly, setFavoritesOnly] = React.useState(false);
  const [search, setSearch] = React.useState("");
  /** Dev Corrections §2 — the extra filters, and whether their panel is open. */
  const [contactFilter, setContactFilter] =
    React.useState<ContactFilter>("all");
  const [statusFilter, setStatusFilter] = React.useState<string[]>([]);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  /** §16 */
  const [emojiOpen, setEmojiOpen] = React.useState(false);
  /** §20/§22 — the CRM drawer, and which section it should land on. */
  const [drawer, setDrawer] = React.useState<{
    contact: Contact;
    focus: ContactFocus;
  } | null>(null);
  /** Spec 8 §14 — the header button whose contact is being fetched. */
  const [openingContact, setOpeningContact] =
    React.useState<ContactFocus | null>(null);
  /** §24 */
  const [addingContact, setAddingContact] = React.useState(false);

  const bottomRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const imageInputRef = React.useRef<HTMLInputElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  /** Spec 8 §13.1/§13.3 — sync bookkeeping that must not re-render. */
  const mountedRef = React.useRef(false);
  const syncInFlightRef = React.useRef(false);
  const lastSyncAtRef = React.useRef(0);
  const lastReturnAtRef = React.useRef(0);

  /** Spec 8 — the `?chat=` deep link is read once; and the id it opened,
   *  until its first thread answer says whether that conversation exists. */
  const deepLinkCheckedRef = React.useRef(false);
  const deepLinkIdRef = React.useRef<string | null>(null);

  const { toast, showToast, dismissToast } = useToast();

  /* --------------------------- CRM status chips -------------------------- */

  /**
   * Dev Corrections §1 — one colour per status, resolved exactly the way the
   * contacts grid and kanban resolve it (lib/contact-status-colors), then
   * washed towards white for a chip that repeats down a hundred rows.
   */
  const softColorsOf = React.useMemo(() => {
    const map = buildStatusColorMap(statuses);
    const cache = new Map<string, SoftStatusColors>();
    return (status: string): SoftStatusColors => {
      const hit = cache.get(status);
      if (hit) return hit;
      const colors = softStatusColors(resolveStatusColors(map, status));
      cache.set(status, colors);
      return colors;
    };
  }, [statuses]);

  /**
   * §2 — what the status filter offers.
   *
   * The configured list first, in configured order, because that is the set
   * the user thinks in. Then any status actually sitting on a conversation
   * that is NOT in that list: statuses can be deleted from the configuration
   * while contacts keep the name they were given, and a filter that cannot
   * select a status you can see in the list is a broken filter.
   */
  const statusOptions = React.useMemo(() => {
    const names = statuses.map((s) => s.name);
    const seen = new Set(names);
    for (const c of chats ?? []) {
      const name = c.contact?.status?.trim();
      if (name && !seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    return names;
  }, [statuses, chats]);

  const activeExtraFilters =
    (contactFilter === "all" ? 0 : 1) + (statusFilter.length ? 1 : 0);

  const toggleStatusFilter = (name: string) =>
    setStatusFilter((prev) =>
      prev.includes(name) ? prev.filter((s) => s !== name) : [...prev, name],
    );

  const clearExtraFilters = () => {
    setContactFilter("all");
    setStatusFilter([]);
  };

  /* ---------------------------- data loading ---------------------------- */

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshChats = React.useCallback(async () => {
    try {
      setChats(await listChatsAction());
    } catch {
      /* transient — the poll retries */
    }
  }, []);

  /**
   * Spec 8 — close the thread (the phone's back arrow, or a deep link that led
   * nowhere). An entry openChat pushed is popped with `history.back()` — the
   * popstate handler below then does the closing — so the stack stays what
   * the browser thinks it is and the next back leaves the page as expected.
   * Any other entry (a deep link, the two-pane layout) is rewritten in place.
   */
  const closeChat = React.useCallback(() => {
    if (planChatClose(isOwnChatEntry(window.history.state)) === "back") {
      window.history.back();
      return;
    }
    window.history.replaceState(null, "", chatHref(window.location, null));
    setActiveId(null);
  }, []);

  const refreshThread = React.useCallback(
    async (id: string) => {
      try {
        const res = await loadThreadAction(id);
        // Spec 8 — a deep link to a conversation that is gone (or not this
        // team's) would otherwise spin forever, and with no back arrow on a
        // phone: the header that carries it needs the conversation. Only the
        // first answer for a deep-linked id decides; polls never close.
        if (deepLinkIdRef.current === id) {
          deepLinkIdRef.current = null;
          if (!res.chat) {
            showToast({ message: "השיחה לא נמצאה", variant: "error" });
            closeChat();
            return;
          }
        }
        setActiveChat(res.chat);
        setThread(res.messages);
      } catch {
        /* transient */
      }
    },
    [closeChat, showToast],
  );

  React.useEffect(() => {
    void (async () => {
      try {
        const status = await wahaStatusAction();
        const live = status.status === "WORKING";
        setConnected(live);
        if (live) await refreshChats();
        else setChats([]);
      } catch (err) {
        // An unreachable WAHA server, a missing env var, or a rejected action
        // all mean the same thing to this screen: there is no usable session.
        // Leaving `connected` at null would strand it on the inbox forever.
        console.error("[whatsapp] status check failed", err);
        setConnected(false);
        setChats([]);
      }
    })();
  }, [refreshChats]);

  /*
   * §13 — "whenever a user opens the WhatsApp section, the system should
   * automatically synchronize/import the latest conversation history."
   *
   * The server decides whether a run happens (throttled + locked — see
   * lib/waha/auto-sync). Spec 8 §13.1 asks that a run be unmistakable, which
   * means reflecting the server's answer honestly (lib/whatsapp/inbox-sync):
   *
   *   - The action answers only once its import is over. A throttled answer
   *     comes back in a moment, so the sync state is revealed only when no
   *     answer has arrived after SYNC_REVEAL_MS — a real import, never a
   *     flash on every navigation.
   *   - `syncing: true` means another tab or teammate holds the lock. That is
   *     still a sync in progress, so it is shown and followed until it ends;
   *     it used to be dropped on the floor.
   *
   * The list is refreshed on every answer: whichever tab ran the import, its
   * rows are just as new to this one.
   *
   * §13.3 — there is no manual "sync now" any more. What it was for (sync
   * again after a reconnect) happens on its own: the same throttled call
   * re-runs when the user comes back to the tab — see the next effect.
   */
  const runAutoSync = React.useCallback(async () => {
    if (syncInFlightRef.current) return;
    syncInFlightRef.current = true;
    lastSyncAtRef.current = Date.now();
    const reveal = window.setTimeout(() => {
      if (mountedRef.current) setSyncing(true);
    }, SYNC_REVEAL_MS);
    try {
      for (;;) {
        const step = interpretAutoSync(await autoSyncWhatsAppAction());
        window.clearTimeout(reveal);
        if (!mountedRef.current) return;
        setSyncing(step.syncing);
        if (step.unsupported) {
          setNotice("שרת הוואטסאפ אינו תומך בייבוא היסטוריה.");
        }
        await refreshChats();
        if (!step.recheck) break;
        await new Promise((r) => window.setTimeout(r, SYNC_JOIN_RECHECK_MS));
        if (!mountedRef.current) return;
      }
    } catch (err) {
      console.error("[whatsapp] auto-sync failed", err);
      if (mountedRef.current) setSyncing(false);
    } finally {
      window.clearTimeout(reveal);
      syncInFlightRef.current = false;
      if (mountedRef.current) setSyncChecked(true);
    }
  }, [refreshChats]);

  React.useEffect(() => {
    if (!connected) return;
    void runAutoSync();
  }, [connected, runAutoSync]);

  // §13.3 — coming back to the tab is when "sync it again" used to be a
  // button press. The list refreshes at once (a background tab's poll is
  // paused below and throttled by the browser anyway), and the sync re-runs
  // unless one was attempted within SYNC_RETURN_MIN_GAP_MS.
  React.useEffect(() => {
    if (!connected) return;
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      // `focus` and `visibilitychange` usually arrive together.
      const now = Date.now();
      if (now - lastReturnAtRef.current < 1000) return;
      lastReturnAtRef.current = now;
      void refreshChats();
      if (shouldSyncOnReturn(lastSyncAtRef.current, now)) void runAutoSync();
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [connected, refreshChats, runAutoSync]);

  React.useEffect(() => {
    if (!connected) return;
    const t = setInterval(() => {
      // Nobody is reading a hidden tab's inbox; returning refreshes it.
      if (document.visibilityState === "hidden") return;
      void refreshChats();
    }, LIST_POLL_MS);
    return () => clearInterval(t);
  }, [connected, refreshChats]);

  React.useEffect(() => {
    if (!activeId) return;
    // Clear first. Without this, switching conversations keeps the previous
    // one's header and messages on screen until the new thread arrives — so
    // for a moment the CRM summary describes the wrong person, which is worse
    // than a spinner.
    setActiveChat(null);
    setThread([]);
    setError(null);
    setEmojiOpen(false);
    void refreshThread(activeId);
    const t = setInterval(() => void refreshThread(activeId), THREAD_POLL_MS);
    return () => clearInterval(t);
  }, [activeId, refreshThread]);

  // Keep the newest message in view as the thread grows.
  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [thread.length, activeId]);

  // Spec 8 — back / forward across the entries openChat pushes. The URL is
  // the source of truth: `?chat=` present → that thread, absent → the list.
  // Next restores its own router state from the same event, from cache (no
  // server request, the page does not re-render from the server).
  React.useEffect(() => {
    const path = window.location.pathname;
    const onPopState = () => {
      // Back out of the page altogether: the next route is about to mount —
      // never read its query string as one of our conversations.
      if (window.location.pathname !== path) return;
      setActiveId(chatIdFromSearch(window.location.search));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Spec 8 — a deep link (`/dashboard/whatsapp?chat=<id>`), or coming back
  // (back/forward, reload) to an entry openChat pushed. Handled once the
  // session is known to be live: before that there is no inbox to show it
  // in, and on a hard load Next installs its history patch from a router
  // effect that runs AFTER this component's mount effects — writing history
  // earlier would create entries the router cannot restore.
  React.useEffect(() => {
    if (!connected || deepLinkCheckedRef.current) return;
    deepLinkCheckedRef.current = true;
    const id = chatIdFromSearch(window.location.search);
    if (!id) return;
    const plan = planDeepLink({
      singlePane: isSinglePane(),
      ownEntry: isOwnChatEntry(window.history.state),
    });
    if (plan === "restack") {
      // This entry becomes the list and a pushed one the thread, so the
      // back gesture lands on the list instead of leaving WhatsApp.
      const threadHref = chatHref(window.location, id);
      window.history.replaceState(null, "", chatHref(window.location, null));
      window.history.pushState(ownChatEntryState(), "", threadHref);
    }
    deepLinkIdRef.current = id;
    setActiveId(id);
  }, [connected]);

  /* ------------------------------- actions ------------------------------ */

  /**
   * Spec 8 — open a conversation, recording it in the URL (`?chat=<id>`).
   * On a phone, opening from the list pushes an entry so the back gesture
   * returns to the list; switching threads, and everything on the two-pane
   * layout, replaces the current entry — no pile of stray history. Either
   * way it is the native History API, which Next's router integrates with
   * (docs: linking-and-navigating → "Native History API"): the page does not
   * re-render from the server, and polling / the drawer carry on untouched.
   */
  function openChat(id: string) {
    if (id === activeId) return;
    const href = chatHref(window.location, id);
    const plan = planChatOpen({
      singlePane: isSinglePane(),
      chatOpen: activeId !== null,
    });
    if (plan === "push") {
      window.history.pushState(ownChatEntryState(), "", href);
    } else {
      // Keep the marker when rewriting our own entry, so back still pops it.
      window.history.replaceState(
        isOwnChatEntry(window.history.state) ? ownChatEntryState() : null,
        "",
        href,
      );
    }
    deepLinkIdRef.current = null;
    setActiveId(id);
  }

  async function send() {
    if (!activeId || !draft.trim() || sending) return;
    setSending(true);
    setError(null);
    const body = draft.trim();
    // Clear optimistically so typing feels instant; restored on failure.
    setDraft("");
    setEmojiOpen(false);
    const res = await sendWhatsAppReplyAction({
      chatRowId: activeId,
      message: body,
    });
    if (res.error) {
      setError(res.error);
      setDraft(body);
    } else {
      await refreshThread(activeId);
      await refreshChats();
    }
    setSending(false);
  }

  /**
   * §15/§17 — send one attachment.
   *
   * The caption rides along with an image or file (that is how WhatsApp works
   * and how people expect it to), so the composer's draft is consumed here too.
   * A voice note carries no caption — WhatsApp has no such thing — so the draft
   * is left alone for that kind.
   */
  const sendAttachment = React.useCallback(
    async (file: File, kind: "image" | "file" | "voice") => {
      if (!activeId || sending) return;
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setError("הקובץ גדול מ-16MB");
        return;
      }
      setSending(true);
      setError(null);

      const caption = kind === "voice" ? "" : draft.trim();
      if (caption) setDraft("");

      const form = new FormData();
      form.set("chatRowId", activeId);
      form.set("kind", kind);
      form.set("caption", caption);
      form.set("file", file);

      const res = await sendWhatsAppMediaAction(form);
      if (res.error) {
        setError(res.error);
        if (caption) setDraft(caption);
      } else {
        await refreshThread(activeId);
        await refreshChats();
      }
      setSending(false);
    },
    [activeId, sending, draft, refreshThread, refreshChats],
  );

  /** §18 — optimistic: a star should feel like a switch, not a request. */
  async function toggleFavorite(chat: WhatsAppChat) {
    const next = !chat.isFavorite;
    setChats(
      (prev) =>
        prev?.map((c) => (c.id === chat.id ? { ...c, isFavorite: next } : c)) ??
        prev,
    );
    if (activeChat?.id === chat.id) {
      setActiveChat({ ...activeChat, isFavorite: next });
    }
    const res = await setChatFavoriteAction({
      chatRowId: chat.id,
      favorite: next,
    });
    if (res.error) {
      showToast({ message: "שמירת המועדף נכשלה", variant: "error" });
      await refreshChats();
    }
  }

  /**
   * §20/§22 + Spec 8 §14 — open the contact drawer.
   *
   * The contact is fetched, and the drawer's code loaded, BEFORE the drawer
   * mounts, with the header button spinning meanwhile — so the drawer slides
   * in once, fully populated, instead of sliding in empty and then redrawing.
   */
  const openContactCard = React.useCallback(
    async (contactId: string, focus: ContactFocus) => {
      setOpeningContact(focus);
      setEmojiOpen(false);
      try {
        const [contact] = await Promise.all([
          getContactAction(contactId),
          loadContactDrawer(),
        ]);
        if (!contact) {
          showToast({ message: "איש הקשר לא נמצא", variant: "error" });
          return;
        }
        setDrawer({ contact, focus });
      } catch (err) {
        console.error("[whatsapp] open contact failed", err);
        showToast({ message: "פתיחת כרטיס איש הקשר נכשלה", variant: "error" });
      } finally {
        setOpeningContact(null);
      }
    },
    [showToast],
  );

  /** §24 — create the contact straight from the conversation. */
  async function addToContacts() {
    if (!activeChat || addingContact) return;
    setAddingContact(true);
    const res = await createContactFromChatAction({
      chatRowId: activeChat.id,
      fullName: activeChat.displayName?.trim() || "",
    });
    setAddingContact(false);
    if (res.error || !res.contactId) {
      showToast({
        message: res.error ?? "יצירת איש הקשר נכשלה",
        variant: "error",
      });
      return;
    }
    showToast("איש הקשר נוצר");
    await refreshChats();
    await refreshThread(activeChat.id);
    // Straight into the drawer: §24's point is that the user finishes filling
    // the contact in without leaving WhatsApp.
    await openContactCard(res.contactId, "details");
  }

  /* -------------------------------- views ------------------------------- */

  // `connected` is null until the status call resolves. That is NOT the same as
  // connected — rendering the inbox during it showed a full conversation UI to
  // someone who has never paired a number, and showed it permanently whenever
  // the status call failed.
  if (connected === null) {
    return (
      <div dir="rtl" className="mx-auto max-w-[560px] px-6 py-10">
        {/* QA BUG-012 — the visible "וואטסאפ" h1 lives in the inbox header,
            which this state (and the connect state below) never renders. */}
        <h1 className="sr-only">וואטסאפ</h1>
        <div className="flex items-center justify-center gap-3 rounded-3xl border border-[var(--color-border-soft)] bg-white p-10">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--color-border)] border-t-[var(--color-primary)]" />
          <span className="text-[14px] text-[var(--color-fg-muted)]">
            בודק את חיבור הוואטסאפ…
          </span>
        </div>
      </div>
    );
  }

  if (!connected) {
    return (
      <div dir="rtl" className="mx-auto max-w-[560px] px-6 py-10">
        <h1 className="sr-only">וואטסאפ</h1>
        <div data-tour="whatsapp-connect" className="rounded-3xl border border-[var(--color-border-soft)] bg-white p-6">
          <WahaConnectPanel heading="חיבור וואטסאפ" />
          <p className="mt-4 text-right text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
            לאחר החיבור, כל השיחות הנכנסות יופיעו כאן — וכל חברי הצוות יראו את
            אותה תיבה.
          </p>
        </div>
      </div>
    );
  }

  const visibleChats = (chats ?? []).filter((c) => {
    if (filter === "private" && c.isGroup) return false;
    if (filter === "groups" && !c.isGroup) return false;
    if (favoritesOnly && !c.isFavorite) return false;
    // §2 — the extra filters AND with the three above rather than replacing
    // them, so "groups I haven't saved" and "private leads" both work. A group
    // never matches a contact, so it is correctly absent from "באנשי קשר".
    if (contactFilter === "saved" && !c.contact) return false;
    if (contactFilter === "unsaved" && c.contact) return false;
    if (
      statusFilter.length > 0 &&
      !(c.contact && statusFilter.includes(c.contact.status))
    ) {
      return false;
    }
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      chatTitle(c).toLowerCase().includes(q) ||
      (c.phone ?? "").includes(q) ||
      (c.lastMessageText ?? "").toLowerCase().includes(q)
    );
  });

  const hasChats = (chats?.length ?? 0) > 0;
  const listBody = chatListBody({
    total: chats === null ? null : chats.length,
    visible: visibleChats.length,
    syncing,
    syncChecked,
  });

  return (
    <div
      dir="rtl"
      className="flex h-full min-h-0 flex-col bg-[var(--color-bg-soft)]/40"
    >
      {/* Spec 8 §13.1 — use the screen. The inbox fills the dashboard shell
          (no calc against a guessed header height), the 1200px column became
          1600px, padding appears only where there is room for it, and both
          panes share one bordered frame split by a divider — WhatsApp Web's
          shape — instead of two cards with a gap. Edge to edge on a phone. */}
      <div className="mx-auto flex min-h-0 w-full max-w-[1600px] flex-1 flex-col md:p-3 lg:p-4">
        <div className="relative flex min-h-0 flex-1 overflow-hidden bg-white md:rounded-2xl md:border md:border-[var(--color-border-soft)] md:shadow-[0_1px_3px_rgba(15,17,21,0.05)]">
          {/* §13.1 — a sync over an inbox that already has conversations must
              not take them away: a thin bar across both panes, plus the label
              in the list header. */}
          {syncing && hasChats && <SyncProgressBar />}

          {/* Conversation list — RTL start (visual right). Full width on a
              phone until a conversation is opened (§25). */}
          <aside
            className={[
              "min-h-0 w-full flex-col bg-white md:w-[320px] md:shrink-0 md:border-e md:border-[var(--color-border-soft)] lg:w-[340px] xl:w-[380px] 2xl:w-[420px]",
              activeId ? "hidden md:flex" : "flex",
            ].join(" ")}
          >
            <header className="flex flex-col gap-2.5 border-b border-[var(--color-border-soft)] px-3 pb-3 pt-3.5 sm:px-4">
              {/* §13.1 — the page title, folded into the list header: its own
                  row above the panes cost every screen ~70px of inbox. */}
              <div className="flex min-h-8 items-center justify-between gap-2">
                <h1 className="text-right text-[20px] font-bold text-[var(--color-fg)] sm:text-[22px]">
                  וואטסאפ
                </h1>
                {syncing && hasChats && (
                  <span
                    role="status"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--color-primary-bg)] px-3 py-1 text-[12px] font-semibold text-[var(--color-primary-strong)]"
                  >
                    <span className="h-3 w-3 animate-spin rounded-full border-2 border-[var(--color-primary)]/30 border-t-[var(--color-primary)]" />
                    מסנכרן שיחות…
                  </span>
                )}
              </div>

              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="חיפוש בשיחות…"
                aria-label="חיפוש בשיחות"
                className="h-9 w-full min-w-0 rounded-xl border border-[var(--color-border-soft)] px-3 text-[13px] outline-none transition-colors focus:border-[var(--color-primary)]"
              />

              {/* §14 — unchanged, and still the primary axis. */}
              <div className="flex rounded-xl bg-[var(--color-bg-soft)] p-0.5">
                {FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    aria-pressed={filter === f.id}
                    className={`flex-1 rounded-[10px] px-2 py-1.5 text-[12.5px] font-medium transition-colors ${
                      filter === f.id
                        ? "bg-white text-[var(--color-fg)] shadow-[0_1px_3px_rgba(15,17,21,0.10)]"
                        : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* Dev Corrections §2 — the CRM filters. Spec 8 §13.1 gave the
                  toggle a visible label, "סינונים מתקדמים" — the words the
                  table screens use — where it was an unlabelled funnel; still
                  collapsed by default. Favourites keeps its own switch beside
                  it: it is one bit, and a one-bit toggle hidden inside a panel
                  is slower to reach than it is today. */}
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setFiltersOpen((v) => !v)}
                  aria-expanded={filtersOpen}
                  aria-controls="wa-extra-filters"
                  title="סינון לפי אנשי קשר וסטטוס"
                  className={`inline-flex h-8 min-w-0 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-semibold transition-colors ${
                    filtersOpen || activeExtraFilters > 0
                      ? "bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
                      : "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
                  }`}
                >
                  <FunnelGlyph size={14} />
                  <span className="truncate">סינונים מתקדמים</span>
                  {/* The count is what makes a collapsed panel honest: a list
                      quietly hiding half its rows behind a closed panel is the
                      classic way a filter control loses trust. */}
                  {activeExtraFilters > 0 && (
                    <span className="grid h-4 min-w-[16px] shrink-0 place-items-center rounded-full bg-[var(--color-primary)] px-1 text-[10px] font-bold text-white">
                      {activeExtraFilters}
                    </span>
                  )}
                  <ChevronGlyph open={filtersOpen} />
                </button>
                <button
                  type="button"
                  onClick={() => setFavoritesOnly((v) => !v)}
                  aria-pressed={favoritesOnly}
                  title="הצגת מועדפים בלבד"
                  className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-semibold transition-colors ${
                    favoritesOnly
                      ? "bg-[#FEF3C7] text-[#B45309]"
                      : "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
                  }`}
                >
                  <StarGlyph filled={favoritesOnly} />
                  מועדפים
                </button>
              </div>

              {/* Expands in place rather than floating: the list column is
                  narrow, its ancestor clips overflow, and a panel that pushes
                  the rows down cannot be half off-screen on a phone. */}
              {filtersOpen && (
                <ExtraFiltersPanel
                  contactFilter={contactFilter}
                  statusFilter={statusFilter}
                  statusOptions={statusOptions}
                  softColorsOf={softColorsOf}
                  activeCount={activeExtraFilters}
                  onContactFilter={setContactFilter}
                  onToggleStatus={toggleStatusFilter}
                  onClear={clearExtraFilters}
                />
              )}
            </header>

            <div className="scrollbar-modern min-h-0 flex-1 overflow-y-auto">
              {listBody === "loading" ? (
                <ChatListSkeleton rows={6} />
              ) : listBody === "first-sync" ? (
                <FirstSyncState />
              ) : listBody === "empty" || listBody === "no-match" ? (
                <p className="p-4 text-center text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
                  {listBody === "empty"
                    ? "אין עדיין שיחות. הודעות נכנסות יופיעו כאן."
                    : "אין שיחות שתואמות לסינון."}
                </p>
              ) : (
                <ul>
                  {visibleChats.map((c) => {
                    const isActive = c.id === activeId;
                    const unread = c.unreadCount > 0;
                    return (
                      <li
                        key={c.id}
                        className={`relative border-b border-[var(--color-border-soft)] transition-colors ${
                          isActive ? "bg-[var(--color-primary-bg)]" : ""
                        }`}
                      >
                        {/* §4 — the selected row was a 60%-opacity tint that
                            all but vanished beside the hover state. A solid
                            tint plus a rail on the list's own edge says which
                            conversation the thread belongs to at a glance. */}
                        {isActive && (
                          <span
                            aria-hidden="true"
                            className="absolute inset-y-0 start-0 w-[3px] rounded-e-full bg-[var(--color-primary)]"
                          />
                        )}
                        <button
                          type="button"
                          onClick={() => openChat(c.id)}
                          className={`flex w-full items-center gap-2.5 py-2.5 pe-9 ps-3.5 text-right transition-colors ${
                            isActive ? "" : "hover:bg-[var(--color-bg-soft)]"
                          }`}
                        >
                          <ChatAvatar chat={c} />
                          <span className="min-w-0 flex-1">
                            {/* No group glyph beside the name: the avatar is
                                already carrying it, and twice on one line
                                reads as two different facts. */}
                            <span className="flex items-center gap-1.5">
                              <span
                                className={`min-w-0 flex-1 truncate text-[13.5px] text-[var(--color-fg)] ${
                                  unread ? "font-bold" : "font-semibold"
                                }`}
                              >
                                {chatTitle(c)}
                              </span>
                              <span className="shrink-0 text-[11px] text-[var(--color-fg-subtle)]">
                                {c.lastMessageAt ? fmtTime(c.lastMessageAt) : ""}
                              </span>
                            </span>
                            <span className="mt-1 flex items-center gap-1.5">
                              <span
                                className={`min-w-0 flex-1 truncate text-[12px] ${
                                  unread
                                    ? "font-medium text-[var(--color-fg)]"
                                    : "text-[var(--color-fg-muted)]"
                                }`}
                              >
                                {c.lastMessageText || "—"}
                              </span>
                              {/* §1/§3 — the CRM half of the row, on the line
                                  that already exists so the row does not grow.
                                  A group has no single counterparty: it is
                                  neither saved nor unsaved, and gets neither. */}
                              {c.contact ? (
                                <StatusChip
                                  status={c.contact.status}
                                  colors={softColorsOf(c.contact.status)}
                                />
                              ) : (
                                !c.isGroup && <UnsavedChip />
                              )}
                              {c.unreadCount > 0 && (
                                <span className="grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full bg-[var(--color-primary)] px-1.5 text-[11px] font-bold text-white">
                                  {c.unreadCount}
                                </span>
                              )}
                            </span>
                          </span>
                        </button>

                        {/* §18 — outside the row button: nesting a button
                            inside a button is invalid HTML and the star would
                            open the conversation instead of starring it. */}
                        <button
                          type="button"
                          onClick={() => void toggleFavorite(c)}
                          aria-pressed={c.isFavorite}
                          // QA BUG-012 — a stable name that says WHICH
                          // conversation; aria-pressed carries the state
                          // (a flipping label read "remove, not pressed").
                          aria-label={`מועדף: ${chatTitle(c)}`}
                          className={`absolute end-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full transition-colors ${
                            c.isFavorite
                              ? "text-[#D97706]"
                              : "text-[var(--color-border)] hover:text-[var(--color-fg-subtle)]"
                          }`}
                        >
                          <StarGlyph filled={c.isFavorite} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {notice && (
              <p className="border-t border-[var(--color-border-soft)] px-4 py-2 text-right text-[12px] text-[var(--color-fg-muted)]">
                {notice}
              </p>
            )}
          </aside>

          {/* Thread — RTL end (visual left) */}
          <section
            className={[
              "min-w-0 flex-1 flex-col bg-white",
              activeId ? "flex" : "hidden md:flex",
            ].join(" ")}
          >
            {/* QA BUG-012 — on a phone an open conversation hides the list
                pane (display:none) and with it the page's visible h1. Stand
                in for it below md only, so there is exactly one h1 at every
                width. */}
            {activeId && <h1 className="sr-only md:hidden">וואטסאפ</h1>}
            {!activeId ? (
              <ThreadPlaceholder waitingForSync={syncing && !hasChats} />
            ) : !activeChat ? (
              // A conversation is selected but its thread has not arrived yet.
              // Falling through to the "pick a conversation" copy here made
              // every open flash a message telling the user to do the thing
              // they had just done.
              <div className="grid flex-1 place-items-center p-6">
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--color-border)] border-t-[var(--color-primary)]" />
              </div>
            ) : (
              <>
                <ConversationHeader
                  chat={activeChat}
                  addingContact={addingContact}
                  openingContact={openingContact}
                  onBack={closeChat}
                  onOpenContact={(focus) => {
                    if (activeChat.contact) {
                      void openContactCard(activeChat.contact.id, focus);
                    }
                  }}
                  onPreloadContact={() => void loadContactDrawer()}
                  onAddContact={() => void addToContacts()}
                />

                <div
                  className="scrollbar-modern flex-1 space-y-2 overflow-y-auto p-4"
                  style={{
                    backgroundColor: THREAD_PAPER,
                    backgroundImage: THREAD_PAPER_TILE,
                  }}
                >
                  {thread.map((m) => (
                    <MessageBubble
                      key={m.id}
                      message={m}
                      showSender={activeChat.isGroup}
                    />
                  ))}
                  <div ref={bottomRef} />
                </div>

                {error && (
                  <p
                    role="alert"
                    className="px-5 py-2 text-right text-[12.5px] text-[var(--color-error)]"
                  >
                    {error}
                  </p>
                )}

                <Composer
                  draft={draft}
                  sending={sending}
                  emojiOpen={emojiOpen}
                  inputRef={inputRef}
                  imageInputRef={imageInputRef}
                  fileInputRef={fileInputRef}
                  onDraftChange={setDraft}
                  onToggleEmoji={() => setEmojiOpen((v) => !v)}
                  onCloseEmoji={() => setEmojiOpen(false)}
                  onSend={() => void send()}
                  onAttach={(file, kind) => void sendAttachment(file, kind)}
                  onRecordError={(msg) => setError(msg)}
                />
              </>
            )}
          </section>
        </div>
      </div>

      {/* §20/§22/§23 — the CRM drawer, over the inbox rather than instead of
          it: "the user should be able to view and edit the contact without
          leaving the WhatsApp screen". Spec 8 §14: it IS the contacts page's
          drawer (z-[80], full width on a phone), loaded on first use. */}
      {drawer && (
        <React.Suspense fallback={null}>
          <WhatsAppContactDrawer
            key={drawer.contact.id}
            contact={drawer.contact}
            focus={drawer.focus}
            onClose={() => setDrawer(null)}
            onChanged={() => {
              void refreshChats();
              if (activeId) void refreshThread(activeId);
            }}
            onDeleted={() => {
              setDrawer(null);
              void refreshChats();
              if (activeId) void refreshThread(activeId);
            }}
            onToast={showToast}
          />
        </React.Suspense>
      )}

      {toast && (
        // Spec 8 §22 — 24px is a floor; clears the home indicator on iPhone.
        <div className="pointer-events-none fixed bottom-[max(1.5rem,calc(env(safe-area-inset-bottom)+0.75rem))] left-1/2 z-[200] -translate-x-1/2">
          <Toast
            message={toast.message}
            variant={toast.variant}
            onUndo={toast.onUndo}
            onDismiss={dismissToast}
          />
        </div>
      )}
    </div>
  );
}

/* =========================================================================
 * Sync and loading states — Spec 8 §13.1
 * ======================================================================= */

/**
 * The first sync of an empty inbox.
 *
 * It used to be a 12px pill beside the page title while the list itself said
 * "אין עדיין שיחות" — which, at the one moment a new user is most likely to be
 * watching, told them the opposite of what was happening. Now the list says
 * it: a large spinner, what is going on and roughly how long, over the shape
 * of the rows that are about to arrive.
 */
function FirstSyncState() {
  return (
    <div role="status" aria-live="polite" className="pb-4 pt-8 sm:pt-10">
      <div className="flex flex-col items-center px-6 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-2xl bg-[var(--color-primary-bg)]">
          <span className="h-8 w-8 animate-spin rounded-full border-[3px] border-[var(--color-primary)]/25 border-t-[var(--color-primary)]" />
        </span>
        <p className="mt-4 text-[15.5px] font-bold text-[var(--color-fg)]">
          מסנכרנים את השיחות שלך…
        </p>
        <p className="mt-1.5 max-w-[290px] text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
          מייבאים את היסטוריית השיחות מהטלפון המחובר. זה עשוי לקחת עד דקה,
          והשיחות יופיעו כאן מעצמן.
        </p>
      </div>
      <div aria-hidden="true" className="mt-6 opacity-60">
        <ChatListSkeleton rows={4} />
      </div>
    </div>
  );
}

/** Placeholder rows in the shape of a conversation row — avatar, name and
 *  time, preview — so nothing jumps when the real rows replace them. */
function ChatListSkeleton({ rows }: { rows: number }) {
  return (
    <ul aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <li
          key={i}
          className="flex items-center gap-2.5 border-b border-[var(--color-border-soft)] py-3 pe-9 ps-3.5 last:border-b-0"
        >
          <Skeleton variant="circle" width={36} height={36} className="shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-3">
              <Skeleton width={`${58 - (i % 3) * 12}%`} height={12} />
              <span className="flex-1" />
              <Skeleton width={30} height={9} className="shrink-0" />
            </span>
            <span className="mt-2 block">
              <Skeleton width={`${82 - (i % 4) * 11}%`} height={10} />
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A sync running over an inbox that already has conversations: a thin
 * indeterminate bar across the top of both panes, visible from anywhere on the
 * screen without taking anything away from the list being worked in.
 *
 * Driven by globals.css's `marquee-slide` (translateX 0 → -50%). The strip is
 * twice the frame's width and its gradient repeats every half, so the loop is
 * seamless; `dir="ltr"` because in RTL the double-width strip would overflow
 * to the left and slide out of view.
 */
function SyncProgressBar() {
  return (
    <div
      dir="ltr"
      role="progressbar"
      aria-label="מסנכרן שיחות"
      className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[3px] overflow-hidden bg-[var(--color-primary)]/15"
    >
      <div
        className="h-full w-[200%] animate-[marquee-slide_1.6s_linear_infinite] motion-reduce:animate-none"
        style={{
          backgroundImage:
            "linear-gradient(90deg, transparent 0%, var(--color-primary) 40%, var(--color-primary) 60%, transparent 100%)",
          backgroundSize: "50% 100%",
          backgroundRepeat: "repeat-x",
        }}
      />
    </div>
  );
}

/** The thread pane with no conversation open (md and up). During a first sync
 *  it says what the list is doing instead of asking for a pick from a list
 *  that is still empty. */
function ThreadPlaceholder({ waitingForSync }: { waitingForSync: boolean }) {
  return (
    <div className="grid flex-1 place-items-center p-6 text-center">
      <div className="flex flex-col items-center gap-3">
        <span
          aria-hidden="true"
          className="grid h-12 w-12 place-items-center rounded-2xl bg-[var(--color-bg-soft)] text-[var(--color-fg-subtle)]"
        >
          <ChatGlyph />
        </span>
        <p className="max-w-[300px] text-[13.5px] leading-relaxed text-[var(--color-fg-muted)]">
          {waitingForSync
            ? "השיחות יופיעו כאן בסיום הסנכרון."
            : "בחרו שיחה מהרשימה כדי לקרוא ולהשיב."}
        </p>
      </div>
    </div>
  );
}

function ChatGlyph() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
    </svg>
  );
}

function ChevronGlyph({ open }: { open: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

/* =========================================================================
 * Conversation header — QA 31/08 §20–§24
 * ======================================================================= */

/**
 * The CRM summary the client asked for in §23: name, number, status, task
 * count, open-contact and open-tasks actions — or, when nothing matched,
 * a single "add to contacts" affordance (§24).
 *
 * Everything here is derived from `chat.contact`, which the DAL resolves by
 * phone number on every read (§19). A group never has one: it has no single
 * counterparty, so it shows a plain title and no CRM row.
 */
function ConversationHeader({
  chat,
  addingContact,
  openingContact,
  onBack,
  onOpenContact,
  onPreloadContact,
  onAddContact,
}: {
  chat: WhatsAppChat;
  addingContact: boolean;
  /** Spec 8 §14 — which button is fetching its contact, for its spinner. */
  openingContact: ContactFocus | null;
  onBack: () => void;
  onOpenContact: (focus: ContactFocus) => void;
  /** Warms the drawer's code on hover / focus, ahead of the click. */
  onPreloadContact: () => void;
  onAddContact: () => void;
}) {
  const contact = chat.contact;

  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--color-border-soft)] px-3 py-3 sm:px-5">
      {/* Only reachable under md, where the list is hidden behind the thread. */}
      <button
        type="button"
        onClick={onBack}
        aria-label="חזרה לרשימת השיחות"
        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] md:hidden"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {/* RTL: "back" points right. */}
          <path d="m9 18 6-6-6-6" />
        </svg>
      </button>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {chat.isGroup && <GroupGlyph />}
          <h3 className="truncate text-right text-[14px] font-bold text-[var(--color-fg)]">
            {chatTitle(chat)}
          </h3>
          {/* §21 — "John Smith | Lead", as a status badge. */}
          {contact && <StatusBadge status={contact.status} />}
        </div>
        {chat.phone && (
          <p
            dir="ltr"
            className="text-right text-[11.5px] text-[var(--color-fg-muted)]"
          >
            {chat.phone}
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {contact ? (
          <>
            {/* §22 — only shown when there is something to show. A "0 משימות"
                badge is a click that leads nowhere. */}
            {contact.openTaskCount > 0 && (
              <button
                type="button"
                onClick={() => onOpenContact("tasks")}
                onPointerEnter={onPreloadContact}
                onFocus={onPreloadContact}
                disabled={openingContact !== null}
                aria-busy={openingContact === "tasks" || undefined}
                className="relative inline-flex items-center rounded-full bg-[var(--color-bg-soft)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-border-soft)] disabled:cursor-wait"
              >
                <span
                  className={`inline-flex items-center gap-1.5 ${
                    openingContact === "tasks" ? "invisible" : ""
                  }`}
                >
                  <CheckCircleGlyph />
                  {contact.openTaskCount} משימות
                </span>
                <ButtonSpinner loading={openingContact === "tasks"} size={14} />
              </button>
            )}
            {/* §20 — Spec 8 §14: the CRM's own name for it. */}
            <button
              type="button"
              onClick={() => onOpenContact("details")}
              onPointerEnter={onPreloadContact}
              onFocus={onPreloadContact}
              disabled={openingContact !== null}
              aria-busy={openingContact === "details" || undefined}
              className="relative inline-flex items-center rounded-full bg-[var(--color-primary-bg)] px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--color-primary-strong)] transition-opacity hover:opacity-85 disabled:cursor-wait"
            >
              <span
                className={`inline-flex items-center gap-1.5 ${
                  openingContact === "details" ? "invisible" : ""
                }`}
              >
                <PersonGlyph />
                כרטיס איש קשר
              </span>
              <ButtonSpinner loading={openingContact === "details"} size={14} />
            </button>
          </>
        ) : (
          // §24 — a group cannot become a contact, so it is not offered one.
          !chat.isGroup &&
          chat.phone && (
            <button
              type="button"
              onClick={onAddContact}
              disabled={addingContact}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-primary)] px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-primary-bg)] disabled:opacity-60"
            >
              <ButtonSpinner loading={addingContact} size={14} />
              {addingContact ? "מוסיף…" : "+ הוספה לאנשי קשר"}
            </button>
          )
        )}
      </div>
    </header>
  );
}

/** §21 — the CRM status, rendered as a badge beside the name. Statuses are
 *  team-configurable free text, so this cannot switch on a fixed list; one
 *  neutral treatment is honest and never mislabels a custom status. */
function StatusBadge({ status }: { status: string }) {
  if (!status.trim()) return null;
  return (
    <span className="shrink-0 rounded-full bg-[var(--color-bg-soft)] px-2.5 py-0.5 text-[11.5px] font-semibold text-[var(--color-fg-muted)]">
      {status}
    </span>
  );
}

/* =========================================================================
 * Message bubble — QA 31/08 §14 (sender), §17 (media)
 * ======================================================================= */

/**
 * Spec 8 §13.2 — the player is chosen from the stored type AND mimetype (see
 * `mediaKindOf`), and a message counts as media before any file address is
 * known: imported history has none until the proxy fetches it on first open.
 * The old rule — a URL plus a type in `audio|ptt|voice` — never matched a GOWS
 * voice note, which was stored as `chat` and whose URL died after 180 seconds.
 */
function MessageBubble({
  message: m,
  showSender,
}: {
  message: WhatsAppMessage;
  showSender: boolean;
}) {
  const out = m.direction === "out";
  const kind = m.hasMedia ? mediaKindOf(m.messageType, m.mediaMimetype) : null;
  // The proxy route resolves the message under the caller's own session and
  // serves our stored copy, or fetches from WAHA server-side — the WAHA API key
  // never reaches the browser.
  const src = `/api/whatsapp/media/${m.id}`;
  const caption = m.body?.trim() ? m.body : null;
  // A document is labelled with its filename. Rows written before §13.2 kept
  // the filename in the body instead, so fall back to that — and then do not
  // print it a second time underneath.
  const docLabel = m.mediaFilename || caption || "קובץ מצורף";
  const showCaption = Boolean(
    caption && !(kind === "document" && docLabel === caption),
  );

  return (
    <div className={`flex ${out ? "justify-start" : "justify-end"}`}>
      <div
        className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-[13.5px] leading-relaxed sm:max-w-[75%] ${
          out
            ? "bg-[#DCF8C6] text-[var(--color-fg)]"
            : "bg-white text-[var(--color-fg)] shadow-[0_1px_2px_rgba(15,17,21,0.08)]"
        }`}
      >
        {/* §14 — in a group, who said it. Never on our own messages. */}
        {showSender && !out && m.senderName && (
          <span className="mb-0.5 block text-[11.5px] font-semibold text-[var(--color-primary-strong)]">
            {m.senderName}
          </span>
        )}

        {kind === "image" && <InlineImage src={src} alt={caption || "תמונה"} />}
        {kind === "video" && <InlineVideo src={src} />}
        {(kind === "voice" || kind === "audio") && (
          <AudioAttachment src={src} voice={kind === "voice"} />
        )}
        {kind === "document" && (
          <a
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            className="mb-1 flex items-center gap-2 rounded-xl bg-black/5 px-3 py-2 text-[12.5px] font-medium underline-offset-2 hover:underline"
          >
            <ClipGlyph />
            <span className="min-w-0 break-all">{docLabel}</span>
          </a>
        )}

        {showCaption ? (
          <span className="whitespace-pre-wrap break-words">{caption}</span>
        ) : kind ? null : (
          // A message with neither text nor a file — a location, a contact
          // card, a deleted message. Its kind in words, never "[chat]".
          <span className="text-[var(--color-fg-muted)]">
            {describeMessageType(m.messageType)}
          </span>
        )}

        <span className="mt-1 flex items-center justify-end gap-1 text-[10.5px] text-[var(--color-fg-subtle)]">
          {fmtTime(m.sentAt)}
          {out && <AckMark ack={m.ack} />}
        </span>
      </div>
    </div>
  );
}

/** In place of an attachment the proxy could not produce — gone from WAHA
 *  before it was copied, and no longer on WhatsApp's servers either. */
function MediaUnavailable({ label }: { label: string }) {
  return (
    <span className="mb-1 flex items-center gap-1.5 rounded-xl bg-black/5 px-3 py-2 text-[12.5px] text-[var(--color-fg-muted)]">
      {label}
    </span>
  );
}

function InlineImage({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = React.useState(false);
  if (failed) return <MediaUnavailable label="📷 התמונה אינה זמינה" />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className="mb-1 max-h-[320px] w-full rounded-xl object-contain"
    />
  );
}

function InlineVideo({ src }: { src: string }) {
  const [failed, setFailed] = React.useState(false);
  if (failed) return <MediaUnavailable label="🎥 הסרטון אינו זמין" />;
  return (
    <video
      src={src}
      controls
      preload="metadata"
      onError={() => setFailed(true)}
      className="mb-1 max-h-[320px] w-full rounded-xl"
    />
  );
}

/**
 * Voice note / audio file — Spec 8 §13.2.
 *
 * Labelled, so a voice note is recognisable before anyone presses play, and
 * sized for a 375px phone: 280px, never wider than the bubble (which caps at
 * 85% of the thread), 320px from `sm`.
 *
 * An `<audio>` error does not say WHY, and the two reasons need different
 * words. So the proxy is asked again for one byte: a 404 means the file is
 * gone ("not available"); success means this browser cannot decode it — older
 * Safari and iOS with OGG/Opus, which is what every WhatsApp voice note is —
 * and a download link is the honest fallback.
 */
function AudioAttachment({ src, voice }: { src: string; voice: boolean }) {
  const [state, setState] = React.useState<"ready" | "unsupported" | "missing">(
    "ready",
  );

  const onError = () => {
    fetch(src, { headers: { Range: "bytes=0-0" } })
      .then((r) => setState(r.ok ? "unsupported" : "missing"))
      .catch(() => setState("missing"));
  };

  if (state === "missing") {
    return (
      <MediaUnavailable
        label={voice ? "🎤 הודעה קולית אינה זמינה" : "🎧 קובץ השמע אינו זמין"}
      />
    );
  }

  return (
    <span className="mb-1 flex flex-col gap-1">
      <span className="flex items-center gap-1 text-[11.5px] font-semibold text-[var(--color-fg-muted)] [&_svg]:h-3.5 [&_svg]:w-3.5">
        {voice ? <MicGlyph /> : "🎧"}
        {voice ? "הודעה קולית" : "קובץ שמע"}
      </span>
      {state === "ready" ? (
        <audio
          src={src}
          controls
          preload="metadata"
          onError={onError}
          className="h-10 w-[280px] max-w-full sm:w-[320px]"
        />
      ) : (
        <span className="text-[12px] text-[var(--color-fg-muted)]">
          הדפדפן לא יכול לנגן את ההקלטה.{" "}
          <a
            href={src}
            download
            className="font-semibold text-[var(--color-fg)] underline underline-offset-2"
          >
            הורדה
          </a>
        </span>
      )}
    </span>
  );
}

/* =========================================================================
 * Composer — QA 31/08 §15 (voice), §16 (emoji), §17 (attachments)
 * ======================================================================= */

function Composer({
  draft,
  sending,
  emojiOpen,
  inputRef,
  imageInputRef,
  fileInputRef,
  onDraftChange,
  onToggleEmoji,
  onCloseEmoji,
  onSend,
  onAttach,
  onRecordError,
}: {
  draft: string;
  sending: boolean;
  emojiOpen: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  imageInputRef: React.RefObject<HTMLInputElement | null>;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onDraftChange: (v: string) => void;
  onToggleEmoji: () => void;
  onCloseEmoji: () => void;
  onSend: () => void;
  onAttach: (file: File, kind: "image" | "file" | "voice") => void;
  onRecordError: (message: string) => void;
}) {
  const { recording, seconds, start, stop, cancel, supported } = useVoiceRecorder(
    {
      onComplete: (file) => onAttach(file, "voice"),
      onError: onRecordError,
    },
  );

  /** §16 — insert at the caret, not at the end. Someone who clicked back into
   *  the middle of a sentence expects the emoji where their cursor is. */
  const insertEmoji = (emoji: string) => {
    const el = inputRef.current;
    if (!el) {
      onDraftChange(draft + emoji);
      return;
    }
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? draft.length;
    const next = draft.slice(0, start) + emoji + draft.slice(end);
    onDraftChange(next);
    // Restore the caret after React re-renders with the new value.
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + emoji.length;
      el.setSelectionRange(pos, pos);
    });
  };

  if (recording) {
    return (
      <div className="flex items-center gap-3 border-t border-[var(--color-border-soft)] px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
        <span className="inline-flex items-center gap-2 text-[13.5px] font-semibold text-[var(--color-error)]">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[var(--color-error)]" />
          מקליט {formatSeconds(seconds)}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={cancel}
          className="rounded-full px-4 py-2 text-[13px] font-semibold text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
        >
          ביטול
        </button>
        <button
          type="button"
          onClick={stop}
          className="rounded-full bg-[var(--color-primary)] px-5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)]"
        >
          שליחה
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSend();
      }}
      className="relative flex items-center gap-1.5 border-t border-[var(--color-border-soft)] px-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-2.5 sm:gap-2 sm:px-4 sm:py-3"
    >
      {emojiOpen && (
        <EmojiPicker onPick={insertEmoji} onClose={onCloseEmoji} />
      )}

      <IconButton
        label="אימוג׳י"
        onClick={onToggleEmoji}
        active={emojiOpen}
        disabled={sending}
      >
        <SmileGlyph />
      </IconButton>

      <IconButton
        label="שליחת תמונה"
        onClick={() => imageInputRef.current?.click()}
        disabled={sending}
      >
        <ImageGlyph />
      </IconButton>

      <IconButton
        label="צירוף קובץ"
        onClick={() => fileInputRef.current?.click()}
        disabled={sending}
      >
        <ClipGlyph />
      </IconButton>

      {supported && (
        <IconButton
          label="הקלטת הודעה קולית"
          onClick={() => void start()}
          disabled={sending}
        >
          <MicGlyph />
        </IconButton>
      )}

      {/* Hidden pickers. `value` is cleared on every change so choosing the
          same file twice in a row still fires. */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onAttach(f, "image");
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onAttach(f, "file");
        }}
      />

      <input
        ref={inputRef}
        value={draft}
        onChange={(e) => onDraftChange(e.target.value)}
        placeholder="כתבו הודעה…"
        aria-label="הודעה"
        className="min-w-0 flex-1 rounded-full border border-[var(--color-border-soft)] bg-white px-4 py-2 text-[14px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]"
      />
      <button
        type="submit"
        disabled={sending || !draft.trim()}
        className="relative h-10 shrink-0 rounded-full bg-[var(--color-primary)] px-4 text-[13.5px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:cursor-not-allowed disabled:opacity-60 sm:px-5"
      >
        <span className={sending ? "invisible" : ""}>שליחה</span>
        <ButtonSpinner loading={sending} />
      </button>
    </form>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  active,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors disabled:opacity-40 ${
        active
          ? "bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
          : "text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
      }`}
    >
      {children}
    </button>
  );
}

/* =========================================================================
 * Voice recording — QA 31/08 §15
 * ======================================================================= */

function formatSeconds(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Longest note we will record. WhatsApp allows far more, but this is a CRM
 *  reply box, and an unbounded recorder that someone forgets about becomes a
 *  16MB upload that then fails the size check. */
const MAX_RECORDING_SECONDS = 180;

/**
 * MediaRecorder wrapper for §15.
 *
 * On the format: WhatsApp voice notes are OGG/Opus, and browsers disagree about
 * what they can produce — Firefox records `audio/ogg;codecs=opus`, Chrome and
 * Safari do not. The preferred type is requested first and the browser's own
 * default is accepted as a fallback; the server then tries WAHA's voice
 * endpoint and degrades to a file attachment if the container is rejected. So
 * the recording always arrives and always plays; whether it arrives as a true
 * push-to-talk bubble depends on the browser. See `sendMedia` for the rest.
 */
function useVoiceRecorder({
  onComplete,
  onError,
}: {
  onComplete: (file: File) => void;
  onError: (message: string) => void;
}) {
  const [recording, setRecording] = React.useState(false);
  const [seconds, setSeconds] = React.useState(0);
  const recorderRef = React.useRef<MediaRecorder | null>(null);
  const chunksRef = React.useRef<BlobPart[]>([]);
  const cancelledRef = React.useRef(false);

  // Feature-detected rather than assumed: `MediaRecorder` is absent in some
  // embedded webviews, and getUserMedia needs a secure context. Hiding the
  // button beats showing one that always errors.
  const supported =
    typeof window !== "undefined" &&
    typeof window.MediaRecorder !== "undefined" &&
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia;

  React.useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recording]);

  // Hard stop at the ceiling. `stop()` fires the same completion path, so the
  // partial recording is sent rather than thrown away.
  React.useEffect(() => {
    if (recording && seconds >= MAX_RECORDING_SECONDS) {
      recorderRef.current?.stop();
    }
  }, [recording, seconds]);

  const releaseStream = (recorder: MediaRecorder) => {
    // Without this the browser's "recording" indicator stays lit and the mic
    // stays open after the composer has moved on.
    recorder.stream.getTracks().forEach((t) => t.stop());
  };

  const start = React.useCallback(async () => {
    if (!supported) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferred = "audio/ogg;codecs=opus";
      const mimeType = MediaRecorder.isTypeSupported(preferred)
        ? preferred
        : undefined;
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined,
      );

      chunksRef.current = [];
      cancelledRef.current = false;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        releaseStream(recorder);
        setRecording(false);
        setSeconds(0);
        if (cancelledRef.current) return;
        const type = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type });
        if (blob.size === 0) return;
        const ext = type.includes("ogg") ? "ogg" : type.includes("mp4") ? "m4a" : "webm";
        onComplete(
          new File([blob], `voice-${Date.now()}.${ext}`, { type }),
        );
      };

      recorderRef.current = recorder;
      recorder.start();
      setSeconds(0);
      setRecording(true);
    } catch (err) {
      console.error("[whatsapp] mic access failed", err);
      onError("לא ניתן לגשת למיקרופון. יש לאשר הרשאה בדפדפן.");
    }
  }, [supported, onComplete, onError]);

  const stop = React.useCallback(() => {
    cancelledRef.current = false;
    recorderRef.current?.stop();
  }, []);

  const cancel = React.useCallback(() => {
    cancelledRef.current = true;
    recorderRef.current?.stop();
  }, []);

  // Stop the mic if the screen unmounts mid-recording.
  React.useEffect(
    () => () => {
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        cancelledRef.current = true;
        recorder.stop();
      }
    },
    [],
  );

  return { recording, seconds, start, stop, cancel, supported };
}

/* =========================================================================
 * Conversation-list CRM furniture — Dev Corrections §1, §2, §3, §4
 * ======================================================================= */

/**
 * §1 — the contact's CRM status, on the row.
 *
 * The whole point of the ask is reading a status WITHOUT opening the
 * conversation, so this is a labelled chip and not a coloured dot: a dot needs
 * a legend, and the statuses are team-defined free text no legend could be
 * written for in advance. The name is rendered exactly as the team stored it,
 * which is what keeps it Hebrew.
 *
 * `max-w` rather than a character count: a team that names a status
 * "ממתין לאישור הצעת מחיר" should get a chip that truncates, not a row that
 * reflows around it. The full name stays reachable through the title.
 */
function StatusChip({
  status,
  colors,
}: {
  status: string;
  colors: SoftStatusColors;
}) {
  const name = status.trim();
  if (!name) return null;
  return (
    <span
      title={name}
      className="max-w-[104px] shrink-0 truncate rounded-full border px-2 py-[1px] text-[10.5px] font-semibold leading-[15px]"
      style={{
        backgroundColor: colors.bg,
        color: colors.fg,
        borderColor: colors.border,
      }}
    >
      {name}
    </span>
  );
}

/**
 * §3 — nobody in the CRM answers to this number yet.
 *
 * Deliberately NOT another filled chip. A dashed outline reads as an empty
 * slot waiting to be filled, which is exactly the state, and it keeps the
 * filled chips meaning one thing only: a real status. Also keeps the list from
 * turning into a wall of colour, since on a fresh inbox most rows are unsaved.
 */
function UnsavedChip() {
  return (
    <span
      title="איש הקשר אינו שמור במערכת"
      className="shrink-0 rounded-full border border-dashed border-[var(--color-border)] px-2 py-[1px] text-[10.5px] font-medium leading-[15px] text-[var(--color-fg-subtle)]"
    >
      לא שמור
    </span>
  );
}

/**
 * §4 — an avatar, for warmth and for scanning.
 *
 * Kept monochrome on purpose: the row already carries one colour that MEANS
 * something (the status chip), and a second hue per row would drown it. Soft
 * brand tint plus the initial gives the list a human left edge without adding
 * a thing to decode.
 */
function ChatAvatar({ chat }: { chat: WhatsAppChat }) {
  const initial = React.useMemo(() => {
    const title = chatTitle(chat).trim();
    // Skip a leading "+" or digit-only title — the initial of a phone number is
    // noise. Those fall through to the generic person glyph instead.
    const first = title[0];
    return first && /[\p{L}]/u.test(first) ? first.toUpperCase() : null;
  }, [chat]);

  return (
    <span
      aria-hidden="true"
      className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--color-primary-bg)] text-[13px] font-bold text-[var(--color-primary-strong)]"
    >
      {chat.isGroup ? <GroupGlyph /> : (initial ?? <PersonGlyph />)}
    </span>
  );
}

/**
 * §2 — the extra filters.
 *
 * Two axes the client named: whether the person is in the CRM at all, and
 * which CRM status they are at. Contact is single-choice (the three states are
 * exhaustive and exclusive); status is multi-select, because "everything still
 * in play" is two or three statuses at once and that is the query people
 * actually run.
 *
 * The status chips are painted in their own colours here too, so the panel
 * doubles as the legend the list itself has no room for.
 */
function ExtraFiltersPanel({
  contactFilter,
  statusFilter,
  statusOptions,
  softColorsOf,
  activeCount,
  onContactFilter,
  onToggleStatus,
  onClear,
}: {
  contactFilter: ContactFilter;
  statusFilter: string[];
  statusOptions: string[];
  softColorsOf: (status: string) => SoftStatusColors;
  activeCount: number;
  onContactFilter: (value: ContactFilter) => void;
  onToggleStatus: (name: string) => void;
  onClear: () => void;
}) {
  return (
    <div
      id="wa-extra-filters"
      className="rounded-xl border border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/70 p-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11.5px] font-bold text-[var(--color-fg-muted)]">
          אנשי קשר
        </p>
        {activeCount > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="text-[11.5px] font-semibold text-[var(--color-primary-strong)] transition-opacity hover:opacity-70"
          >
            ניקוי
          </button>
        )}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {CONTACT_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => onContactFilter(f.id)}
            aria-pressed={contactFilter === f.id}
            className={`rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
              contactFilter === f.id
                ? "border-[var(--color-primary)] bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
                : "border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <p className="mt-3 text-[11.5px] font-bold text-[var(--color-fg-muted)]">
        סטטוס
      </p>
      {statusOptions.length === 0 ? (
        <p className="mt-1.5 text-[11.5px] text-[var(--color-fg-subtle)]">
          לא הוגדרו סטטוסים במערכת.
        </p>
      ) : (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {statusOptions.map((name) => {
            const on = statusFilter.includes(name);
            const colors = softColorsOf(name);
            return (
              <button
                key={name}
                type="button"
                onClick={() => onToggleStatus(name)}
                aria-pressed={on}
                className="rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition-colors"
                style={
                  on
                    ? {
                        backgroundColor: colors.bg,
                        color: colors.fg,
                        borderColor: colors.accent,
                        boxShadow: `inset 0 0 0 1px ${colors.accent}`,
                      }
                    : {
                        backgroundColor: "#fff",
                        color: "var(--color-fg-muted)",
                        borderColor: colors.border,
                      }
                }
              >
                {name}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ============================== Glyphs ============================== */

function StarGlyph({ filled }: { filled: boolean }) {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m12 3 2.9 5.9 6.5.95-4.7 4.58 1.1 6.47L12 17.9 6.2 20.9l1.1-6.47-4.7-4.58 6.5-.95L12 3z" />
    </svg>
  );
}

function FunnelGlyph({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3.5 5.5h17l-6.5 7.6v5.6l-4 2.3v-7.9L3.5 5.5z" />
    </svg>
  );
}

function GroupGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-label="קבוצה"
      className="shrink-0 text-[var(--color-fg-subtle)]"
    >
      <path d="M17 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2" />
      <circle cx="10" cy="7" r="4" />
      <path d="M21 21v-2a4 4 0 0 0-3-3.87M17 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function SmileGlyph() {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 14.5a4.5 4.5 0 0 0 7 0" />
      <path d="M9 9.5h.01M15 9.5h.01" />
    </svg>
  );
}

function ImageGlyph() {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <circle cx="8.5" cy="9.5" r="1.6" />
      <path d="m3.5 17 4.8-4.6a2 2 0 0 1 2.7 0L16 17" />
    </svg>
  );
}

function ClipGlyph() {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M21 11.5 12.5 20a5 5 0 0 1-7.1-7.1l8.5-8.5a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-2.8-2.8l7.8-7.8" />
    </svg>
  );
}

function MicGlyph() {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="2.5" width="6" height="11.5" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3.5" />
    </svg>
  );
}

function PersonGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function CheckCircleGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12 2.5 2.5 4.5-5" />
    </svg>
  );
}
