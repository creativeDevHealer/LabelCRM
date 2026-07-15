"use client";

import * as React from "react";
import { TRANZILA_POPUP_NAME } from "@/lib/tranzila/checkout-target";

/**
 * Tranzila hosted checkout modal.
 *
 * `checkoutTarget` decides where the Tranzila page itself renders:
 *
 * - "iframe" (default): a hidden auto-submitting form POSTs the checkout
 *   fields into a same-named iframe inside this dialog (Tranzila's
 *   iframenew.php expects POST, not a GET src). Full in-dialog UX; only
 *   viable when the app origin is publicly reachable — Chrome blocks a
 *   public site's iframe from redirecting to a private address (Private
 *   Network Access), which kills the success/fail return on localhost.
 *
 * - "popup": the same form targets a popup window the *caller* opened
 *   synchronously on click (see openTranzilaPopup). This dialog stays as
 *   a status shell; the popup is a top-level window, so its redirect back
 *   to the app works everywhere, localhost included. Closing the popup
 *   without paying cancels.
 *
 * - "top": full-page navigation to Tranzila (no dialog survives).
 *
 * On completion the return route posts a `tranzila-return` message from
 * the iframe/popup, which we forward to `onReturn` so the parent can
 * reconcile + close. The parent decides what happens on success vs fail.
 */
export type TranzilaCheckoutModalProps = {
  iframeUrl: string;
  formFields: Record<string, string>;
  useIframeSrc: boolean;
  checkoutTarget?: "iframe" | "top" | "popup";
  /** The pre-opened popup window (popup mode). Null when blocked. */
  popup?: Window | null;
  isTrial?: boolean;
  /** Overrides the header title (e.g. for the update-card flow). */
  heading?: string;
  onClose: () => void;
  onReturn?: (status: "success" | "fail", sessionId: string) => void;
};

export function TranzilaCheckoutModal({
  iframeUrl,
  formFields,
  useIframeSrc,
  checkoutTarget = "iframe",
  popup = null,
  isTrial = false,
  heading,
  onClose,
  onReturn,
}: TranzilaCheckoutModalProps) {
  const formRef = React.useRef<HTMLFormElement>(null);
  const submittedRef = React.useRef(false);
  const returnedRef = React.useRef(false);
  const postViaForm = !useIframeSrc && Object.keys(formFields).length > 0;

  const formTarget =
    checkoutTarget === "popup"
      ? TRANZILA_POPUP_NAME
      : checkoutTarget === "top"
        ? "_self"
        : "tranzila-frame";

  React.useEffect(() => {
    if (submittedRef.current) return;
    // Popup blocked: don't submit — a form targeting a nonexistent window
    // name would spawn a new tab. The shell shows the popup-blocker hint.
    if (checkoutTarget === "popup" && !popup) return;
    submittedRef.current = true;
    if (postViaForm) {
      formRef.current?.submit();
    } else if (checkoutTarget === "top") {
      window.location.assign(iframeUrl);
    } else if (checkoutTarget === "popup" && popup) {
      popup.location.href = iframeUrl;
    }
  }, [iframeUrl, postViaForm, checkoutTarget, popup]);

  React.useEffect(() => {
    const handleReturn = onReturn;
    if (!handleReturn) return;
    function onMessage(event: MessageEvent) {
      const data = event.data as
        | { type?: string; status?: string; session?: string }
        | null;
      if (!data || data.type !== "tranzila-return") return;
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
              מאובטח באמצעות Tranzila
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
          {postViaForm ? (
            <form
              ref={formRef}
              action={iframeUrl}
              method="POST"
              target={formTarget}
              acceptCharset="UTF-8"
              style={{ display: "none" }}
            >
              {Object.entries(formFields).map(([name, value]) => (
                <input key={name} name={name} type="hidden" value={value} />
              ))}
            </form>
          ) : null}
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
          ) : (
            <iframe
              allow="payment *"
              className="h-full w-full border-0"
              name="tranzila-frame"
              src={postViaForm ? undefined : iframeUrl}
              title="Tranzila secure payment"
            />
          )}
        </div>
      </div>
    </div>
  );
}
