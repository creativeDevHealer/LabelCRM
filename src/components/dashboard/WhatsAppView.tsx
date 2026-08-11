"use client";

/**
 * WhatsApp inbox — conversation list + thread + reply box.
 *
 * Replaces the pre-backend scaffold. Reads the conversations the WAHA webhook
 * persists (whatsapp_chats / whatsapp_messages) and replies through the same
 * provider the broadcast worker uses, so a reply and a campaign normalise
 * numbers identically.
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
 */

import * as React from "react";

import {
  listChatsAction,
  loadThreadAction,
  sendWhatsAppReplyAction,
  importWhatsAppHistoryAction,
} from "@/app/dashboard/whatsapp/actions";
// Types come from the DAL, not from the "use server" module — see the note
// there. `import type` is fully erased, so this pulls no server code into the
// client bundle.
import type { WhatsAppChat, WhatsAppMessage } from "@/lib/db/whatsapp";
import { WahaConnectPanel } from "@/components/dashboard/WahaConnectPanel";
import { wahaStatusAction } from "@/app/dashboard/integrations/waha-actions";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { Skeleton } from "@/components/ui/Skeleton";

const LIST_POLL_MS = 5000;
const THREAD_POLL_MS = 10000;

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
 * Order: the name WhatsApp gave us, then a REAL phone, and only then a
 * generic label — never the raw identifier.
 */
function chatTitle(chat: WhatsAppChat): string {
  return chat.displayName?.trim() || chat.phone?.trim() || "שיחה ללא שם";
}

export function WhatsAppView() {
  const [connected, setConnected] = React.useState<boolean | null>(null);
  const [chats, setChats] = React.useState<WhatsAppChat[] | null>(null);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [thread, setThread] = React.useState<WhatsAppMessage[]>([]);
  const [activeChat, setActiveChat] = React.useState<WhatsAppChat | null>(null);
  const [draft, setDraft] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const bottomRef = React.useRef<HTMLDivElement | null>(null);

  /* ---------------------------- data loading ---------------------------- */

  const refreshChats = React.useCallback(async () => {
    try {
      setChats(await listChatsAction());
    } catch {
      /* transient — the poll retries */
    }
  }, []);

  const refreshThread = React.useCallback(async (id: string) => {
    try {
      const res = await loadThreadAction(id);
      setActiveChat(res.chat);
      setThread(res.messages);
    } catch {
      /* transient */
    }
  }, []);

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

  React.useEffect(() => {
    if (!connected) return;
    const t = setInterval(() => void refreshChats(), LIST_POLL_MS);
    return () => clearInterval(t);
  }, [connected, refreshChats]);

  React.useEffect(() => {
    if (!activeId) return;
    void refreshThread(activeId);
    const t = setInterval(() => void refreshThread(activeId), THREAD_POLL_MS);
    return () => clearInterval(t);
  }, [activeId, refreshThread]);

  // Keep the newest message in view as the thread grows.
  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [thread.length, activeId]);

  /* ------------------------------- actions ------------------------------ */

  async function importHistory() {
    if (importing) return;
    setImporting(true);
    setError(null);
    setNotice(null);
    const res = await importWhatsAppHistoryAction();
    setImporting(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    // Report the honest outcome. "0 new" is a real answer — everything was
    // already imported — and is more useful than a silent success.
    setNotice(
      res.messages
        ? `יובאו ${res.messages} הודעות מ-${res.chats} שיחות`
        : "אין הודעות חדשות לייבוא",
    );
    await refreshChats();
    if (activeId) await refreshThread(activeId);
  }

  async function send() {
    if (!activeId || !draft.trim() || sending) return;
    setSending(true);
    setError(null);
    const body = draft.trim();
    // Clear optimistically so typing feels instant; restored on failure.
    setDraft("");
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

  /* -------------------------------- views ------------------------------- */

  // `connected` is null until the status call resolves. That is NOT the same as
  // connected — rendering the inbox during it showed a full conversation UI to
  // someone who has never paired a number, and showed it permanently whenever
  // the status call failed.
  if (connected === null) {
    return (
      <div dir="rtl" className="mx-auto max-w-[560px] px-6 py-10">
        <div className="flex items-center justify-center gap-3 rounded-3xl border border-[var(--color-border-soft)] bg-white p-10">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--color-border)] border-t-[var(--color-primary)]" />
          <span className="text-[14px] text-[var(--color-fg-muted)]">
            בודק את חיבור ה-WhatsApp…
          </span>
        </div>
      </div>
    );
  }

  if (!connected) {
    return (
      <div dir="rtl" className="mx-auto max-w-[560px] px-6 py-10">
        <div className="rounded-3xl border border-[var(--color-border-soft)] bg-white p-6">
          <WahaConnectPanel heading="חיבור WhatsApp" />
          <p className="mt-4 text-right text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
            לאחר החיבור, כל השיחות הנכנסות יופיעו כאן — וכל חברי הצוות יראו את
            אותה תיבה.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div dir="rtl" className="min-h-full bg-[var(--color-bg-soft)]/40">
      <div className="mx-auto max-w-[1200px] px-6 py-8 sm:px-10">
        <h1 className="mb-6 text-right text-[26px] font-bold text-[var(--color-fg)]">
          WhatsApp
        </h1>

        <div className="flex h-[calc(100dvh-220px)] min-h-[420px] gap-4">
          {/* Conversation list — RTL start (visual right) */}
          <aside className="flex w-[300px] shrink-0 flex-col overflow-hidden rounded-2xl border border-[var(--color-border-soft)] bg-white">
            <header className="flex items-center justify-between gap-2 border-b border-[var(--color-border-soft)] px-4 py-3">
              <h2 className="text-right text-[14px] font-bold text-[var(--color-fg)]">
                שיחות
              </h2>
              {/* History is imported automatically on first connect. This is
                  the manual path — after a reconnect, or when the phone had
                  not finished syncing its own history at pairing time. */}
              <button
                type="button"
                onClick={() => void importHistory()}
                disabled={importing}
                title="ייבוא שיחות קיימות מהטלפון"
                className="shrink-0 rounded-lg px-2 py-1 text-[12px] font-medium text-[var(--color-primary-accessible)] transition-colors hover:bg-[var(--color-primary-bg)] disabled:opacity-60"
              >
                {importing ? "מייבא…" : "ייבוא היסטוריה"}
              </button>
            </header>
            {/* Import feedback lives in the SIDEBAR, next to the button that
                triggers it — the thread pane's error line only renders once a
                conversation is open, so a result shown there would be
                invisible in exactly the empty-inbox case this feature is for. */}
            {notice && (
              <p className="border-b border-[var(--color-border-soft)] bg-[var(--color-primary-bg)] px-4 py-2 text-right text-[12px] text-[var(--color-primary-accessible)]">
                {notice}
              </p>
            )}
            {error && !activeId && (
              <p
                role="alert"
                className="border-b border-[var(--color-border-soft)] px-4 py-2 text-right text-[12px] text-[var(--color-error)]"
              >
                {error}
              </p>
            )}
            <div className="scrollbar-modern flex-1 overflow-y-auto">
              {chats === null && (
                <div className="space-y-2 p-3">
                  {[0, 1, 2, 3].map((i) => (
                    <Skeleton key={i} className="h-14 w-full rounded-xl" />
                  ))}
                </div>
              )}
              {chats?.length === 0 && (
                <p className="p-4 text-right text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
                  אין שיחות עדיין. הודעות נכנסות למספר המחובר יופיעו כאן.
                </p>
              )}
              {chats?.map((c) => {
                const active = c.id === activeId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setActiveId(c.id)}
                    aria-current={active ? "true" : undefined}
                    className={`flex w-full items-start gap-3 border-b border-[var(--color-border-soft)] px-4 py-3 text-right transition-colors ${
                      active
                        ? "bg-[var(--color-primary-bg)]"
                        : "hover:bg-[var(--color-bg-soft)]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13.5px] font-semibold text-[var(--color-fg)]">
                          {/* A `@lid` conversation has no phone, and its raw id
                              is a meaningless 14-digit number — falling back to
                              it made every such chat look like a wrong phone
                              number. Prefer the WhatsApp display name. */}
                          {chatTitle(c)}
                        </span>
                        {c.lastMessageAt && (
                          <span className="shrink-0 text-[11px] text-[var(--color-fg-subtle)]">
                            {fmtTime(c.lastMessageAt)}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-[12.5px] text-[var(--color-fg-muted)]">
                        {c.lastMessageText || "—"}
                      </p>
                    </div>
                    {c.unreadCount > 0 && (
                      <span
                        aria-label={`${c.unreadCount} הודעות שלא נקראו`}
                        className="mt-1 grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-[#25D366] px-1.5 text-[11px] font-bold text-white"
                      >
                        {c.unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Thread — RTL end (visual left) */}
          <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[var(--color-border-soft)] bg-white">
            {!activeId ? (
              <div className="grid flex-1 place-items-center p-6 text-center">
                <p className="text-[13.5px] text-[var(--color-fg-muted)]">
                  בחרו שיחה מהרשימה כדי לקרוא ולהשיב.
                </p>
              </div>
            ) : (
              <>
                <header className="border-b border-[var(--color-border-soft)] px-5 py-3">
                  <h3 className="text-right text-[14px] font-bold text-[var(--color-fg)]">
                    {activeChat ? chatTitle(activeChat) : "שיחה"}
                  </h3>
                  {activeChat?.phone && (
                    <p
                      dir="ltr"
                      className="text-right text-[11.5px] text-[var(--color-fg-muted)]"
                    >
                      {activeChat.phone}
                    </p>
                  )}
                </header>

                <div className="scrollbar-modern flex-1 space-y-2 overflow-y-auto bg-[var(--color-bg-soft)] p-4">
                  {thread.map((m) => {
                    const out = m.direction === "out";
                    return (
                      <div
                        key={m.id}
                        className={`flex ${out ? "justify-start" : "justify-end"}`}
                      >
                        <div
                          className={`max-w-[75%] rounded-2xl px-3.5 py-2 text-[13.5px] leading-relaxed ${
                            out
                              ? "bg-[#DCF8C6] text-[var(--color-fg)]"
                              : "bg-white text-[var(--color-fg)] shadow-[0_1px_2px_rgba(15,17,21,0.08)]"
                          }`}
                        >
                          {m.body ? (
                            <span className="whitespace-pre-wrap break-words">
                              {m.body}
                            </span>
                          ) : (
                            <span className="text-[var(--color-fg-muted)]">
                              [{m.messageType}]
                            </span>
                          )}
                          <span className="mt-1 flex items-center justify-end gap-1 text-[10.5px] text-[var(--color-fg-subtle)]">
                            {fmtTime(m.sentAt)}
                            {out && <AckMark ack={m.ack} />}
                          </span>
                        </div>
                      </div>
                    );
                  })}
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

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send();
                  }}
                  className="flex items-center gap-3 border-t border-[var(--color-border-soft)] px-4 py-3"
                >
                  <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="כתבו הודעה…"
                    aria-label="הודעה"
                    className="min-w-0 flex-1 rounded-full border border-[var(--color-border-soft)] bg-white px-4 py-2 text-[14px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]"
                  />
                  <button
                    type="submit"
                    disabled={sending || !draft.trim()}
                    className="relative h-10 shrink-0 rounded-full bg-[var(--color-primary)] px-5 text-[13.5px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <span className={sending ? "invisible" : ""}>שליחה</span>
                    <ButtonSpinner loading={sending} />
                  </button>
                </form>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
