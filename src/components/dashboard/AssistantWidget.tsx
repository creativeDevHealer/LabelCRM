"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { AssistantChat } from "@/components/dashboard/assistant/AssistantChat";
import { AiOrb } from "@/components/dashboard/assistant/AiOrb";
import {
  loadAssistantHistoryAction,
  type ChatTurn,
} from "@/app/dashboard/assistant/actions";
import { AI_WIDGET_TOOLTIP } from "@/lib/walkthrough/tours";

/**
 * Floating AI assistant — Dev Corrections §36, §37; Spec 8 §4.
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
 * Spec 8 §4.1/§4.2 — the button is the assistant's own orb (`AiOrb`, the same
 * mark as the chat's empty state) rather than a generic sparkle, and carries a
 * visible "העוזר האישי" tag so it does not read as a support bubble.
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
 *   bottom  92px .. 148px  this button (the tag sits to its right)
 *   bottom 164px ..        this panel / first-use tooltip, opening upward
 *
 * Spec 8 §22 — every offset above (and the left edge) is measured from the
 * safe area: each adds env(safe-area-inset-bottom / -left), exactly as the
 * toolbar override does, so the stack survives the home indicator and the
 * landscape notch intact. env() is 0 off iOS, so nothing moves there.
 *
 * On phones (< sm) the panel is a near-full-screen sheet instead (Spec 8 §4):
 * edge to edge, from the top safe area down to 84px — still clear of the
 * toolbar's 72px, so the sheet can never cover it. The toolbar is a compliance
 * surface that must stay reachable, and it renders above our z-index, so a
 * sheet reaching the bottom edge would put it on top of the composer's send
 * button instead. The launcher hides while the sheet is open (it would sit on
 * the sheet's content); the sheet's own header closes it.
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

/**
 * Spec 8 — contract with the walkthrough: it sets
 * `<html data-onboarding-overlay="1">` while the welcome popup or a tour is
 * open. The first-use tooltip waits for that to clear instead of stacking a
 * third layer of guidance on top of it. Read through an external store so a
 * change re-renders without polling.
 */
function subscribeOnboardingOverlay(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-onboarding-overlay"],
  });
  return () => observer.disconnect();
}
const onboardingOverlaySnapshot = () =>
  document.documentElement.dataset.onboardingOverlay === "1";
const onboardingOverlayServerSnapshot = () => false;

export function AssistantWidget({ firstName }: { firstName: string }) {
  const pathname = usePathname() ?? "";
  const [open, setOpen] = React.useState(false);
  const [history, setHistory] = React.useState<ChatTurn[] | null>(null);
  const [showTooltip, setShowTooltip] = React.useState(false);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const onboardingOverlay = React.useSyncExternalStore(
    subscribeOnboardingOverlay,
    onboardingOverlaySnapshot,
    onboardingOverlayServerSnapshot,
  );

  const hidden = HIDDEN_ON.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );

  // First-use tooltip. Delayed so it does not compete with the page still
  // painting; suppressed entirely once seen, never shown on a route where the
  // widget itself is hidden, and held back while the walkthrough is up — the
  // delay restarts once it closes.
  React.useEffect(() => {
    if (hidden || onboardingOverlay) return;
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
  }, [hidden, onboardingOverlay]);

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
          className="dialog-anim-card fixed bottom-[calc(84px+env(safe-area-inset-bottom))] left-2 right-2 top-[max(12px,env(safe-area-inset-top))] z-[190] flex flex-col overflow-hidden rounded-3xl bg-white shadow-[0_24px_70px_rgba(15,17,21,0.28)] ring-1 ring-[var(--color-border-soft)] panel:bottom-[calc(164px+env(safe-area-inset-bottom))] panel:left-[calc(1.25rem+env(safe-area-inset-left))] panel:right-auto panel:top-auto panel:h-[min(620px,calc(100dvh-212px-env(safe-area-inset-bottom)))] panel:w-[min(420px,calc(100vw-40px))]"
        >
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--color-border-soft)] px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <AiOrb size={22} />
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
              <CloseGlyph size={18} />
            </button>
          </header>

          <div className="flex min-h-0 flex-1 flex-col bg-[#FAFAFD] p-2 panel:p-3">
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
      {showTooltip && !open && !onboardingOverlay && (
        <div
          dir="rtl"
          className="fixed bottom-[calc(164px+env(safe-area-inset-bottom))] left-[calc(1.25rem+env(safe-area-inset-left))] z-[190] w-[min(280px,calc(100vw-40px))] rounded-2xl bg-[var(--color-fg)] px-4 py-3 text-[13px] font-medium leading-relaxed text-white shadow-[0_14px_40px_rgba(15,17,21,0.32)]"
        >
          <div className="flex items-start gap-2">
            <span className="flex-1">{AI_WIDGET_TOOLTIP}</span>
            <button
              type="button"
              onClick={dismissTooltip}
              aria-label="סגירת ההסבר"
              className="-mt-0.5 shrink-0 text-white/70 transition-colors hover:text-white"
            >
              <CloseGlyph size={14} strokeWidth={2.4} />
            </button>
          </div>
        </div>
      )}

      {/* One button for the orb AND its tag, so both open the assistant with
          a single tab stop. `dir="ltr"` pins the orb as the first (leftmost)
          item — it must stay exactly above the accessibility toolbar — with
          the tag flowing to its right. The wrapper ignores the pointer so the
          strip between the two stays click-through to the page. */}
      <button
        type="button"
        dir="ltr"
        onClick={() => {
          dismissTooltip();
          setOpen((v) => !v);
        }}
        aria-label={open ? "סגירת העוזר האישי" : "פתיחת העוזר האישי"}
        aria-expanded={open}
        className={[
          "group pointer-events-none fixed bottom-[calc(92px+env(safe-area-inset-bottom))] left-[calc(1.25rem+env(safe-area-inset-left))] z-[195] flex items-center gap-2 outline-none",
          // `sheet` = the phone layout (narrow OR short, e.g. landscape).
          open ? "sheet:hidden" : "",
        ].join(" ")}
      >
        <span className="pointer-events-auto relative grid h-14 w-14 place-items-center rounded-full transition-transform group-hover:scale-105 group-active:scale-95 group-focus-visible:ring-2 group-focus-visible:ring-[var(--color-primary)] group-focus-visible:ring-offset-2">
          <AiOrb size={56} pulse={!open} />
          {open && (
            <span className="absolute inset-0 grid place-items-center text-[var(--color-fg)]">
              <CloseGlyph size={22} strokeWidth={2.2} />
            </span>
          )}
        </span>
        {/* §4.2 — hidden while the panel is open: its header already says
            what it is. */}
        {!open && (
          <span
            dir="rtl"
            className="pointer-events-auto inline-flex h-7 items-center whitespace-nowrap rounded-full bg-white px-2.5 text-[12px] font-semibold text-[var(--color-fg)] shadow-[0_6px_18px_rgba(15,17,21,0.14)] ring-1 ring-[var(--color-border-soft)] transition-colors group-hover:bg-[var(--color-bg-soft)] sm:h-8 sm:px-3 sm:text-[12.5px]"
          >
            העוזר האישי
          </span>
        )}
      </button>
    </>
  );
}

function CloseGlyph({
  size,
  strokeWidth = 2,
}: {
  size: number;
  strokeWidth?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}
