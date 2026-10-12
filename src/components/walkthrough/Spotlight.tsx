"use client";

import * as React from "react";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { useIsBelowLg } from "@/components/walkthrough/hooks";
import {
  DISABLE_CONFIRM,
  TOUR_BUTTONS,
  progressLabel,
  type TourStep,
} from "@/lib/walkthrough/tours";
import {
  EDGE,
  holeBlockers,
  padRect,
  placeFloating,
  placeSheet,
  type Rect,
  type SheetPlan,
} from "@/lib/walkthrough/placement";
import {
  LIVE_REGION_SELECTOR,
  OPENED_UI_SELECTOR,
  isOpenedLayer,
  isVisibleBox,
  resolveTarget,
  targetIds,
} from "@/lib/walkthrough/targets";

/**
 * Spotlight + tooltip walkthrough renderer — Dev Corrections §18, reworked
 * for Spec 8 §1.
 *
 * The dim is painted by the highlight ring's `box-shadow: 0 0 0 9999px`, and
 * four transparent blockers cover everything OUTSIDE the ring. The ring itself
 * is a real hole (Spec 8 §1.2): the user may tap the highlighted element — the
 * old version put a click-to-skip box there, so doing what the copy invited
 * ended the tour for good. Taps outside the hole do nothing; leaving is דלג or
 * Esc only. When a tap on the element opens something (a dialog, a menu,
 * another page — all of which render under this overlay), the host collapses
 * the tour into the "המשך הדרכה" chip; a toast, live region or tooltip does
 * not count (lib/walkthrough/targets). Progress never depends on it.
 *
 * Layout (Spec 8 §1.4, math in lib/walkthrough/placement):
 *   ≥ lg  a floating card beside the target, measured, never on top of it
 *   < lg  a docked sheet — bottom, or top when the target is low — with the
 *         target scrolled into the space the sheet leaves free
 *
 * A missing anchor is waited for briefly (rows load, the mobile drawer the
 * host just opened slides in), then the step shows unanchored: a centred
 * card on desktop, the same bottom sheet on phones. Targets are conditional —
 * `nav-integrations` is hidden for a role without access, the documents send
 * action needs a document — and a tour that silently dies on such a user is
 * worse than one without the arrow.
 */

// QA 29-09 §5 — widened with the larger desktop text so steps stay 2–3 lines.
const CARD_W = 400;
/** How long a missing anchor is waited for before the unanchored layout. */
const LOCATE_MS = 500;
/** A late anchor (data-driven content) still takes over up to this point. */
const LATE_MS = 3000;
/** Per-frame tracking after a step starts: covers the drawer's slide-in. */
const SETTLE_MS = 600;
/** After a tap on the highlighted element, how long to watch for UI it opens. */
const INTERACT_WATCH_MS = 1000;
const DIM = "rgba(15,17,21,0.55)";
/** Phones: a target that grows or shrinks by more than this after its sheet
 *  was placed (a QR code appearing) gets the sheet re-planned. */
const REPLAN_PX = 8;
/** Separator for the effect key built from a step's anchor list. */
const ID_SEP = "|";

/** First VISIBLE match, anchors tried in order (lib/walkthrough/targets).
 *  The sidebar renders twice below lg (a display:none desktop column and the
 *  drawer), and the calendar's Google connect lives in the desktop rail and a
 *  phone-only strip — the first match in the DOM is often not the one shown. */
function findTarget(ids: readonly string[]): HTMLElement | null {
  return resolveTarget(
    ids,
    (id) => document.querySelectorAll<HTMLElement>(`[data-tour="${id}"]`),
    (el) => {
      const r = el.getBoundingClientRect();
      return isVisibleBox({
        width: r.width,
        height: r.height,
        rendered:
          typeof el.checkVisibility === "function"
            ? el.checkVisibility({
                opacityProperty: true,
                visibilityProperty: true,
              })
            : undefined,
      });
    },
  );
}

/** Spec 8 §1.2 — did this newly added node open UI the user will explore?
 *  Reads the DOM only; `isOpenedLayer` decides, so a toast, a live region, a
 *  tooltip or a pass-through wrapper never collapses the tour. Layout size
 *  (`offset*`) rather than the transformed box, so a dialog mid scale-in
 *  animation is not mistaken for a tiny one. */
function opensUi(node: HTMLElement): boolean {
  const layers = node.matches(OPENED_UI_SELECTOR) ? [node] : [];
  layers.push(...node.querySelectorAll<HTMLElement>(OPENED_UI_SELECTOR));
  return layers.some((el) => {
    const children = Array.from(el.children);
    return isOpenedLayer({
      role: el.getAttribute("role"),
      inLiveRegion: el.closest(LIVE_REGION_SELECTOR) !== null,
      onlyLiveChildren:
        children.length > 0 &&
        children.every((c) => c.matches(LIVE_REGION_SELECTOR)),
      pointerEvents: getComputedStyle(el).pointerEvents,
      width: el.offsetWidth,
      height: el.offsetHeight,
    });
  });
}

function scrollParent(el: HTMLElement): Element | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      p.scrollHeight > p.clientHeight
    ) {
      return p;
    }
  }
  return document.scrollingElement;
}

function sameRect(a: Rect | null, b: DOMRect): boolean {
  return (
    a !== null &&
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}

export function Spotlight({
  step,
  index,
  total,
  primaryLabel,
  onNext,
  onBack,
  onSkip,
  onDisable,
  onInteract,
}: {
  step: TourStep;
  index: number;
  total: number;
  /** "הבא", or the last step's CTA — from `primaryLabel()` in tours.ts. */
  primaryLabel: string;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
  /** Resolves false when the opt-out could not be saved. */
  onDisable: () => Promise<boolean>;
  /** The highlighted element was tapped and opened something. */
  onInteract: () => void;
}) {
  const isMobile = useIsBelowLg();
  const overlayRef = React.useRef<HTMLDivElement>(null);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const primaryRef = React.useRef<HTMLButtonElement>(null);
  const targetRef = React.useRef<HTMLElement | null>(null);
  const isMobileRef = React.useRef(isMobile);
  const onInteractRef = React.useRef(onInteract);
  const titleId = React.useId();

  const [rect, setRect] = React.useState<Rect | null>(null);
  const [located, setLocated] = React.useState(false);
  const [settled, setSettled] = React.useState(false);
  const [vp, setVp] = React.useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  const [wrapH, setWrapH] = React.useState(0);
  const [sheetSide, setSheetSide] = React.useState<SheetPlan["side"] | null>(
    null,
  );
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [disabling, setDisabling] = React.useState(false);
  const [disableFailed, setDisableFailed] = React.useState(false);

  React.useLayoutEffect(() => {
    isMobileRef.current = isMobile;
    onInteractRef.current = onInteract;
  });

  // A string key for the effect below: `step.target` may be a list, and a
  // fresh array each render must not restart the tracking.
  const anchor =
    step.placement !== "center" ? targetIds(step.target).join(ID_SEP) : "";

  // Find, scroll to and track the anchor for this step. Measured per frame
  // while the step settles (the drawer slides in), then on scroll — captured,
  // so a target inside the sidebar's own scroll container is tracked — resize,
  // and size changes of the target or its ancestors (content appearing inside
  // or above it, e.g. the WhatsApp QR). A missing anchor keeps being looked
  // for up to LATE_MS.
  React.useLayoutEffect(() => {
    targetRef.current = null;
    setSheetSide(null);
    setSettled(false);
    if (!anchor) {
      setRect(null);
      setLocated(true);
      setSettled(true);
      return;
    }
    setLocated(false);

    const ids = anchor.split(ID_SEP);
    let scrolled = false;
    let raf = 0;
    let listenRaf = 0;
    let timer = 0;
    let observed: HTMLElement | null = null;
    const started = performance.now();

    // Next-frame re-measure; coalesces bursts of scroll / resize / RO events.
    const schedule = () => {
      cancelAnimationFrame(listenRaf);
      listenRaf = requestAnimationFrame(measure);
    };
    const ro = new ResizeObserver(schedule);
    const watch = (el: HTMLElement | null) => {
      if (el === observed) return;
      observed = el;
      ro.disconnect();
      if (!el) return;
      const stop = scrollParent(el);
      for (
        let n: HTMLElement | null = el;
        n && n !== stop && n !== document.body;
        n = n.parentElement
      ) {
        ro.observe(n);
      }
    };

    const measure = () => {
      const el = findTarget(ids);
      targetRef.current = el;
      watch(el);
      if (!el) {
        setRect(null);
        return;
      }
      if (!scrolled) {
        scrolled = true;
        // Phones centre it (the sheet takes one half); desktop only nudges.
        el.scrollIntoView({
          block: isMobileRef.current ? "center" : "nearest",
          inline: "nearest",
          behavior: "instant",
        });
      }
      const r = el.getBoundingClientRect();
      setRect((prev) =>
        sameRect(prev, r)
          ? prev
          : { top: r.top, left: r.left, width: r.width, height: r.height },
      );
      setLocated(true);
    };

    const tick = () => {
      measure();
      const elapsed = performance.now() - started;
      if (elapsed >= LOCATE_MS) setLocated(true);
      if (elapsed < SETTLE_MS) {
        raf = requestAnimationFrame(tick);
        return;
      }
      setSettled(true);
      if (!targetRef.current && elapsed < LATE_MS) {
        timer = window.setTimeout(tick, 150);
      }
    };
    tick();

    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(listenRaf);
      window.clearTimeout(timer);
      ro.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [anchor, index]);

  React.useEffect(() => {
    const onResize = () => {
      setVp({ width: window.innerWidth, height: window.innerHeight });
      setSheetSide(null); // re-plan after a rotation
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Real card height — measured, not the old 260px guess. Synchronous so the
  // first painted position is already the right one.
  const hasRect = rect !== null;
  React.useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    setWrapH(el.offsetHeight);
    const ro = new ResizeObserver(() => setWrapH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [located, isMobile, hasRect, index]);

  // Phones: once the step has settled, fix the sheet's side for this step and
  // scroll the target into the space it leaves — once, so the sheet does not
  // hop between edges while the user scrolls. Planned again only when the
  // target's own height changes (Spec 8 §1.4 — a QR code appearing inside
  // the WhatsApp highlight must not end up under the sheet).
  const plannedH = React.useRef(0);
  React.useEffect(() => {
    if (!isMobile || !settled || !rect || !wrapH) return;
    if (sheetSide && Math.abs(rect.height - plannedH.current) < REPLAN_PX) {
      return;
    }
    const plan = placeSheet(rect, vp, wrapH);
    plannedH.current = rect.height;
    setSheetSide(plan.side);
    const el = targetRef.current;
    if (!el || Math.abs(plan.scrollBy) < 2) return;
    scrollParent(el)?.scrollBy({ top: plan.scrollBy, behavior: "instant" });
  }, [isMobile, settled, rect, wrapH, vp, sheetSide]);

  // Spec 8 §1.2 — a tap on the highlighted element goes through. If it opens
  // UI, that UI is under this overlay, so hand over to the host's chip.
  React.useEffect(() => {
    let mo: MutationObserver | null = null;
    let timer = 0;
    const stop = () => {
      mo?.disconnect();
      mo = null;
      window.clearTimeout(timer);
    };
    const fire = () => {
      stop();
      onInteractRef.current();
    };
    const onClick = (e: MouseEvent) => {
      const el = targetRef.current;
      if (!el || !(e.target instanceof Node) || !el.contains(e.target)) return;
      stop();
      mo = new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (
              node instanceof HTMLElement &&
              !overlayRef.current?.contains(node) &&
              opensUi(node)
            ) {
              fire();
              return;
            }
          }
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
      timer = window.setTimeout(() => {
        // The element itself went away (a drawer link navigated): the screen
        // changed under the tour. Otherwise the tap was a harmless toggle.
        if (!el.isConnected || el.getBoundingClientRect().width === 0) fire();
        else stop();
      }, INTERACT_WATCH_MS);
    };
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      stop();
    };
  }, [index]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (confirmOpen) {
        if (e.key === "Escape" && !disabling) setConfirmOpen(false);
        return;
      }
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.isContentEditable ||
          t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT")
      ) {
        return;
      }
      if (e.key === "Escape") onSkip();
      else if (e.key === "ArrowLeft") onNext(); // RTL: "forward" is leftwards.
      else if (e.key === "ArrowRight" && index > 0) onBack();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [confirmOpen, disabling, index, onNext, onBack, onSkip]);

  React.useEffect(() => {
    if (located) primaryRef.current?.focus({ preventScroll: true });
  }, [located, index]);

  const confirmDisable = async () => {
    setDisabling(true);
    setDisableFailed(false);
    const ok = await onDisable();
    if (ok) return; // the host closes the tour
    setDisabling(false);
    setDisableFailed(true);
  };

  const hole = rect ? padRect(rect) : null;
  const cardW = Math.min(CARD_W, vp.width - EDGE * 2);

  let wrapClass: string;
  let wrapStyle: React.CSSProperties;
  if (isMobile) {
    const side = sheetSide ?? placeSheet(rect, vp, wrapH).side;
    wrapClass = [
      "pointer-events-none absolute inset-x-0 flex justify-center px-3",
      side === "top" ? "top-0" : "bottom-0",
    ].join(" ");
    wrapStyle =
      side === "top"
        ? { paddingTop: "calc(env(safe-area-inset-top) + 12px)" }
        : { paddingBottom: "calc(env(safe-area-inset-bottom) + 12px)" };
  } else if (rect) {
    const pos = placeFloating(
      rect,
      vp,
      cardW,
      wrapH,
      step.placement === "center" ? "auto" : (step.placement ?? "auto"),
    );
    wrapClass = "pointer-events-none absolute";
    wrapStyle = { top: pos.top, left: pos.left, width: cardW };
  } else {
    wrapClass =
      "pointer-events-none absolute inset-0 flex items-center justify-center p-4";
    wrapStyle = {};
  }
  if (!wrapH) wrapStyle = { ...wrapStyle, visibility: "hidden" };

  const btn =
    "inline-flex h-11 items-center justify-center rounded-full text-[14px] font-semibold lg:text-[14.5px] transition-colors lg:h-10";

  return (
    <div ref={overlayRef} dir="rtl" className="pointer-events-none fixed inset-0 z-[300]">
      {hole ? (
        <>
          <div
            aria-hidden="true"
            className="absolute rounded-2xl ring-2 ring-[var(--color-primary)] transition-[top,left,width,height] duration-200 motion-reduce:transition-none"
            style={{
              top: hole.top,
              left: hole.left,
              width: hole.width,
              height: hole.height,
              boxShadow: `0 0 0 9999px ${DIM}`,
            }}
          />
          {holeBlockers(hole, vp).map((b, i) => (
            <div
              key={i}
              aria-hidden="true"
              className="pointer-events-auto absolute"
              style={b}
            />
          ))}
        </>
      ) : (
        <div
          aria-hidden="true"
          className="pointer-events-auto absolute inset-0"
          style={{ background: DIM }}
        />
      )}

      {located && (
        <div ref={wrapRef} className={wrapClass} style={wrapStyle}>
          <div
            role="dialog"
            aria-modal="false"
            aria-labelledby={step.title ? titleId : undefined}
            aria-label={step.title ? undefined : "הדרכה"}
            className={[
              "pointer-events-auto w-full rounded-3xl bg-white p-5 shadow-[0_20px_60px_rgba(15,17,21,0.28)]",
              isMobile ? "max-w-[560px]" : "",
            ].join(" ")}
            style={!isMobile && !rect ? { width: cardW } : undefined}
          >
            {step.title && (
              <h2
                id={titleId}
                className="text-[17px] font-bold lg:text-[20px] leading-snug text-[var(--color-fg)]"
              >
                {step.title}
              </h2>
            )}
            <div className="mt-1.5 flex flex-col gap-2">
              {step.body.map((p, i) => (
                <p
                  key={i}
                  className="text-[15px] leading-relaxed lg:text-[16.5px] text-[var(--color-fg-muted)]"
                >
                  {p}
                </p>
              ))}
            </div>

            <div className="mt-4 flex items-center gap-2">
              <button
                ref={primaryRef}
                type="button"
                onClick={onNext}
                className={`${btn} flex-1 bg-[var(--color-primary)] px-5 text-white hover:bg-[var(--color-primary-strong)]`}
              >
                {primaryLabel}
              </button>
              {index > 0 && (
                <button
                  type="button"
                  onClick={onBack}
                  className={`${btn} border border-[var(--color-border)] bg-white px-4 text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]`}
                >
                  {TOUR_BUTTONS.back}
                </button>
              )}
              <button
                type="button"
                onClick={onSkip}
                className={`${btn} px-3 font-medium text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]`}
              >
                {TOUR_BUTTONS.skip}
              </button>
            </div>

            <div className="mt-3 flex items-center justify-between gap-3 border-t border-[var(--color-border-soft)] pt-1.5">
              {/* §18 — optional progress. Hidden for a one-step contextual
                  tour, where "1 מתוך 1" is noise rather than orientation. */}
              <span className="text-[12.5px] font-medium lg:text-[13px] text-[var(--color-fg-subtle)]">
                {total > 1 ? progressLabel(index, total) : ""}
              </span>
              {/* §19 — the permanent opt-out, offered next to דלג. Spec 8
                  §1.5 — a full 44px tap target on phones. */}
              <button
                type="button"
                onClick={() => {
                  setDisableFailed(false);
                  setConfirmOpen(true);
                }}
                className="-me-2 inline-flex min-h-11 items-center rounded-lg px-2 text-[12px] font-medium text-[var(--color-fg-subtle)] underline underline-offset-2 transition-colors hover:text-[var(--color-fg-muted)] lg:min-h-8 lg:text-[11.5px]"
              >
                {TOUR_BUTTONS.disable}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmOpen && (
        <div
          className="pointer-events-auto absolute inset-0 z-[10] flex items-end justify-center bg-black/40 p-3 backdrop-blur-sm lg:items-center lg:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !disabling) setConfirmOpen(false);
          }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label={DISABLE_CONFIRM.title}
            className="w-full max-w-[420px] rounded-3xl bg-white p-6 shadow-[0_20px_60px_rgba(15,17,21,0.3)]"
            style={{ marginBottom: "env(safe-area-inset-bottom)" }}
          >
            <h2 className="text-[17px] font-semibold text-[var(--color-fg)]">
              {DISABLE_CONFIRM.title}
            </h2>
            <p className="mt-2 text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
              {DISABLE_CONFIRM.description}
            </p>
            {disableFailed && (
              <p
                role="alert"
                className="mt-3 text-[13px] font-medium text-[#DC2626]"
              >
                {DISABLE_CONFIRM.error}
              </p>
            )}
            <div className="mt-6 flex items-center gap-2">
              <button
                type="button"
                onClick={() => void confirmDisable()}
                disabled={disabling}
                className="relative inline-flex h-11 flex-1 items-center justify-center rounded-full bg-[var(--color-primary)] px-5 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:opacity-70"
              >
                <span className={disabling ? "invisible" : ""}>
                  {DISABLE_CONFIRM.confirm}
                </span>
                <ButtonSpinner loading={disabling} />
              </button>
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                disabled={disabling}
                className="inline-flex h-11 items-center justify-center rounded-full border border-[var(--color-border)] bg-white px-5 text-[14px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-60"
              >
                {DISABLE_CONFIRM.cancel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
