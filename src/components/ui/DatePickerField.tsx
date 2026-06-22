"use client";

import * as React from "react";
import { DatePicker } from "@/components/ui/DatePicker";

/**
 * DatePickerField — the canonical project-wide date/datetime picker
 * trigger. Wraps `DatePicker` (the popover component) with a styled
 * button that displays the current value and opens the picker on click.
 *
 * Use this everywhere instead of `<input type="date">` / `<input
 * type="datetime-local">` so the entire app shares one pop-up
 * calendar — Hebrew, RTL, time-toggle, locale-aware.
 *
 * Props:
 *   value      — yyyy-mm-dd or full ISO ("2026-06-22T14:30") or null
 *   onChange   — receives a single iso string (date-only OR date+time
 *                joined by 'T') or null when cleared. Mirrors what a
 *                native `<input>` would emit so existing call sites
 *                can swap in with minimal change.
 *   withTime   — when true, the picker opens with the time toggle ON
 *                by default and `onChange` receives `yyyy-mm-ddTHH:MM`.
 *                Defaults to inferring from whether the incoming value
 *                contains a 'T'.
 *   hideTimeToggle — pure date-only callers can hide the clock button.
 *   placeholder — text shown in the button when value is empty.
 *   disabled   — disable the trigger (popover never opens).
 *   className  — additional classes for the trigger button.
 *   ariaLabel  — accessibility label.
 */
export type DatePickerFieldProps = {
  value: string | null;
  onChange: (iso: string | null) => void;
  withTime?: boolean;
  hideTimeToggle?: boolean;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
};

export function DatePickerField({
  value,
  onChange,
  withTime,
  hideTimeToggle = false,
  placeholder = "בחר תאריך",
  disabled = false,
  className = "",
  ariaLabel,
}: DatePickerFieldProps) {
  const btnRef = React.useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = React.useState<DOMRect | null>(null);

  // Derive date-only string + time from `value`. Accepts both
  // "yyyy-mm-dd" (date only) and "yyyy-mm-ddTHH:MM[:ss[.sss]][Z|+offset]"
  // (full ISO) so we can swap in for either `type="date"` or
  // `type="datetime-local"`.
  const { dateIso, timeStr, hasTime } = parseIso(value);

  const open = () => {
    if (disabled) return;
    const rect = btnRef.current?.getBoundingClientRect() ?? null;
    setAnchor(rect);
  };

  const display = formatDisplay(dateIso, hasTime ? timeStr : undefined);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={open}
        disabled={disabled}
        aria-label={ariaLabel ?? placeholder}
        className={
          className ||
          "inline-flex h-10 w-full items-center justify-between gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-3 text-[13px] text-[var(--color-fg)] outline-none transition-colors hover:border-[var(--color-border)] focus:border-[var(--color-primary)] disabled:cursor-not-allowed disabled:opacity-50"
        }
      >
        <CalendarGlyph />
        <span
          className={[
            "flex-1 text-right",
            display ? "" : "text-[var(--color-fg-subtle)]",
          ].join(" ")}
        >
          {display || placeholder}
        </span>
      </button>
      {anchor && (
        <DatePicker
          value={dateIso}
          time={timeStr}
          initialWithTime={withTime ?? hasTime}
          hideTimeToggle={hideTimeToggle}
          onChange={(nextDate, nextTime) => {
            if (!nextDate) {
              onChange(null);
              return;
            }
            if (nextTime) onChange(`${nextDate}T${nextTime}`);
            else onChange(nextDate);
          }}
          onClose={() => setAnchor(null)}
          anchorRect={anchor}
        />
      )}
    </>
  );
}

/* ---------------------- helpers ---------------------- */

function parseIso(v: string | null): {
  dateIso: string | null;
  timeStr: string;
  hasTime: boolean;
} {
  if (!v) return { dateIso: null, timeStr: "", hasTime: false };
  if (v.includes("T")) {
    const [d, rest] = v.split("T");
    // Trim seconds/offsets — DatePicker stores HH:MM only.
    const t = (rest ?? "").slice(0, 5);
    return { dateIso: d, timeStr: t, hasTime: true };
  }
  return { dateIso: v, timeStr: "", hasTime: false };
}

function formatDisplay(dateIso: string | null, time?: string): string {
  if (!dateIso) return "";
  // dateIso is yyyy-mm-dd; render dd/mm/yyyy for Hebrew locale.
  const [y, m, d] = dateIso.split("-");
  if (!y || !m || !d) return dateIso;
  const datePart = `${d}/${m}/${y}`;
  if (time) return `${datePart} ${time}`;
  return datePart;
}

function CalendarGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="text-[var(--color-fg-muted)]"
    >
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
}
