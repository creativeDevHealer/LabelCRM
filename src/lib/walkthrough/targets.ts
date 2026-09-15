/**
 * Walkthrough DOM decisions as pure functions — Spec 8 §1.2, §1.4.
 *
 * The Spotlight reads facts off the DOM and asks these what they mean, so the
 * two judgement calls that used to be buried in an effect are unit-tested:
 *
 *   which element a step highlights   the first VISIBLE match, trying the
 *                                     step's anchors in order — the same
 *                                     control often exists twice (a desktop
 *                                     rail and a phone-only entry), and only
 *                                     one of them is laid out at a time
 *   whether a tap "opened something"  a real dialog, menu, drawer or page —
 *                                     not a toast, a live region, a tooltip
 *                                     or an invisible pass-through layer
 *
 * Client-safe, no DOM access.
 */

/** A step's anchor: one `[data-tour]` value, or several tried in order. */
export type TourTarget = string | readonly string[];

export function targetIds(target: TourTarget | undefined): string[] {
  if (!target) return [];
  return (typeof target === "string" ? [target] : [...target]).filter(Boolean);
}

/* ==========================================================================
 * Target resolution
 * ======================================================================== */

export type BoxFacts = {
  width: number;
  height: number;
  /** `Element.checkVisibility()` where the browser has it — false for
   *  `display:none` on an ancestor, `visibility:hidden` or `opacity:0`.
   *  Undefined when unsupported; the box size alone then decides. */
  rendered?: boolean;
};

export function isVisibleBox(box: BoxFacts): boolean {
  return box.width > 0 && box.height > 0 && box.rendered !== false;
}

/**
 * The element a step highlights: for each id in priority order, the first
 * visible match in DOM order. Null when nothing is visible, which the
 * Spotlight turns into an unanchored card.
 *
 * "Visible" matters because the sidebar renders twice below lg (a hidden
 * desktop column and the drawer) and the calendar's Google connect exists in
 * the desktop rail and as a phone-only entry.
 */
export function resolveTarget<T>(
  ids: readonly string[],
  candidatesFor: (id: string) => Iterable<T>,
  isVisible: (el: T) => boolean,
): T | null {
  for (const id of ids) {
    for (const el of candidatesFor(id)) {
      if (isVisible(el)) return el;
    }
  }
  return null;
}

/* ==========================================================================
 * "The tap opened something" — Spec 8 §1.2
 * ======================================================================== */

/** Newly added nodes worth a second look: dialogs, menus, and any fixed
 *  layer (the app's drawers and popovers are `fixed`, some via inline style). */
export const OPENED_UI_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[aria-modal="true"]',
  ".fixed",
  '[style*="position: fixed"]',
  '[style*="position:fixed"]',
].join(", ");

/** Announcements rather than UI: ui/Toast's pill is `role="status"`, and
 *  banners and inline errors use status / alert / aria-live. */
export const LIVE_REGION_SELECTOR = [
  '[role="status"]',
  '[role="alert"]',
  '[role="log"]',
  '[role="marquee"]',
  '[role="timer"]',
  '[aria-live]:not([aria-live="off"])',
].join(", ");

/** Roles that never mean "the user opened something". */
const PASSIVE_ROLES = new Set([
  "status",
  "alert",
  "log",
  "marquee",
  "timer",
  "tooltip",
]);

/** Below either bound a layer is a badge or a tooltip, not UI to explore. */
export const MIN_LAYER_SIDE = 24;
export const MIN_LAYER_AREA = 48 * 48;

export type LayerFacts = {
  role: string | null;
  /** The layer is a live region or sits inside one. */
  inLiveRegion: boolean;
  /** It has element children and every one of them is a live region — a
   *  toast container such as ui/Toast's `Toaster` holding its pill. */
  onlyLiveChildren: boolean;
  /** Computed `pointer-events`. `none` is a pass-through wrapper (the
   *  Toaster is one) — nothing the user can interact with. */
  pointerEvents: string;
  width: number;
  height: number;
};

/**
 * True when a newly added layer is real UI the user opened from the
 * highlighted element — a dialog, menu, drawer or page — and the tour should
 * collapse to the "המשך הדרכה" chip. A toast after a save must not.
 */
export function isOpenedLayer(f: LayerFacts): boolean {
  if (f.role && PASSIVE_ROLES.has(f.role)) return false;
  if (f.inLiveRegion || f.onlyLiveChildren) return false;
  if (f.pointerEvents === "none") return false;
  if (Math.min(f.width, f.height) < MIN_LAYER_SIDE) return false;
  if (f.width * f.height < MIN_LAYER_AREA) return false;
  return true;
}
