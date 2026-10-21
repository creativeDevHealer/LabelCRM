"use client";

import * as React from "react";
import { SpinnerIcon } from "@/components/icons";
import {
  type Calendar,
  CALENDAR_COLOR_PALETTE,
} from "@/lib/db/calendar-types";

/** "יומן חדש" / "עריכת יומן" — calendar create + edit dialog. */
export function NewCalendarDialog({
  initial,
  onClose,
  onSave,
}: {
  initial?: Calendar;
  onClose: () => void;
  onSave: (input: {
    name: string;
    color: string;
    teamLabel: string;
  }) =>
    | Promise<{ error?: string } | void>
    | { error?: string }
    | void;
}) {
  const [name, setName] = React.useState(initial?.name ?? "");
  const [color, setColor] = React.useState(
    initial?.color ?? CALENDAR_COLOR_PALETTE[0],
  );
  const [teamLabel, setTeamLabel] = React.useState(initial?.teamLabel ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("יש להזין שם יומן");
      return;
    }
    setSubmitting(true);
    setError(null);
    const result = await onSave({
      name: trimmed,
      color,
      teamLabel: teamLabel.trim(),
    });
    setSubmitting(false);
    if (result && "error" in result && result.error) {
      setError(result.error);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex w-full max-w-[460px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-6 py-4">
          <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
            {initial ? "עריכת יומן" : "יומן חדש"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-8 w-8 place-items-center rounded-full text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>

        <div className="space-y-5 px-6 py-5">
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-[var(--color-fg)]">
              שם היומן
            </span>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="לדוגמה: יומן צוות מכירות"
              className="h-11 w-full rounded-xl bg-[var(--color-bg-soft)]/60 px-4 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:ring-2 focus:ring-[var(--color-primary)]"
            />
          </label>

          <div>
            <span className="mb-2 block text-[13px] font-medium text-[var(--color-fg)]">
              צבע
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {CALENDAR_COLOR_PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  aria-label={c}
                  aria-pressed={color === c}
                  className={[
                    "grid h-8 w-8 place-items-center rounded-full transition-transform hover:scale-110",
                    color === c ? "ring-2 ring-[var(--color-fg)] ring-offset-2" : "",
                  ].join(" ")}
                  style={{ backgroundColor: c }}
                >
                  {color === c && (
                    <svg width="14" height="14" viewBox="0 0 12 12" fill="none">
                      <path
                        d="M2.5 6.3 4.8 8.6 9.5 3.4"
                        stroke="white"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </button>
              ))}
            </div>
          </div>

          <label className="block">
            <span className="mb-1.5 block text-[13px] font-medium text-[var(--color-fg)]">
              צוות / הרשאות (אופציונלי)
            </span>
            <input
              value={teamLabel}
              onChange={(e) => setTeamLabel(e.target.value)}
              placeholder="לדוגמה: צוות שיווק, צוות פיתוח"
              className="h-11 w-full rounded-xl bg-[var(--color-bg-soft)]/60 px-4 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:ring-2 focus:ring-[var(--color-primary)]"
            />
          </label>
        </div>

        <div className="flex items-center justify-end gap-4 border-t border-[var(--color-border-soft)] px-6 py-4">
          {error && (
            <span className="me-auto text-[13px] font-medium text-[#FF2056]">
              {error}
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="text-[14px] font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
          >
            ביטול
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={submitting}
            aria-busy={submitting || undefined}
            className="relative h-11 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <span className={submitting ? "invisible" : ""}>
              {initial ? "שמור שינויים" : "שמור"}
            </span>
            {submitting && (
              <span
                aria-hidden="true"
                className="absolute inset-0 grid place-items-center"
              >
                <SpinnerIcon size={18} />
              </span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
