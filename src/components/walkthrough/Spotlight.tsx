"use client";

import * as React from "react";
import {
  DISABLE_CONFIRM,
  TOUR_BUTTONS,
  progressLabel,
  type TourStep,
} from "@/lib/walkthrough/tours";

/**
 * Spotlight + tooltip walkthrough renderer — Dev Corrections §18.
 *
 * §18 asks for: highlight the element, slightly dim the background, show a
 * small card next to it, avoid a full-screen modal, support RTL, Hebrew copy.
 *
 * The dimming is one absolutely-positioned box over the target carrying a
 * `box-shadow: 0 0 0 9999px` — the shadow paints everything OUTSIDE the box,
 * so the target stays at full brightness with no SVG mask and no four-rect
 * arithmetic to keep in sync on resize.
 *
 * A step whose target is missing from the DOM degrades to the centred layout
 * rather than disappearing. That matters because targets are conditional:
 * `nav-integrations` is hidden for a member whose role has no access to it,
 * and a tour that silently ends on such a user's first login would be worse
 * than one that shows the text without the arrow.
 */

type Rect = { top: number; left: number; width: number; height: number };

const PAD = 8;
const CARD_W = 360;
const GAP = 14;

export function Spotlight({
  step,
  index,
  total,
  busy = false,
  onNext,
  onBack,
  onSkip,
  onDisable,
}: {
  step: TourStep;
  index: number;
  total: number;
  busy?: boolean;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
  onDisable: () => void;
}) {
  const [rect, setRect] = React.useState<Rect | null>(null);
  const [confirmDisable, setConfirmDisable] = React.useState(false);

  // Re-measure on every step change, and while the page moves under us.
  // Scroll is captured (third arg `true`) so a target inside the sidebar's own
  // scroll container is tracked, not just the window.
  React.useLayoutEffect(() => {
    let raf = 0;

    const measure = () => {
      if (!step.target || step.placement === "center") {
        setRect(null);
        return;
      }
      const el = document.querySelector<HTMLElement>(
        `[data-tour="${step.target}"]`,
      );
      if (!el) {
        setRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      // A zero-size box means the element is present but not laid out (a
      // collapsed parent, a pending transition). Treat it as absent.
      if (r.width === 0 && r.height === 0) {
        setRect(null);
        return;
      }
      setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
    };

    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };

    // Bring the target into view before the first measurement, otherwise a
    // nav item below the fold gets a spotlight off the bottom of the screen.
    if (step.target && step.placement !== "center") {
      document
        .querySelector<HTMLElement>(`[data-tour="${step.target}"]`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }

    schedule();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [step.target, step.placement]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (busy) return;
      if (e.key === "Escape") onSkip();
      if (e.key === "ArrowLeft") onNext(); // RTL: "forward" is leftwards.
      if (e.key === "ArrowRight" && index > 0) onBack();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, index, onNext, onBack, onSkip]);

  const isLast = index === total - 1;
  const nextLabel = step.cta ?? (isLast ? "סיום" : TOUR_BUTTONS.next);

  const card = (
    <div
      className="pointer-events-auto w-[min(360px,calc(100vw-32px))] rounded-3xl bg-white p-5 shadow-[0_20px_60px_rgba(15,17,21,0.28)]"
      role="dialog"
      aria-modal="false"
      aria-label={step.title ?? "הדרכה"}
    >
      {step.title && (
        <h2 className="text-[16px] font-bold leading-snug text-[var(--color-fg)]">
          {step.title}
        </h2>
      )}
      <div className="mt-2 flex flex-col gap-2">
        {step.body.map((p, i) => (
          <p
            key={i}
            className="text-[13.5px] leading-relaxed text-[var(--color-fg-muted)]"
          >
            {p}
          </p>
        ))}
      </div>

      <div className="mt-5 flex items-center gap-2">
        <button
          type="button"
          onClick={onNext}
          disabled={busy}
          className="inline-flex h-10 flex-1 items-center justify-center rounded-full bg-[var(--color-primary)] px-5 text-[13.5px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:opacity-60"
        >
          {nextLabel}
        </button>
        {index > 0 && (
          <button
            type="button"
            onClick={onBack}
            disabled={busy}
            className="inline-flex h-10 items-center justify-center rounded-full border border-[var(--color-border)] bg-white px-4 text-[13.5px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-60"
          >
            {TOUR_BUTTONS.back}
          </button>
        )}
        <button
          type="button"
          onClick={onSkip}
          disabled={busy}
          className="inline-flex h-10 items-center justify-center rounded-full px-3 text-[13.5px] font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)] disabled:opacity-60"
        >
          {TOUR_BUTTONS.skip}
        </button>
      </div>

      <div className="mt-3.5 flex items-center justify-between gap-3 border-t border-[var(--color-border-soft)] pt-3">
        {/* §18 — optional progress. Hidden for a one-step contextual tour,
            where "1 מתוך 1" is noise rather than orientation. */}
        <span className="text-[11.5px] font-medium text-[var(--color-fg-subtle)]">
          {total > 1 ? progressLabel(index, total) : ""}
        </span>
        {/* §19 — the permanent opt-out, offered next to דלג. */}
        <button
          type="button"
          onClick={() => setConfirmDisable(true)}
          disabled={busy}
          className="text-[11.5px] font-medium text-[var(--color-fg-subtle)] underline underline-offset-2 transition-colors hover:text-[var(--color-fg-muted)] disabled:opacity-60"
        >
          {TOUR_BUTTONS.disable}
        </button>
      </div>
    </div>
  );

  return (
    <div dir="rtl" className="fixed inset-0 z-[300]">
      {/* Dimmer. Pointer events are enabled so a click outside skips the tour
          rather than interacting with a UI the tour is talking about. */}
      {rect ? (
        <>
          <div
            className="pointer-events-auto absolute rounded-2xl ring-2 ring-[var(--color-primary)] transition-[top,left,width,height] duration-200"
            style={{
              top: rect.top - PAD,
              left: rect.left - PAD,
              width: rect.width + PAD * 2,
              height: rect.height + PAD * 2,
              boxShadow: "0 0 0 9999px rgba(15,17,21,0.55)",
            }}
            onClick={() => !busy && onSkip()}
          />
          <div
            className="pointer-events-none absolute"
            style={cardPosition(rect, step.placement)}
          >
            {card}
          </div>
        </>
      ) : (
        <div
          className="pointer-events-auto absolute inset-0 flex items-center justify-center bg-[rgba(15,17,21,0.55)] p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) onSkip();
          }}
        >
          {card}
        </div>
      )}

      {confirmDisable && (
        <div
          className="pointer-events-auto absolute inset-0 z-[10] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmDisable(false);
          }}
        >
          <div className="w-full max-w-[420px] rounded-3xl bg-white p-6 shadow-[0_20px_60px_rgba(15,17,21,0.3)]">
            <h2 className="text-[17px] font-semibold text-[var(--color-fg)]">
              {DISABLE_CONFIRM.title}
            </h2>
            <p className="mt-2 text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
              {DISABLE_CONFIRM.description}
            </p>
            <div className="mt-6 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmDisable(false);
                  onDisable();
                }}
                className="inline-flex h-11 flex-1 items-center justify-center rounded-full bg-[var(--color-primary)] px-5 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)]"
              >
                {DISABLE_CONFIRM.confirm}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDisable(false)}
                className="inline-flex h-11 items-center justify-center rounded-full border border-[var(--color-border)] bg-white px-5 text-[14px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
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

/**
 * Place the card beside the spotlight, flipping when it would run off screen.
 *
 * RTL note: the sidebar sits on the RIGHT, so "beside a nav item" means the
 * card goes to its LEFT. That is the opposite of the LTR instinct and the
 * reason `side` is its own placement rather than being derived from `auto`.
 */
function cardPosition(
  rect: Rect,
  placement: TourStep["placement"],
): React.CSSProperties {
  const vw = typeof window === "undefined" ? 1280 : window.innerWidth;
  const vh = typeof window === "undefined" ? 800 : window.innerHeight;
  const cardW = Math.min(CARD_W, vw - 32);
  // Height is unknown before paint; this is only used to keep the card inside
  // the viewport, so a generous estimate is safer than a measured value that
  // arrives one frame late.
  const estH = 260;

  const clampTop = (t: number) => Math.max(16, Math.min(t, vh - estH - 16));

  if (placement === "side") {
    const left = rect.left - GAP - cardW;
    // Not enough room to the left (a collapsed or narrow window) → go right.
    const x = left < 16 ? rect.left + rect.width + GAP : left;
    return {
      top: clampTop(rect.top - 8),
      left: Math.max(16, Math.min(x, vw - cardW - 16)),
      width: cardW,
    };
  }

  // "auto" / "below": prefer under the target, flip above when it would fall
  // off the bottom.
  const below = rect.top + rect.height + GAP;
  const top = below + estH > vh - 16 ? rect.top - GAP - estH : below;
  // Right-align to the target in RTL so the card reads from the same edge.
  const right = rect.left + rect.width;
  const left = Math.max(16, Math.min(right - cardW, vw - cardW - 16));
  return { top: clampTop(top), left, width: cardW };
}
