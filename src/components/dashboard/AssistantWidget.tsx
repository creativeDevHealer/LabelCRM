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
 *   bottom  92px .. 148px  this button's orb (its tag sits above it, to ~188px)
 *   bottom 164px ..        this panel (opens when the tag is hidden); the
 *                          first-use tooltip starts at 200px, above the tag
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
 *
 * The launcher is draggable. Everything above describes its HOME spot; a drag
 * moves it by a translate offset from there, kept inside the viewport and
 * remembered per device. Once moved, the desktop panel is placed next to the
 * orb in JS (above it, or below when that side has more room) instead of at
 * the fixed home position. The phone sheet ignores the position — it is
 * full-screen either way.
 */

/** §37 — the first-use tooltip is shown once per browser. A per-device
 *  nicety, not account state, so localStorage is the right home for it: it
 *  costs nothing if it is lost and never needs to reach the server. */
const TOOLTIP_KEY = "label:assistant-widget-tooltip-seen";

/** Where the user dragged the launcher — an offset from its home spot. Same
 *  reasoning as the tooltip flag: per-device, cheap to lose. */
const POSITION_KEY = "label:assistant-widget-offset";

/** Pointer travel below this is still a click, not a drag. */
const DRAG_THRESHOLD = 6;

/** Gap kept between the launcher and the viewport edge. */
const VIEWPORT_MARGIN = 8;

/** Same media query as the `panel` variant in globals.css. */
const PANEL_QUERY = "(min-width: 40rem) and (min-height: 35rem)";

type Offset = { x: number; y: number };
type Box = { left: number; top: number; width: number; height: number };

/** Keeps the launcher (at `home` + offset) fully inside the viewport. */
function clampOffset(o: Offset, home: Box): Offset {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  return {
    x: Math.min(
      Math.max(o.x, VIEWPORT_MARGIN - home.left),
      vw - VIEWPORT_MARGIN - home.left - home.width,
    ),
    y: Math.min(
      Math.max(o.y, VIEWPORT_MARGIN - home.top),
      vh - VIEWPORT_MARGIN - home.top - home.height,
    ),
  };
}

/** The launcher's un-dragged box, from its current rect and offset. */
function homeBox(el: HTMLElement, offset: Offset): Box {
  const r = el.getBoundingClientRect();
  return {
    left: r.left - offset.x,
    top: r.top - offset.y,
    width: r.width,
    height: r.height,
  };
}

/**
 * Desktop panel placement for a moved launcher. Mirrors the home layout's
 * numbers — 420×620 max, 16px between orb and panel — but opens on whichever
 * side of the orb has more room, and lines up with the orb's nearer edge.
 */
function placePanel(orb: DOMRect): React.CSSProperties {
  const GAP = 16;
  const EDGE = 16;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(420, vw - 40);
  const roomAbove = orb.top - GAP - EDGE;
  const roomBelow = vh - orb.bottom - GAP - EDGE;
  const openAbove = roomAbove >= 620 || roomAbove >= roomBelow;
  const height = Math.min(620, openAbove ? roomAbove : roomBelow);
  const preferredLeft =
    orb.left + orb.width / 2 > vw / 2 ? orb.right - width : orb.left;
  return {
    left: Math.min(Math.max(preferredLeft, EDGE), vw - EDGE - width),
    top: openAbove ? orb.top - GAP - height : orb.bottom + GAP,
    right: "auto",
    bottom: "auto",
    width,
    height,
  };
}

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
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const orbRef = React.useRef<HTMLSpanElement>(null);
  const [offset, setOffset] = React.useState<Offset>({ x: 0, y: 0 });
  // Hidden until the saved position is applied, so a moved launcher does not
  // paint at home first and then jump.
  const [positioned, setPositioned] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const [panelStyle, setPanelStyle] =
    React.useState<React.CSSProperties | null>(null);
  /** When the last drag ended — the click that follows it must not toggle. */
  const dragEndedAt = React.useRef(0);
  const moved = offset.x !== 0 || offset.y !== 0;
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

  // Apply the saved position before the launcher's first paint. Keyed on
  // `hidden` because the launcher only exists once we are off the assistant
  // page; `offset` is still zero here, so the measured rect IS the home box.
  React.useLayoutEffect(() => {
    if (hidden || positioned) return;
    let saved: Offset = { x: 0, y: 0 };
    try {
      const raw = window.localStorage.getItem(POSITION_KEY);
      const parsed = raw ? (JSON.parse(raw) as Partial<Offset>) : null;
      if (Number.isFinite(parsed?.x) && Number.isFinite(parsed?.y)) {
        saved = { x: parsed!.x!, y: parsed!.y! };
      }
    } catch {
      // Blocked or corrupt storage — start from home.
    }
    const el = buttonRef.current;
    setOffset(el ? clampOffset(saved, homeBox(el, { x: 0, y: 0 })) : saved);
    setPositioned(true);
  }, [hidden, positioned]);

  // A smaller window must not strand the launcher off-screen.
  React.useEffect(() => {
    if (hidden) return;
    const onResize = () => {
      const el = buttonRef.current;
      if (!el) return;
      setOffset((prev) => {
        const next = clampOffset(prev, homeBox(el, prev));
        return next.x === prev.x && next.y === prev.y ? prev : next;
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [hidden]);

  // A moved launcher takes the desktop panel with it. Unmoved, the CSS home
  // position (with its safe-area maths) stays in charge.
  React.useLayoutEffect(() => {
    if (!open || !moved) {
      setPanelStyle(null);
      return;
    }
    const place = () => {
      const orb = orbRef.current;
      setPanelStyle(
        orb && window.matchMedia(PANEL_QUERY).matches
          ? placePanel(orb.getBoundingClientRect())
          : null,
      );
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, moved, offset]);

  const startDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const el = buttonRef.current;
    if (e.button !== 0 || !el) return;
    const start = offset;
    const home = homeBox(el, start);
    const startX = e.clientX;
    const startY = e.clientY;
    const id = e.pointerId;
    let last: Offset | null = null;

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!last) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        setDragging(true);
        dismissTooltip();
      }
      last = clampOffset({ x: start.x + dx, y: start.y + dy }, home);
      setOffset(last);
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (!last) return;
      dragEndedAt.current = performance.now();
      setDragging(false);
      try {
        window.localStorage.setItem(POSITION_KEY, JSON.stringify(last));
      } catch {
        // Non-fatal: the launcher just starts from home next session.
      }
    };
    // Window listeners rather than pointer capture: the button itself is
    // pointer-events:none (only the orb and tag take the pointer).
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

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
          style={panelStyle ?? undefined}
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

      {/* §37 first-use tooltip, anchored to the button it explains — at its
          home spot, so not once it has been moved (a drag dismisses it). */}
      {showTooltip && !open && !onboardingOverlay && !moved && (
        <div
          dir="rtl"
          className="fixed bottom-[calc(200px+env(safe-area-inset-bottom))] left-[calc(1.25rem+env(safe-area-inset-left))] z-[190] w-[min(280px,calc(100vw-40px))] rounded-2xl bg-[var(--color-fg)] px-4 py-3 text-[13px] font-medium leading-relaxed text-white shadow-[0_14px_40px_rgba(15,17,21,0.32)]"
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
          a single tab stop. The tag sits ABOVE the orb (client, 2026-10-22):
          a column anchored at the bottom, so the orb keeps its exact spot
          above the accessibility toolbar and the tag rises over it; the
          first-use tooltip above is raised to clear the tag. The wrapper ignores the pointer so the
          strip between the two stays click-through to the page.
          Dragging either part moves the whole launcher (touch-none so a
          finger drag moves it instead of scrolling the page). */}
      <button
        ref={buttonRef}
        type="button"
        dir="ltr"
        onPointerDown={startDrag}
        onClick={() => {
          // The click that ends a drag is not a request to open.
          if (performance.now() - dragEndedAt.current < 400) return;
          dismissTooltip();
          setOpen((v) => !v);
        }}
        aria-label={open ? "סגירת העוזר האישי" : "פתיחת העוזר האישי"}
        aria-expanded={open}
        style={
          moved
            ? { transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }
            : undefined
        }
        className={[
          "group pointer-events-none fixed bottom-[calc(92px+env(safe-area-inset-bottom))] left-[calc(1.25rem+env(safe-area-inset-left))] z-[195] flex select-none flex-col-reverse items-center gap-1.5 outline-none",
          // `sheet` = the phone layout (narrow OR short, e.g. landscape).
          open ? "sheet:hidden" : "",
          positioned ? "" : "invisible",
          dragging ? "cursor-grabbing" : "",
        ].join(" ")}
      >
        <span
          ref={orbRef}
          className="pointer-events-auto relative grid h-14 w-14 touch-none place-items-center rounded-full transition-transform group-hover:scale-105 group-active:scale-95 group-focus-visible:ring-2 group-focus-visible:ring-[var(--color-primary)] group-focus-visible:ring-offset-2"
        >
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
            className="pointer-events-auto inline-flex h-7 touch-none items-center whitespace-nowrap rounded-full bg-white px-2.5 text-[12px] font-semibold text-[var(--color-fg)] shadow-[0_6px_18px_rgba(15,17,21,0.14)] ring-1 ring-[var(--color-border-soft)] transition-colors group-hover:bg-[var(--color-bg-soft)] sm:h-8 sm:px-3 sm:text-[12.5px]"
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
