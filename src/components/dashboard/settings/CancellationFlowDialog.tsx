"use client";

import * as React from "react";
import { ButtonSpinner } from "@/components/ui/Spinner";
import {
  CANCELLATION_REASONS,
  CANCELLED_COPY,
  RETENTION_ACCEPTED_COPY,
  RETENTION_COPY,
  SURVEY_COPY,
  type CancellationStep,
} from "@/lib/billing/cancellation";
import {
  acceptRetentionOfferAction,
  beginCancellationAction,
  completeCancellationAction,
} from "@/app/dashboard/settings/cancellation-actions";

/**
 * The cancellation flow — Dev Corrections §13, §15.
 *
 * §13: "When a user requests subscription cancellation, do not immediately
 * cancel. First open the cancellation flow."
 *
 * Four states, driven by the SERVER's answer rather than by local branching:
 *
 *   survey     §13 step 1 — reason + optional free text.
 *   retention  §15 — the free-month offer. Reached only when the server says
 *              it applies; §16 makes that a once-per-subscription decision the
 *              client must not be able to re-roll by reopening the dialog.
 *   accepted   §15 accepted — subscription continues.
 *   cancelled  §13/§15 declined — renewal stopped.
 *
 * A survey whose answer is "no offer applies" goes straight from `survey` to
 * `cancelled` in one round-trip, so a customer who has already used their free
 * month is never shown an offer we would refuse to honour.
 */
export function CancellationFlowDialog({
  open,
  onClose,
  onFinished,
}: {
  open: boolean;
  onClose: () => void;
  /** Fired after any terminal state so the caller can refetch billing. */
  onFinished: () => void;
}) {
  const [step, setStep] = React.useState<CancellationStep>("survey");
  const [cancellationId, setCancellationId] = React.useState("");
  const [reason, setReason] = React.useState<string>("");
  const [otherText, setOtherText] = React.useState("");
  const [feedback, setFeedback] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Reset whenever the dialog reopens: a second cancellation attempt is a new
  // attempt, and leaving the previous one's id in state would update the wrong
  // row.
  React.useEffect(() => {
    if (!open) return;
    setStep("survey");
    setCancellationId("");
    setReason("");
    setOtherText("");
    setFeedback("");
    setError(null);
    setBusy(false);
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, busy, step]);

  const close = () => {
    if (busy) return;
    // Anything past the survey has already changed server state, so closing
    // must tell the caller to refetch rather than silently leaving stale
    // billing details on screen.
    if (step !== "survey") onFinished();
    onClose();
  };

  if (!open) return null;

  const submitSurvey = async () => {
    if (!reason) {
      setError("יש לבחור סיבת ביטול.");
      return;
    }
    setBusy(true);
    setError(null);
    // §13 — the "אחר" free text and the optional follow-up are one field on
    // the row; keeping them apart in the UI and joined in storage is what lets
    // §14's "free text feedback" be a single readable answer.
    const parts = [reason === "other" ? otherText.trim() : "", feedback.trim()]
      .filter(Boolean)
      .join("\n\n");
    const res = await beginCancellationAction({ reason, feedback: parts });
    setBusy(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    setCancellationId(res.cancellationId);
    setStep(res.step);
    if (res.step === "cancelled") onFinished();
  };

  const acceptOffer = async () => {
    setBusy(true);
    setError(null);
    const res = await acceptRetentionOfferAction(cancellationId);
    setBusy(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    setStep(res.step);
    onFinished();
  };

  const declineOffer = async () => {
    setBusy(true);
    setError(null);
    const res = await completeCancellationAction(cancellationId);
    setBusy(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    setStep(res.step);
    onFinished();
  };

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label={SURVEY_COPY.title}
      className="dialog-anim-backdrop fixed inset-0 z-[230] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="dialog-anim-card flex max-h-[calc(100dvh-64px)] w-full max-w-[520px] flex-col overflow-hidden rounded-3xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.3)]">
        <div className="scrollbar-modern flex-1 overflow-y-auto p-6 sm:p-7">
          {step === "survey" && (
            <>
              <h2 className="text-[19px] font-bold text-[var(--color-fg)]">
                {SURVEY_COPY.title}
              </h2>
              <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--color-fg-muted)]">
                {SURVEY_COPY.description}
              </p>

              <fieldset className="mt-5">
                <legend className="text-[14px] font-semibold text-[var(--color-fg)]">
                  {SURVEY_COPY.question}
                </legend>
                <div className="mt-3 flex flex-col gap-1.5">
                  {CANCELLATION_REASONS.map((r) => (
                    <label
                      key={r.value}
                      className={[
                        "flex cursor-pointer items-center gap-3 rounded-2xl border px-4 py-3 text-[13.5px] transition-colors",
                        reason === r.value
                          ? "border-[var(--color-primary)] bg-[var(--color-primary-bg)] font-semibold text-[var(--color-fg)]"
                          : "border-[var(--color-border-soft)] text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]",
                      ].join(" ")}
                    >
                      <input
                        type="radio"
                        name="cancel-reason"
                        value={r.value}
                        checked={reason === r.value}
                        onChange={() => setReason(r.value)}
                        className="h-4 w-4 accent-[var(--color-primary)]"
                      />
                      <span>{r.label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {/* §13 — the open text field appears only for "אחר". */}
              {reason === "other" && (
                <textarea
                  value={otherText}
                  onChange={(e) => setOtherText(e.target.value)}
                  rows={2}
                  placeholder={SURVEY_COPY.otherPlaceholder}
                  className="mt-3 w-full resize-none rounded-2xl border border-[var(--color-border)] px-4 py-3 text-[13.5px] outline-none focus:border-[var(--color-primary)]"
                />
              )}

              <label className="mt-5 block text-[14px] font-semibold text-[var(--color-fg)]">
                {SURVEY_COPY.followUp}
              </label>
              <textarea
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                rows={3}
                className="mt-2 w-full resize-none rounded-2xl border border-[var(--color-border)] px-4 py-3 text-[13.5px] outline-none focus:border-[var(--color-primary)]"
              />
            </>
          )}

          {step === "retention" && (
            <>
              <h2 className="text-[19px] font-bold text-[var(--color-fg)]">
                {RETENTION_COPY.title}
              </h2>
              <p className="mt-2.5 text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
                {RETENTION_COPY.description}
              </p>
            </>
          )}

          {step === "accepted" && (
            <>
              <h2 className="text-[19px] font-bold text-[var(--color-fg)]">
                {RETENTION_ACCEPTED_COPY.title}
              </h2>
              <p className="mt-2.5 text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
                {RETENTION_ACCEPTED_COPY.description}
              </p>
            </>
          )}

          {step === "cancelled" && (
            <>
              <h2 className="text-[19px] font-bold text-[var(--color-fg)]">
                {CANCELLED_COPY.title}
              </h2>
              <p className="mt-2.5 text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
                {CANCELLED_COPY.description}
              </p>
            </>
          )}

          {error && (
            <p
              role="alert"
              className="mt-4 rounded-2xl bg-[#FFF1F0] px-4 py-3 text-[13px] font-medium text-[#B3261E]"
            >
              {error}
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-col gap-2 border-t border-[var(--color-border-soft)] p-5 sm:flex-row-reverse sm:items-center">
          {step === "survey" && (
            <>
              <button
                type="button"
                onClick={() => void submitSurvey()}
                disabled={busy}
                className="relative inline-flex h-11 items-center justify-center rounded-full bg-[var(--color-primary)] px-6 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:opacity-60 sm:min-w-[140px]"
              >
                <span className={busy ? "invisible" : ""}>
                  {SURVEY_COPY.submit}
                </span>
                <ButtonSpinner loading={busy} />
              </button>
              <button
                type="button"
                onClick={close}
                disabled={busy}
                className="inline-flex h-11 items-center justify-center rounded-full border border-[var(--color-border)] bg-white px-6 text-[14px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-60"
              >
                {SURVEY_COPY.back}
              </button>
            </>
          )}

          {step === "retention" && (
            <>
              <button
                type="button"
                onClick={() => void acceptOffer()}
                disabled={busy}
                className="relative inline-flex h-11 flex-1 items-center justify-center rounded-full bg-[var(--color-primary)] px-6 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:opacity-60"
              >
                <span className={busy ? "invisible" : ""}>
                  {RETENTION_COPY.accept}
                </span>
                <ButtonSpinner loading={busy} />
              </button>
              <button
                type="button"
                onClick={() => void declineOffer()}
                disabled={busy}
                className="inline-flex h-11 items-center justify-center rounded-full px-5 text-[13.5px] font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)] disabled:opacity-60"
              >
                {RETENTION_COPY.decline}
              </button>
            </>
          )}

          {(step === "accepted" || step === "cancelled") && (
            <button
              type="button"
              onClick={close}
              className="inline-flex h-11 items-center justify-center rounded-full bg-[var(--color-primary)] px-6 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] sm:min-w-[140px]"
            >
              {step === "accepted"
                ? RETENTION_ACCEPTED_COPY.close
                : CANCELLED_COPY.close}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
