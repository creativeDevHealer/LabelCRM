"use client";

import * as React from "react";

/**
 * PayPlus hosted checkout modal.
 *
 * Simpler than the Tranzila equivalent: PayPlus returns a payment page URL, so
 * the page loads with a plain iframe `src` — there is no hidden auto-submitting
 * form and no per-field markup.
 *
 * `checkoutTarget` decides where the PayPlus page renders:
 *
 * - "iframe" (default): embedded in this dialog. Full in-dialog UX; only
 *   viable when the app origin is publicly reachable — Chrome blocks a public
 *   site's iframe from redirecting to a private address (Private Network
 *   Access), which kills the success/fail return on localhost.
 *
 * - "popup": the page opens in a popup the *caller* opened synchronously on
 *   click (see openPayplusPopup). This dialog stays as a status shell; the
 *   popup is a top-level window so its redirect back to the app works
 *   everywhere, localhost included. Closing it without paying cancels.
 *
 * - "top": full-page navigation (no dialog survives).
 *
 * On completion the return route posts a `payplus-return` message, which we
 * forward to `onReturn` so the parent can reconcile + close.
 */
const APPLE_PAY_BRIDGE_ID = "payplus-apple-pay-bridge";
const APPLE_PAY_BRIDGE_SRC =
  "https://payments.payplus.co.il/statics/applePay/script.js";

/**
 * Apple Pay cannot run inside a cross-origin iframe on its own — Safari only
 * exposes ApplePaySession to a top-level document. PayPlus works around this
 * with a bridge script that runs in the PARENT page and relays the whole
 * merchant-validation and payment-authorization handshake to the frame over
 * postMessage. Without it, the Apple Pay button inside the frame does nothing.
 *
 * Two prerequisites that are not code:
 *   1. PayPlus must enable Apple Pay on the account ("join the service").
 *   2. THIS domain must be registered as an Apple Pay merchant domain, because
 *      the ApplePaySession is constructed here rather than on payplus.co.il.
 *      That requires serving Apple's domain-association file (see
 *      /.well-known/apple-developer-merchantid-domain-association).
 * Until both are true the script loads and stays inert, which is harmless.
 *
 * Caveat: the script listens for postMessage without checking event.origin.
 * It is loaded only while the checkout modal is open to limit that exposure,
 * and never removed once loaded — re-executing it would double-register the
 * listeners.
 */
function useApplePayBridge() {
  React.useEffect(() => {
    if (document.getElementById(APPLE_PAY_BRIDGE_ID)) return;

    const script = document.createElement("script");
    script.id = APPLE_PAY_BRIDGE_ID;
    script.src = APPLE_PAY_BRIDGE_SRC;
    script.async = true;
    script.onerror = () => {
      // Non-fatal: card payment still works, Apple Pay simply won't appear.
      console.warn("PayPlus Apple Pay bridge failed to load.");
    };

    document.head.appendChild(script);
  }, []);
}

export type PayplusCheckoutModalProps = {
  /** Null while the payment page is still being created. */
  paymentPageLink: string | null;
  checkoutTarget?: "iframe" | "top" | "popup";
  /** The pre-opened popup window (popup mode). Null when blocked. */
  popup?: Window | null;
  isTrial?: boolean;
  /** Overrides the header title (e.g. for the update-card flow). */
  heading?: string;
  onClose: () => void;
  onReturn?: (status: "success" | "fail", sessionId: string) => void;
};

export function PayplusCheckoutModal({
  paymentPageLink,
  checkoutTarget = "iframe",
  popup = null,
  isTrial = false,
  heading,
  onClose,
  onReturn,
}: PayplusCheckoutModalProps) {
  useApplePayBridge();

  const navigatedRef = React.useRef(false);
  const returnedRef = React.useRef(false);

  React.useEffect(() => {
    if (!paymentPageLink || navigatedRef.current) return;
    if (checkoutTarget === "popup" && !popup) return;
    navigatedRef.current = true;

    if (checkoutTarget === "top") {
      window.location.assign(paymentPageLink);
    } else if (checkoutTarget === "popup" && popup) {
      popup.location.href = paymentPageLink;
    }
  }, [paymentPageLink, checkoutTarget, popup]);

  React.useEffect(() => {
    const handleReturn = onReturn;
    if (!handleReturn) return;

    function onMessage(event: MessageEvent) {
      // The return page is served from our own origin, so anything from
      // elsewhere — including the PayPlus frame itself — is not ours to trust.
      if (event.origin !== window.location.origin) return;

      const data = event.data as
        | { type?: string; status?: string; session?: string }
        | null;
      if (!data || data.type !== "payplus-return") return;

      const status = data.status === "success" ? "success" : "fail";
      const sessionId =
        typeof data.session === "string" ? data.session.trim() : "";
      if (!sessionId) return;

      returnedRef.current = true;
      handleReturn?.(status, sessionId);
    }

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onReturn]);

  // Popup mode: closing the payment window without finishing = cancel.
  React.useEffect(() => {
    if (checkoutTarget !== "popup" || !popup) return;
    const timer = window.setInterval(() => {
      if (popup.closed && !returnedRef.current) {
        window.clearInterval(timer);
        onClose();
      }
    }, 600);
    return () => window.clearInterval(timer);
  }, [checkoutTarget, popup, onClose]);

  const closeAll = React.useCallback(() => {
    if (popup && !popup.closed) popup.close();
    onClose();
  }, [popup, onClose]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAll();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [closeAll]);

  const isPopup = checkoutTarget === "popup";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="תשלום מאובטח"
      className="dialog-anim-backdrop fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeAll();
      }}
    >
      <div
        dir="rtl"
        className={[
          "dialog-anim-card relative flex w-full flex-col overflow-hidden rounded-3xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]",
          isPopup ? "max-w-[420px]" : "h-[640px] max-h-[85dvh] max-w-[520px]",
        ].join(" ")}
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-5 py-4">
          <div className="flex flex-col text-right">
            <strong className="text-[15px] font-bold text-[var(--color-fg)]">
              {heading ?? (isTrial ? "התחלת ניסיון חינם" : "תשלום מאובטח")}
            </strong>
            <span className="text-[12px] text-[var(--color-fg-muted)]">
              מאובטח באמצעות PayPlus
            </span>
          </div>
          <button
            type="button"
            aria-label="סגירת חלון התשלום"
            onClick={closeAll}
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>

        <div className="relative flex-1 bg-white">
          {checkoutTarget === "top" ? (
            <div className="flex h-full items-center justify-center text-[14px] text-[var(--color-fg-muted)]">
              מעבירים לדף תשלום מאובטח…
            </div>
          ) : isPopup ? (
            <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
              <span className="relative inline-flex h-10 w-10">
                <span className="absolute inset-0 animate-ping rounded-full bg-[var(--color-primary)]/20" />
                <span className="grid h-10 w-10 place-items-center rounded-full bg-[var(--color-primary)]/10 text-[var(--color-primary)]">
                  ₪
                </span>
              </span>
              <p className="text-[15px] font-semibold text-[var(--color-fg)]">
                {popup
                  ? "השלימו את התשלום בחלון המאובטח שנפתח"
                  : "חלון התשלום נחסם על ידי הדפדפן"}
              </p>
              <p className="text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
                {popup
                  ? "החלון הזה יתעדכן אוטומטית בסיום. סגירת חלון התשלום תבטל את התהליך."
                  : "אפשרו חלונות קופצים לאתר ונסו שוב."}
              </p>
            </div>
          ) : paymentPageLink ? (
            <iframe
              allow="payment *"
              className="h-full w-full border-0"
              // PayPlus's Apple Pay bridge script locates the frame by this id.
              id="pp_iframe"
              name="payplus-frame"
              src={paymentPageLink}
              title="PayPlus secure payment"
            />
          ) : (
            // Creating the page needs an authenticated PayPlus API round-trip;
            // show the dialog immediately rather than leaving the button inert.
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <span className="h-8 w-8 animate-spin rounded-full border-2 border-[var(--color-border-soft)] border-t-[var(--color-primary)]" />
              <p className="text-[14px] text-[var(--color-fg-muted)]">
                טוענים עמוד תשלום מאובטח…
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
