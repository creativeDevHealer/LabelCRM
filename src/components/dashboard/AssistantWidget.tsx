"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { AssistantChat } from "@/components/dashboard/assistant/AssistantChat";
import {
  loadAssistantHistoryAction,
  type ChatTurn,
} from "@/app/dashboard/assistant/actions";
import { AI_WIDGET_TOOLTIP } from "@/lib/walkthrough/tours";

/**
 * Floating AI assistant — Dev Corrections §36, §37.
 *
 * §36: bottom-LEFT corner, present throughout the app except the dedicated
 * assistant page, and it must "open a real chat panel rather than only
 * redirecting the user to another page".
 *
 * §37 adds: stays visible across the main screens, opens above the current
 * one, keeps the user in their working context, and is closable.
 *
 * That last requirement is why this renders `AssistantChat` in a panel rather
 * than linking to /dashboard/assistant. Navigating away is precisely the thing
 * §37 says not to do — the point is to ask a question without losing the
 * contact you had open.
 *
 * Bottom-left is worth a note in an RTL product: the sidebar is on the RIGHT,
 * so the left corner is the free one, and the widget does not sit on top of
 * navigation. That is the same physical corner an LTR product would use for
 * the opposite reason.
 *
 * QA 31/08 §1 — the Negishot accessibility toolbar claims the SAME corner
 * (see AccessibilityWidgetPosition), so the two buttons were pinned to the
 * same pixel. They are stacked vertically now rather than moved apart:
 *
 *   bottom  20px .. 72px   accessibility toolbar (the corner itself)
 *   bottom  92px .. 148px  this button
 *   bottom 164px ..        this panel / first-use tooltip, opening upward
 *
 * The accessibility toolbar keeps the corner deliberately. It is a compliance
 * surface that must stay reachable at all times, and anchoring the assistant
 * ABOVE it means the chat panel — which opens upward from 164px — can never
 * cover it. The reverse arrangement looked tidier and failed exactly there.
 *
 * The offsets are absolute rather than derived because the toolbar lives in a
 * closed-to-us vendor shadow root: we cannot measure its height, so we reserve
 * 72px of clearance for a control that renders at roughly 50-60px.
 *
 * History is shared with the full page: both read and write the same
 * server-side conversation, so a question asked in the widget is still there
 * when the user opens the full assistant.
 */

/** §37 — the first-use tooltip is shown once per browser. A per-device
 *  nicety, not account state, so localStorage is the right home for it: it
 *  costs nothing if it is lost and never needs to reach the server. */
const TOOLTIP_KEY = "label:assistant-widget-tooltip-seen";

/** Routes that already ARE the assistant. §36/§37: the widget must not appear
 *  on the dedicated page. */
const HIDDEN_ON = ["/dashboard/assistant"];

export function AssistantWidget({ firstName }: { firstName: string }) {
  const pathname = usePathname() ?? "";
  const [open, setOpen] = React.useState(false);
  const [history, setHistory] = React.useState<ChatTurn[] | null>(null);
  const [showTooltip, setShowTooltip] = React.useState(false);
  const panelRef = React.useRef<HTMLDivElement>(null);

  const hidden = HIDDEN_ON.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );

  // First-use tooltip. Delayed so it does not compete with the walkthrough or
  // with the page still painting; suppressed entirely once seen, and never
  // shown on a route where the widget itself is hidden.
  React.useEffect(() => {
    if (hidden) return;
    let seen = true;
    try {
      seen = window.localStorage.getItem(TOOLTIP_KEY) === "1";
    } catch {
      // Private mode / blocked storage — treat as seen rather than nagging on
      // every page load.
    }
    if (seen) return;
    const t = window.setTimeout(() => setShowTooltip(true), 2500);
    return () => window.clearTimeout(t);
  }, [hidden]);

  const dismissTooltip = React.useCallback(() => {
    setShowTooltip(false);
    try {
      window.localStorage.setItem(TOOLTIP_KEY, "1");
    } catch {
      // Non-fatal: the worst case is seeing it again next session.
    }
  }, []);

  // Load the shared conversation the first time the panel opens, not on mount
  // — most page views never open the widget, and this is a round-trip.
  React.useEffect(() => {
    if (!open || history !== null) return;
    let cancelled = false;
    void (async () => {
      try {
        const turns = await loadAssistantHistoryAction();
        if (!cancelled) setHistory(turns);
      } catch {
        if (!cancelled) setHistory([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, history]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // Close when the route changes: the panel is anchored to "where I am", and
  // §37's "keep the user in the current working context" cuts both ways.
  React.useEffect(() => {
    setOpen(false);
  }, [pathname]);

  if (hidden) return null;

  return (
    <>
      {open && (
        <div
          dir="rtl"
          role="dialog"
          aria-modal="false"
          aria-label="העוזר האישי"
          ref={panelRef}
          className="dialog-anim-card fixed bottom-[164px] left-5 z-[190] flex h-[min(620px,calc(100dvh-212px))] w-[min(420px,calc(100vw-40px))] flex-col overflow-hidden rounded-3xl bg-white shadow-[0_24px_70px_rgba(15,17,21,0.28)] ring-1 ring-[var(--color-border-soft)]"
        >
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--color-border-soft)] px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <SparkleGlyph />
              <span className="truncate text-[14px] font-bold text-[var(--color-fg)]">
                העוזר האישי
              </span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="סגירת העוזר האישי"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </header>

          <div className="flex min-h-0 flex-1 flex-col bg-[#FAFAFD] p-3">
            {history === null ? (
              <div className="grid flex-1 place-items-center text-[13px] text-[var(--color-fg-muted)]">
                טוען שיחה…
              </div>
            ) : (
              <AssistantChat
                firstName={firstName}
                initialHistory={history}
                compact
              />
            )}
          </div>
        </div>
      )}

      {/* §37 first-use tooltip, anchored to the button it explains. */}
      {showTooltip && !open && (
        <div
          dir="rtl"
          className="fixed bottom-[164px] left-5 z-[190] w-[min(280px,calc(100vw-40px))] rounded-2xl bg-[var(--color-fg)] px-4 py-3 text-[13px] font-medium leading-relaxed text-white shadow-[0_14px_40px_rgba(15,17,21,0.32)]"
        >
          <div className="flex items-start gap-2">
            <span className="flex-1">{AI_WIDGET_TOOLTIP}</span>
            <button
              type="button"
              onClick={dismissTooltip}
              aria-label="סגירת ההסבר"
              className="-mt-0.5 shrink-0 text-white/70 transition-colors hover:text-white"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          dismissTooltip();
          setOpen((v) => !v);
        }}
        aria-label={open ? "סגירת העוזר האישי" : "פתיחת העוזר האישי"}
        aria-expanded={open}
        className="fixed bottom-[92px] left-5 z-[195] grid h-14 w-14 place-items-center rounded-full bg-[var(--color-primary)] text-white shadow-[0_10px_30px_rgba(140,120,255,0.45)] transition-transform hover:scale-105 active:scale-95"
      >
        {open ? (
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        ) : (
          <SparkleGlyph size={24} tone="light" />
        )}
      </button>
    </>
  );
}

function SparkleGlyph({
  size = 18,
  tone = "brand",
}: {
  size?: number;
  tone?: "brand" | "light";
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={tone === "light" ? "currentColor" : "var(--color-primary)"}
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z" />
      <path d="M18 15l.8 2L21 17.8l-2.2.8L18 21l-.8-2.4-2.2-.8 2.2-.8z" />
    </svg>
  );
}
