"use client";

import * as React from "react";
import { raiseLimitDialog } from "@/lib/entitlements/limit-signal";

/**
 * Project-wide ephemeral toast.
 *
 * Two visual states match the original Contacts/Tasks design that the
 * client signed off on — pixel-identical regardless of where the toast
 * fires from:
 *
 *   - "success" (default): GREEN pill (#B8FFD9). When an `onUndo`
 *     callback is provided, an extra "ביטל הפעולה" outline button
 *     appears just before the X. When NOT provided, the same green
 *     pill shows just the check + message + X (image 2 from the spec).
 *
 *   - "error": RED pill (#FFE0E2) with an X icon (not check). Used for
 *     failures; no undo button.
 *
 * The visual differences between "with undo" and "without undo" are
 * intentionally minimal — they're the same green color, same icon,
 * same shape — only the button between message and close changes.
 */
export type ToastVariant = "success" | "error";

export type ToastProps = {
  message: string;
  variant?: ToastVariant;
  /** When provided AND variant === "success", renders the
   *  "ביטל הפעולה" button. Click invokes the callback then dismisses. */
  onUndo?: () => void | Promise<void>;
  /** Label of the undo button (default "ביטל הפעולה"). The Recycle Bin
   *  toast uses "ביטול". */
  undoLabel?: string;
  /** Close-button click handler (X). */
  onDismiss: () => void;
};

export function Toast({
  message,
  variant = "success",
  onUndo,
  undoLabel = "ביטל הפעולה",
  onDismiss,
}: ToastProps) {
  const showUndo = variant === "success" && !!onUndo;
  const isError = variant === "error";

  return (
    <div
      role="status"
      dir="rtl"
      className={[
        // Spec 8 §22 — the design's 380px minimum, capped to the viewport
        // minus a 16px gutter each side: a flat 380px overflowed a 375px phone.
        "dialog-anim-card pointer-events-auto flex min-w-[min(380px,calc(100vw-32px))] items-center gap-3 rounded-[10px] px-4 py-2 shadow-[0_8px_24px_rgba(15,17,21,0.16)]",
        isError ? "bg-[#FFE0E2]" : "bg-[#B8FFD9]",
      ].join(" ")}
    >
      {/* Icon — check (success) or X (error). Right-aligned at RTL start. */}
      <span
        className={[
          "grid h-5 w-5 shrink-0 place-items-center rounded-full border-[1.5px] bg-white",
          isError
            ? "border-[#FF2056] text-[#FF2056]"
            : "border-[#1FC77A] text-[#1FC77A]",
        ].join(" ")}
      >
        {isError ? <XIcon /> : <CheckIcon />}
      </span>

      <span className="text-[13px] font-bold text-[var(--color-fg)]">
        {message}
      </span>

      {/* Spacer pushes the action buttons to the LTR end (visual left in RTL). */}
      <div className="flex-1" />

      {showUndo && (
        <button
          type="button"
          onClick={async () => {
            await onUndo!();
            onDismiss();
          }}
          className="rounded-[8px] border border-[#3F8F63]/40 bg-transparent px-3 py-1 text-[12px] font-medium text-[var(--color-fg)] transition-colors hover:bg-white/40"
        >
          {undoLabel}
        </button>
      )}

      <button
        type="button"
        onClick={onDismiss}
        aria-label="סגור"
        className="grid h-5 w-5 shrink-0 place-items-center text-[var(--color-fg)] transition-opacity hover:opacity-60"
      >
        <CloseGlyph />
      </button>
    </div>
  );
}

/* ---------------------- Toaster container ---------------------- */

/**
 * Fixed-position wrapper. Anchors at top-center (`top-6`, `z-[80]`)
 * matching the original Contacts/Tasks layout exactly.
 *
 * Spec 8 §22 — the 24px top and 16px side gutters are floors: on an iPhone
 * the toast drops below the status bar (standalone) and stays clear of the
 * landscape notch. Everywhere else env() is 0 and the position is unchanged.
 */
export function Toaster({ children }: { children: React.ReactNode }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[max(1.5rem,calc(env(safe-area-inset-top)+0.5rem))] z-[80] flex justify-center pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]">
      {children}
    </div>
  );
}

/* ---------------------- useToast hook ---------------------- */

/**
 * Convenience hook — one toast at a time per component, auto-dismiss
 * timing built in. Default: 3000ms (matches UNDO_MS), or 6000ms when
 * onUndo is provided so the user has time to click undo.
 *
 *   const { toast, showToast, dismissToast } = useToast();
 *   showToast("נשמר בהצלחה");
 *   showToast({ message: "הושלם", onUndo: () => revert() });
 *   showToast({ message: "שגיאה", variant: "error" });
 */
export type ShowToastOpts =
  | string
  | {
      message: string;
      variant?: ToastVariant;
      onUndo?: () => void | Promise<void>;
      undoLabel?: string;
      durationMs?: number;
    };

export function useToast() {
  const [toast, setToast] = React.useState<{
    message: string;
    variant: ToastVariant;
    onUndo?: () => void | Promise<void>;
    undoLabel?: string;
  } | null>(null);
  const timerRef = React.useRef<number | null>(null);

  const clearTimer = React.useCallback(() => {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const dismissToast = React.useCallback(() => {
    clearTimer();
    setToast(null);
  }, [clearTimer]);

  const showToast = React.useCallback(
    (opts: ShowToastOpts) => {
      const message = typeof opts === "string" ? opts : opts.message;

      // Dev Corrections §9 — a plan-limit error is not a toast, it is a
      // dialog with an upgrade CTA. Intercepted here rather than at each call
      // site because every view's error path already funnels through this
      // hook (`setErrorToast` wraps it), which makes this the one place that
      // sees all of them. Anything that is not a limit error falls straight
      // through unchanged.
      if (raiseLimitDialog(message)) return;

      clearTimer();
      const parsed: {
        message: string;
        variant: ToastVariant;
        onUndo?: () => void | Promise<void>;
        undoLabel?: string;
        durationMs?: number;
      } =
        typeof opts === "string"
          ? { message: opts, variant: "success" }
          : { variant: "success", ...opts };
      setToast({
        message: parsed.message,
        variant: parsed.variant,
        onUndo: parsed.onUndo,
        ...(parsed.undoLabel ? { undoLabel: parsed.undoLabel } : {}),
      });
      const ms = parsed.durationMs ?? (parsed.onUndo ? 6000 : 3000);
      timerRef.current = window.setTimeout(() => setToast(null), ms);
    },
    [clearTimer],
  );

  React.useEffect(() => () => clearTimer(), [clearTimer]);

  return { toast, showToast, dismissToast };
}

/* ---------------------- Glyphs ---------------------- */

function CheckIcon() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function XIcon() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

function CloseGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}
