"use client";

import * as React from "react";
import { changePasswordAction } from "@/app/dashboard/profile/actions";
import { ButtonSpinner } from "@/components/ui/Spinner";

/**
 * Set / change the signed-in user's password.
 *
 *   - Password-based accounts → "שינוי סיסמה": two side-by-side fields
 *     (current + new), current is verified server-side.
 *   - OAuth-only accounts (Google, etc.) → "הגדרת סיסמה": single field
 *     for the new password. Setting one lets them also sign in with
 *     email+password going forward; the Google identity stays linked.
 */
export function ProfileSecurityTab({
  hasPassword,
}: {
  hasPassword: boolean;
}) {
  const [current, setCurrent] = React.useState("");
  const [next, setNext] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [showCurrent, setShowCurrent] = React.useState(false);
  const [showNext, setShowNext] = React.useState(false);
  const [showConfirm, setShowConfirm] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);

  // Confirm-vs-new mismatch is surfaced as an inline message under the
  // confirm field rather than the global error space, so the user can
  // tell which field is wrong at a glance. The Save button is also
  // disabled while they don't match.
  const confirmMismatch = confirm.length > 0 && confirm !== next;

  const handleSave = async () => {
    setSubmitting(true);
    setError(null);
    setDone(false);
    if (next !== confirm) {
      setSubmitting(false);
      setError("הסיסמה החדשה ואישור הסיסמה אינם תואמים");
      return;
    }
    const res = await changePasswordAction(current, next);
    setSubmitting(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    setCurrent("");
    setNext("");
    setConfirm("");
    setDone(true);
  };

  // Save needs: new password ≥ 8, confirm matches, plus (for password
  // accounts) a non-empty current password.
  const newAndConfirmValid =
    next.length >= 8 && confirm.length >= 8 && next === confirm;
  const canSave = hasPassword
    ? current.length > 0 && newAndConfirmValid && !submitting
    : newAndConfirmValid && !submitting;

  const title = hasPassword ? "שינוי סיסמה" : "הגדרת סיסמה";
  const description =
    "מומלץ להשתמש בסיסמה חזקה המשלבת אותיות, מספרים ותווים מיוחדים.";
  // Idle-state label only — the spinner replaces this text entirely
  // while submitting, so we don't need a "מעדכן…" / "שומר…" variant.
  const buttonLabel = hasPassword ? "עדכן סיסמה" : "הגדר סיסמה";
  const doneMessage = hasPassword ? "הסיסמה עודכנה" : "הסיסמה הוגדרה";

  return (
    <div className="space-y-6 p-4 sm:p-8">
      <header className="border-b border-[var(--color-border-soft)] pb-4 text-right">
        <h2 className="text-[20px] font-bold text-[var(--color-fg)]">
          אבטחה והרשאות
        </h2>
      </header>

      <div className="rounded-2xl bg-[var(--color-bg-soft)]/50 p-4 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-[var(--color-primary-strong)] shadow-[0_2px_8px_rgba(15,17,21,0.06)]">
            <LockGlyph />
          </span>
          <div className="min-w-0 flex-1 text-right">
            <h3 className="text-[15px] font-bold text-[var(--color-fg)]">
              {title}
            </h3>
            <p className="mt-1 text-[12.5px] text-[var(--color-fg-muted)]">
              {description}
            </p>
          </div>
        </div>

        {/* Layout:
             - Password account: row 1 = current password (full row),
               row 2 = new + confirm side-by-side.
             - OAuth-only account: single row with new + confirm
               side-by-side. */}
        <div className="mt-5 space-y-4">
          {hasPassword && (
            <Field label="סיסמה נוכחית">
              <PasswordInput
                value={current}
                onChange={setCurrent}
                show={showCurrent}
                onToggleShow={() => setShowCurrent((s) => !s)}
                placeholder="********"
                autoComplete="current-password"
              />
            </Field>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="סיסמה חדשה">
              <PasswordInput
                value={next}
                onChange={setNext}
                show={showNext}
                onToggleShow={() => setShowNext((s) => !s)}
                placeholder="לפחות 8 תווים"
                autoComplete="new-password"
              />
            </Field>
            <Field label="אישור סיסמה חדשה">
              <PasswordInput
                value={confirm}
                onChange={setConfirm}
                show={showConfirm}
                onToggleShow={() => setShowConfirm((s) => !s)}
                placeholder="הזן שוב את הסיסמה החדשה"
                autoComplete="new-password"
                invalid={confirmMismatch}
              />
              {confirmMismatch && (
                <span className="mt-1 block text-right text-[12px] font-medium text-[#FF2056]">
                  הסיסמאות אינן תואמות
                </span>
              )}
            </Field>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between">
          {error ? (
            <span className="text-[13px] font-medium text-[#FF2056]">
              {error}
            </span>
          ) : done ? (
            <span className="text-[13px] font-medium text-[var(--color-primary-strong)]">
              {doneMessage}
            </span>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={!canSave}
            aria-busy={submitting || undefined}
            className="relative inline-flex h-11 items-center gap-2 rounded-2xl bg-[#0F1115] px-6 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className={submitting ? "invisible" : ""}>{buttonLabel}</span>
            <ButtonSpinner loading={submitting} />
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block text-right">
      <span className="mb-1.5 block text-[12.5px] font-medium text-[var(--color-fg-muted)]">
        {label}
      </span>
      {children}
    </label>
  );
}

function PasswordInput({
  value,
  onChange,
  show,
  onToggleShow,
  placeholder,
  autoComplete,
  invalid,
}: {
  value: string;
  onChange: (v: string) => void;
  show: boolean;
  onToggleShow: () => void;
  placeholder: string;
  autoComplete?: string;
  /** When true the input renders with a red ring instead of the default
   *  border, signalling validation failure (e.g. confirm mismatch). */
  invalid?: boolean;
}) {
  return (
    <div
      className={[
        "relative h-11 rounded-xl bg-white ring-1 transition-shadow focus-within:ring-1",
        invalid
          ? "ring-[#FF2056] focus-within:ring-[#FF2056]"
          : "ring-[var(--color-border-soft)] focus-within:ring-[var(--color-primary)]",
      ].join(" ")}
    >
      <input
        dir="ltr"
        type={show ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className="h-full w-full rounded-xl bg-transparent pl-12 pr-4 text-right text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)]"
      />
      <button
        type="button"
        onClick={onToggleShow}
        aria-label={show ? "הסתר סיסמה" : "הצג סיסמה"}
        className="absolute inset-y-0 left-2 grid w-8 place-items-center text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
      >
        {show ? <EyeOffGlyph /> : <EyeGlyph />}
      </button>
    </div>
  );
}

function LockGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

function EyeGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
      <path d="M1 1l22 22" />
    </svg>
  );
}
