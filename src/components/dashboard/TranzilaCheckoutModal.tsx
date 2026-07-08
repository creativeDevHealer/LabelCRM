"use client";

import * as React from "react";

/**
 * Tranzila hosted-iframe checkout modal.
 *
 * Renders a hidden auto-submitting form that POSTs the checkout fields into
 * a same-named iframe (Tranzila's iframenew.php expects POST, not a GET
 * src). On completion the return route posts a `tranzila-return` message,
 * which we forward to `onReturn` so the parent can reconcile + close.
 */
export type TranzilaCheckoutModalProps = {
  iframeUrl: string;
  formFields: Record<string, string>;
  useIframeSrc: boolean;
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
  isTrial = false,
  heading,
  onClose,
  onReturn,
}: TranzilaCheckoutModalProps) {
  const formRef = React.useRef<HTMLFormElement>(null);
  const submittedRef = React.useRef(false);
  const postToIframe = !useIframeSrc && Object.keys(formFields).length > 0;

  React.useEffect(() => {
    if (!postToIframe || submittedRef.current) return;
    submittedRef.current = true;
    formRef.current?.submit();
  }, [iframeUrl, postToIframe]);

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
      handleReturn?.(status, sessionId);
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onReturn]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="תשלום מאובטח"
      className="dialog-anim-backdrop fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        dir="rtl"
        className="dialog-anim-card relative flex h-[640px] max-h-[90vh] w-full max-w-[520px] flex-col overflow-hidden rounded-3xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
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
            onClick={onClose}
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>

        <div className="relative flex-1 bg-white">
          {postToIframe ? (
            <form
              ref={formRef}
              action={iframeUrl}
              method="POST"
              target="tranzila-frame"
              acceptCharset="UTF-8"
              style={{ display: "none" }}
            >
              {Object.entries(formFields).map(([name, value]) => (
                <input key={name} name={name} type="hidden" value={value} />
              ))}
            </form>
          ) : null}
          <iframe
            allow="payment *"
            className="h-full w-full border-0"
            name="tranzila-frame"
            src={postToIframe ? undefined : iframeUrl}
            title="Tranzila secure payment"
          />
        </div>
      </div>
    </div>
  );
}
