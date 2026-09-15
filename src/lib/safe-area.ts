/**
 * Spec 8 §22 — the device's safe-area insets (notch, home indicator) in px,
 * for popovers positioned in JS.
 *
 * CSS `env(safe-area-inset-*)` can't be read from script, so a hidden probe
 * element carries the four insets as padding and the computed padding is read
 * back. The root viewport opts into `viewport-fit=cover`, so on an iPhone in
 * landscape the left/right insets are the notch (~47px); everywhere else they
 * are 0 and the clamps below behave exactly like a plain viewport margin.
 */

export type SafeAreaInsets = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

const NO_INSETS: SafeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 };

let probe: HTMLDivElement | null = null;

export function getSafeAreaInsets(): SafeAreaInsets {
  if (typeof document === "undefined" || !document.body) return NO_INSETS;
  if (!probe || !probe.isConnected) {
    probe = document.createElement("div");
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText =
      "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;" +
      "padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
    document.body.appendChild(probe);
  }
  const cs = getComputedStyle(probe);
  const px = (v: string) => Number.parseFloat(v) || 0;
  return {
    top: px(cs.paddingTop),
    right: px(cs.paddingRight),
    bottom: px(cs.paddingBottom),
    left: px(cs.paddingLeft),
  };
}

/** The usable viewport box for a popover: `margin` px from each edge, plus the
 *  safe-area inset on that side. */
export function popoverBounds(margin: number): {
  minLeft: number;
  maxRight: number;
  minTop: number;
  maxBottom: number;
} {
  const i = getSafeAreaInsets();
  const w = typeof window === "undefined" ? 0 : window.innerWidth;
  const h = typeof window === "undefined" ? 0 : window.innerHeight;
  return {
    minLeft: margin + i.left,
    maxRight: w - margin - i.right,
    minTop: margin + i.top,
    maxBottom: h - margin - i.bottom,
  };
}

/** Clamp a popover's left edge so a panel `width` wide stays inside the
 *  bounds; when it can't fit at all it pins to the left bound. */
export function clampPopoverLeft(
  left: number,
  width: number,
  bounds: { minLeft: number; maxRight: number },
): number {
  return Math.max(bounds.minLeft, Math.min(left, bounds.maxRight - width));
}
