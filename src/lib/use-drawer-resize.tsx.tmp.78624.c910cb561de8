"use client";

import * as React from "react";

const DEFAULT_MIN_WIDTH = 480;
const DEFAULT_MAX_WIDTH = 1100;
const DEFAULT_INITIAL_WIDTH = 640;

/**
 * `useDrawerResize` — drives the resizable side panels in all four module
 * drawers (Contact / Task / Document / Pipeline opportunity).
 *
 * Each drawer slides in from the page's left edge (RTL viewport), so its
 * inline-end / visual-right edge is the exposed side that touches the
 * dimmed page background. That's where the `ResizeHandle` below is
 * mounted. Dragging the handle to the right grows the drawer; dragging
 * left shrinks it. The current width is held in component state so React
 * re-renders cheaply on each pointer-move (no inline transform / hacks).
 *
 * Lifecycle:
 *  - The hook resets to `initialWidth` on every mount, so each "open" of a
 *    drawer starts at the default. This matches the spec: "The selected
 *    width should remain while the panel is open" — i.e. it isn't
 *    persisted across opens. If you ever want persistence, wrap the
 *    setter in a localStorage save.
 *  - Pointer capture (`setPointerCapture`) makes the drag survive even if
 *    the cursor briefly leaves the thin handle while moving fast.
 *  - The body gets `cursor: ew-resize` and `user-select: none` for the
 *    duration of the drag, so users dragging quickly across the page
 *    don't accidentally start selecting text.
 */
export function useDrawerResize(opts?: {
  initialWidth?: number;
  minWidth?: number;
  maxWidth?: number;
}) {
  const minWidth = opts?.minWidth ?? DEFAULT_MIN_WIDTH;
  const maxWidth = opts?.maxWidth ?? DEFAULT_MAX_WIDTH;
  const initialWidth = clamp(
    opts?.initialWidth ?? DEFAULT_INITIAL_WIDTH,
    minWidth,
    maxWidth,
  );

  const [width, setWidth] = React.useState(initialWidth);
  const dragRef = React.useRef<{
    startX: number;
    startW: number;
    pointerId: number;
  } | null>(null);

  const startResize = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      const handle = e.currentTarget;
      const pointerId = e.pointerId;
      try {
        handle.setPointerCapture(pointerId);
      } catch {
        /* Some browsers (older Safari) throw on capture for synthetic
           pointer events — fine, the drag still works via window events. */
      }
      dragRef.current = {
        startX: e.clientX,
        startW: width,
        pointerId,
      };
      // Apply drag-cursor / no-select to the whole document so the user
      // gets consistent feedback even when the cursor strays off the thin
      // resize strip mid-drag.
      document.body.style.cursor = "ew-resize";
      document.body.style.userSelect = "none";
    },
    [width],
  );

  React.useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || ev.pointerId !== drag.pointerId) return;
      // Drawers are pinned to the left edge of the viewport; growing the
      // width means the right edge moves further right, which is the
      // direction of positive deltaX. No RTL flip needed — the drawer's
      // physical-left anchor is the same regardless of `dir`.
      const next = clamp(
        drag.startW + (ev.clientX - drag.startX),
        minWidth,
        maxWidth,
      );
      setWidth(next);
    };
    const onUp = () => {
      dragRef.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [minWidth, maxWidth]);

  return { width, startResize, minWidth, maxWidth };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Thin draggable strip placed at the inline-end (visual-right) edge of a
 * drawer. The strip itself is 6 px wide and transparent; the hover/active
 * visual is a 2 px primary-coloured line in the middle so the affordance
 * shows up without taking real estate. Double-click is intentionally
 * unhandled — the panel snaps back to its default by closing & reopening.
 */
export function DrawerResizeHandle({
  onPointerDown,
}: {
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
}) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="שנה את רוחב הלוח"
      title="גרור לשינוי רוחב"
      onPointerDown={onPointerDown}
      className="group absolute inset-y-0 right-0 z-30 w-1.5 cursor-ew-resize select-none"
    >
      {/* Centred indicator line — invisible until hover/drag. */}
      <div className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-transparent transition-colors group-hover:bg-[var(--color-primary)] group-active:bg-[var(--color-primary)]" />
    </div>
  );
}
