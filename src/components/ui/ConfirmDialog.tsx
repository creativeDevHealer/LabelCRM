"use client";

import * as React from "react";
import { ButtonSpinner } from "@/components/ui/Spinner";

/**
 * In-app confirmation dialog — the replacement for `window.confirm()`.
 *
 * The native dialog was rendering as "www.uselabel.io says …": it carries the
 * browser's own chrome and the raw domain, ignores the app's RTL/Hebrew design
 * entirely, cannot mark a destructive action as destructive, and looks to a
 * customer like a phishing prompt rather than part of Label. It also blocks the
 * main thread, so nothing can show progress while the action runs.
 *
 * Deliberately generic and in `ui/` rather than beside one caller — three
 * places were using the native dialog, and every future destructive action
 * needs the same thing.
 *
 * Behaviour: Escape and backdrop-click cancel; focus moves into the dialog on
 * open (onto CANCEL for a destructive action, so a stray Enter cannot confirm
 * it); while `busy` the dialog stays open with a spinner and cannot be
 * dismissed, so a slow server action can't be double-fired.
 */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel = "אישור",
  cancelLabel = "ביטול",
  tone = "default",
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  /** String or rich content — callers highlighting a count pass a node. */
  body: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** "danger" for irreversible/destructive actions (disconnect, delete). */
  tone?: "default" | "danger";
  /** Keeps the dialog open with a spinner while the action runs. */
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const confirmRef = React.useRef<HTMLButtonElement>(null);
  const cancelRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!open) return;
    // Move focus into the dialog so the keyboard works and a screen reader
    // lands on the action rather than the page behind.
    //
    // For a DESTRUCTIVE action the safe default is focused instead: the user
    // arrives here mid-flow, and a stray Enter should not disconnect their
    // calendar. Escape cancels either way.
    if (tone === "danger") cancelRef.current?.focus();
    else confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, busy, tone, onCancel]);

  if (!open) return null;

  // `outline-none` matters: focus is moved programmatically on open, which
  // Chrome treats as focus-visible and answers with its own thick black
  // outline — the ring below is the app's version of that affordance.
  const confirmCls =
    tone === "danger"
      ? "bg-[#B3261E] hover:bg-[#8f1e17] focus-visible:ring-[#B3261E]/40"
      : "bg-[var(--color-primary)] hover:bg-[var(--color-primary-strong)] focus-visible:ring-[var(--color-primary-soft)]";

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      // Spec 8 §22 — safe-area floors so the card never centres into the
      // home indicator (landscape) or status bar (standalone).
      className="dialog-anim-backdrop fixed inset-0 z-[220] flex items-center justify-center bg-black/40 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="dialog-anim-card w-full max-w-[420px] overflow-hidden rounded-3xl bg-white p-6 shadow-[0_20px_60px_rgba(15,17,21,0.3)]">
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className={[
              "grid h-10 w-10 shrink-0 place-items-center rounded-full",
              tone === "danger"
                ? "bg-[#FFE9E7] text-[#B3261E]"
                : "bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]",
            ].join(" ")}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 9v4" />
              <path d="M12 17h.01" />
              <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
            </svg>
          </span>

          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-semibold text-[var(--color-fg)]">
              {title}
            </h2>
            <div className="mt-1.5 text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
              {body}
            </div>
          </div>
        </div>

        <div className="mt-6 flex items-center gap-2">
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`relative inline-flex h-11 flex-1 items-center justify-center rounded-full px-5 text-[14px] font-semibold text-white outline-none transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed ${confirmCls}`}
          >
            <span className={busy ? "invisible" : ""}>{confirmLabel}</span>
            <ButtonSpinner loading={busy} />
          </button>
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="inline-flex h-11 items-center justify-center rounded-full border border-[var(--color-border)] bg-white px-5 text-[14px] font-semibold text-[var(--color-fg)] outline-none transition-colors hover:bg-[var(--color-bg-soft)] focus-visible:ring-2 focus-visible:ring-[var(--color-primary-soft)] focus-visible:ring-offset-2 disabled:opacity-60"
          >
            {cancelLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Promise-based driver for `ConfirmDialog`.
 *
 * Lets a caller keep the straight-line shape it had with `window.confirm()`:
 *
 *   if (!(await confirm({ title, body }))) return;
 *
 * rather than splitting one action across a state flag, an effect and a
 * callback. Returns the element to render plus the `confirm` function.
 */
export type ConfirmRequest = {
  title: string;
  body: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "default" | "danger";
};

export function useConfirm(): {
  confirm: (req: ConfirmRequest) => Promise<boolean>;
  dialog: React.ReactElement | null;
} {
  const [request, setRequest] = React.useState<ConfirmRequest | null>(null);
  // Held in a ref, not state: resolving is a side effect of the click, and
  // storing the resolver in state would re-render for no reason.
  const resolverRef = React.useRef<((ok: boolean) => void) | null>(null);

  const confirm = React.useCallback((req: ConfirmRequest) => {
    setRequest(req);
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  const settle = React.useCallback((ok: boolean) => {
    setRequest(null);
    resolverRef.current?.(ok);
    resolverRef.current = null;
  }, []);

  const dialog = request ? (
    <ConfirmDialog
      open
      title={request.title}
      body={request.body}
      confirmLabel={request.confirmLabel}
      cancelLabel={request.cancelLabel}
      tone={request.tone}
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
    />
  ) : null;

  return { confirm, dialog };
}
