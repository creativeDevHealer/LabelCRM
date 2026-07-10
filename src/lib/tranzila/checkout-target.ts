/**
 * Client-safe checkout-target resolution.
 *
 * The checkout UI has three modes:
 *   - "iframe" (default): Tranzila embedded in the in-app dialog. Full
 *     dialog UX, but the final success/fail redirect back to the app is
 *     blocked by Chrome when the app origin is a private address
 *     (localhost dev) — public iframes may not navigate to private hosts.
 *   - "popup": the dialog stays in-app as a status shell and Tranzila
 *     opens in a small popup window. Popups are top-level windows, so the
 *     redirect back to localhost is allowed. Best for local dev.
 *   - "top": full-page navigation to Tranzila (no dialog).
 *
 * Reads NEXT_PUBLIC_TRANZILA_CHECKOUT_TARGET so the *client* knows the
 * mode at click time — the popup window must be opened synchronously in
 * the click handler (before any await) or popup blockers eat it.
 */

export type TranzilaCheckoutTarget = "iframe" | "top" | "popup";

/** Window name shared by window.open and the checkout form's `target`. */
export const TRANZILA_POPUP_NAME = "tranzila-checkout";

export function clientCheckoutTarget(): TranzilaCheckoutTarget {
  const raw = process.env.NEXT_PUBLIC_TRANZILA_CHECKOUT_TARGET?.trim().toLowerCase();
  return raw === "top" || raw === "popup" ? raw : "iframe";
}

/** Open the (blank) checkout popup. Call synchronously from a click
 *  handler; returns null when a popup blocker intervened. */
export function openTranzilaPopup(): Window | null {
  const width = 480;
  const height = 700;
  const left = Math.max(0, Math.round((window.screen.width - width) / 2));
  const top = Math.max(0, Math.round((window.screen.height - height) / 2));
  return window.open(
    "",
    TRANZILA_POPUP_NAME,
    `popup=yes,width=${width},height=${height},left=${left},top=${top}`,
  );
}
