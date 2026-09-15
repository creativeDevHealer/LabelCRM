/**
 * Walkthrough card geometry — Spec 8 §1.2, §1.4.
 *
 * Pure functions, no DOM, so the rules that decide where a tour card may sit
 * are unit-tested rather than eyeballed at three screen sizes:
 *
 *   desktop  a floating card beside the highlighted element, never on top of it
 *   mobile   a docked sheet (bottom, or top when the target is low), plus the
 *            scroll needed so the target lands in the space the sheet leaves
 *
 * "Never on top of it" is the §1.4 rule the old renderer broke: it assumed a
 * fixed 260px card and clamped it back into the viewport, which on a phone
 * slid the card straight over the element it was describing.
 *
 * Client-safe.
 */

export type Rect = { top: number; left: number; width: number; height: number };
export type Viewport = { width: number; height: number };

/** Breathing room between the element and the highlight ring. */
export const SPOT_PAD = 8;
/** Minimum distance between a floating card and the viewport edge. */
export const EDGE = 12;
/** Gap between the highlight ring and the card / sheet. */
export const GAP = 14;

export function padRect(r: Rect, pad = SPOT_PAD): Rect {
  return {
    top: r.top - pad,
    left: r.left - pad,
    width: r.width + pad * 2,
    height: r.height + pad * 2,
  };
}

export function overlapArea(a: Rect, b: Rect): number {
  const w =
    Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h =
    Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(v, Math.max(lo, hi)));

/**
 * The four click-blocking rectangles around the highlight hole.
 *
 * §1.2 — the user MAY interact with the highlighted element, so the overlay
 * has a real hole in it rather than a box that swallows the tap. Everything
 * outside the hole is covered and inert.
 */
export function holeBlockers(hole: Rect, vp: Viewport): Rect[] {
  const top = clamp(hole.top, 0, vp.height);
  const bottom = clamp(hole.top + hole.height, 0, vp.height);
  const left = clamp(hole.left, 0, vp.width);
  const right = clamp(hole.left + hole.width, 0, vp.width);
  return [
    { top: 0, left: 0, width: vp.width, height: top },
    { top: bottom, left: 0, width: vp.width, height: vp.height - bottom },
    { top, left: 0, width: left, height: bottom - top },
    { top, left: right, width: vp.width - right, height: bottom - top },
  ].filter((r) => r.width > 0 && r.height > 0);
}

export type FloatPreference = "auto" | "side" | "below";

/**
 * Desktop: place a `cardW × cardH` card next to the (unpadded) target.
 *
 * Tries the preferred sides in order and takes the first that fits entirely
 * inside the viewport — by construction that one cannot touch the target.
 * When nothing fits (a very tall target, a short window) it takes the
 * edge-docked position that covers the least of the target.
 *
 * RTL: "side" tries the LEFT first, because the sidebar is on the right and
 * a nav item's free space is towards the content.
 */
export function placeFloating(
  target: Rect,
  vp: Viewport,
  cardW: number,
  cardH: number,
  preference: FloatPreference = "auto",
): { top: number; left: number } {
  const hole = padRect(target);
  const holeRight = hole.left + hole.width;
  const holeBottom = hole.top + hole.height;
  const maxTop = vp.height - cardH - EDGE;
  const maxLeft = vp.width - cardW - EDGE;
  // Right-align to the target so the card reads from the same (RTL) edge.
  const alignedLeft = clamp(holeRight - cardW, EDGE, maxLeft);
  const alignedTop = clamp(hole.top, EDGE, maxTop);

  const candidates = {
    left: { top: alignedTop, left: hole.left - GAP - cardW },
    right: { top: alignedTop, left: holeRight + GAP },
    below: { top: holeBottom + GAP, left: alignedLeft },
    above: { top: hole.top - GAP - cardH, left: alignedLeft },
  };
  const order: (keyof typeof candidates)[] =
    preference === "side"
      ? ["left", "right", "below", "above"]
      : ["below", "above", "left", "right"];

  for (const key of order) {
    const c = candidates[key];
    if (
      c.top >= EDGE &&
      c.left >= EDGE &&
      c.top + cardH <= vp.height - EDGE &&
      c.left + cardW <= vp.width - EDGE
    ) {
      return c;
    }
  }

  // Nothing fits cleanly: dock to an edge and cover as little as possible.
  const docked = [
    { top: clamp(maxTop, EDGE, maxTop), left: alignedLeft },
    { top: EDGE, left: alignedLeft },
    { top: alignedTop, left: EDGE },
    { top: alignedTop, left: clamp(maxLeft, EDGE, maxLeft) },
  ];
  let best = docked[0];
  let bestArea = Infinity;
  for (const c of docked) {
    const area = overlapArea(hole, { ...c, width: cardW, height: cardH });
    if (area < bestArea) {
      best = c;
      bestArea = area;
    }
  }
  return best;
}

export type SheetPlan = {
  /** Which edge the sheet docks to. */
  side: "top" | "bottom";
  /** Pixels to scroll the target's container (positive = content moves up)
   *  so the target sits in the space the sheet leaves free. 0 = already fine. */
  scrollBy: number;
};

/**
 * Mobile: dock the card as a sheet and keep the target uncovered — §1.4.
 *
 * `sheetH` is the MEASURED outer height of the docked sheet (safe-area
 * padding included), not an estimate. The sheet goes to the bottom when the
 * target is in the upper half and to the top otherwise; if the target does
 * not fit the free space on that side, the other side is tried, then the
 * smallest scroll that makes it fit. A target taller than the free space is
 * aligned by its top edge, so at least its beginning is readable.
 */
export function placeSheet(
  target: Rect | null,
  vp: Viewport,
  sheetH: number,
): SheetPlan {
  if (!target) return { side: "bottom", scrollBy: 0 };
  const hole = padRect(target);
  const holeBottom = hole.top + hole.height;
  const preferred: SheetPlan["side"] =
    hole.top + hole.height / 2 < vp.height / 2 ? "bottom" : "top";
  const sides: SheetPlan["side"][] =
    preferred === "bottom" ? ["bottom", "top"] : ["top", "bottom"];

  const free = (side: SheetPlan["side"]) =>
    side === "bottom"
      ? { top: EDGE, bottom: vp.height - sheetH - GAP }
      : { top: sheetH + GAP, bottom: vp.height - EDGE };

  const plans = sides.map((side) => {
    const f = free(side);
    const fits = hole.height <= f.bottom - f.top;
    let scrollBy = 0;
    if (!fits) scrollBy = hole.top - f.top;
    else if (hole.top < f.top) scrollBy = hole.top - f.top;
    else if (holeBottom > f.bottom) scrollBy = holeBottom - f.bottom;
    return { side, scrollBy: Math.round(scrollBy), fits };
  });

  const clean = plans.find((p) => p.fits && p.scrollBy === 0);
  if (clean) return { side: clean.side, scrollBy: 0 };

  const fitting = plans.filter((p) => p.fits);
  if (fitting.length > 0) {
    const best = fitting.reduce((a, b) =>
      Math.abs(b.scrollBy) < Math.abs(a.scrollBy) ? b : a,
    );
    return { side: best.side, scrollBy: best.scrollBy };
  }
  return { side: plans[0].side, scrollBy: plans[0].scrollBy };
}
