/**
 * DOM-level signals between onboarding UI and the rest of the dashboard —
 * Spec 8 §1.4, §2.
 *
 * Window events and a root data attribute rather than React context: the
 * walkthrough host, the dashboard shell and the assistant widget are siblings
 * in the server layout, and none of them should need a provider threaded
 * through it to learn that a tour is on screen. Same pattern as the
 * assistant's `labelcrm:assistant-prefill`.
 *
 * Client-safe (every function is a no-op without a DOM).
 */

/** Spec 8 §1.4 — open/close the mobile nav drawer, so a tour step whose
 *  anchor is in the sidebar can spotlight it on a phone. detail: `{ open }`. */
export const MOBILE_NAV_EVENT = "labelcrm:mobile-nav";

export type MobileNavDetail = { open: boolean };

export function requestMobileNav(open: boolean): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<MobileNavDetail>(MOBILE_NAV_EVENT, { detail: { open } }),
  );
}

/**
 * Spec 8 §2 — cross-component contract. While the welcome popup or a
 * walkthrough is open, `<html data-onboarding-overlay="1">` is set; other
 * first-use hints (the assistant widget's tooltip) check it before showing so
 * two pieces of onboarding never stack.
 */
export function setOnboardingOverlay(open: boolean): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (open) root.dataset.onboardingOverlay = "1";
  else delete root.dataset.onboardingOverlay;
}

/** Put on a dialog that onboarding must wait for rather than cover (the
 *  post-checkout celebration). The host holds the welcome popup and the tours
 *  until no element carrying it is left in the DOM. */
export const ONBOARDING_BLOCKER_ATTR = "data-onboarding-blocker";
