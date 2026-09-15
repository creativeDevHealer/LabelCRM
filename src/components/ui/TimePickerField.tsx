"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { clampPopoverLeft, popoverBounds } from "@/lib/safe-area";

/**
 * TimePickerField — time-only sibling of DatePickerField. Renders a
 * styled trigger button that opens a popover with half-hour time slots
 * (same 30-min cadence the project-wide DatePicker uses, kept in sync
 * deliberately so the two surfaces match the user's mental model).
 *
 * Use this anywhere you'd previously use `<input type="time">` so the
 * UI stays consistent across the whole app.
 */
export function TimePickerField({
  value,
  onChange,
  disabled = false,
  placeholder = "שעה",
  className = "",
  ariaLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const btnRef = React.useRef<HTMLButtonElement>(null);
  const popRef = React.useRef<HTMLDivElement>(null);
  const selectedItemRef = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  const [coords, setCoords] = React.useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);

  const openPopover = () => {
    if (disabled) return;
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    setCoords({
      top: r.bottom + 4,
      // Spec 8 §22 — stay inside the safe area (notch in landscape).
      left: clampPopoverLeft(r.left, r.width, popoverBounds(8)),
      width: r.width,
    });
    setOpen(true);
  };

  // Close on outside click / Escape / scroll / resize.
  React.useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t)) return;
      if (popRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onScroll = () => setOpen(false);
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open]);

  // When the list opens, scroll the selected item into view so the
  // user lands on their current time, not 00:00 at the top.
  React.useEffect(() => {
    if (!open || !popRef.current || !selectedItemRef.current) return;
    const list = popRef.current;
    const item = selectedItemRef.current;
    list.scrollTop =
      item.offsetTop - list.clientHeight / 2 + item.clientHeight / 2;
  }, [open]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={openPopover}
        disabled={disabled}
        aria-label={ariaLabel ?? placeholder}
        className={
          className ||
          "inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[var(--color-border-soft)] bg-white px-3 text-[13px] font-medium text-[var(--color-fg)] outline-none transition-colors hover:border-[var(--color-border)] focus:border-[var(--color-primary)] disabled:cursor-not-allowed disabled:opacity-50"
        }
      >
        <ClockGlyph />
        <span>{value || placeholder}</span>
      </button>
      {open &&
        coords &&
        createPortal(
          <div
            ref={popRef}
            role="listbox"
            dir="rtl"
            style={{
              top: coords.top,
              left: coords.left,
              minWidth: coords.width,
              maxHeight: 260,
            }}
            className="fixed z-[100] overflow-y-auto rounded-xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            {SLOTS.map((slot) => {
              const isSelected = slot === value;
              return (
                <button
                  key={slot}
                  ref={isSelected ? selectedItemRef : undefined}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onChange(slot);
                    setOpen(false);
                  }}
                  className={[
                    "block w-full px-4 py-1.5 text-right text-[13px] transition-colors",
                    isSelected
                      ? "bg-[var(--color-primary-bg)] font-semibold text-[var(--color-primary-strong)]"
                      : "text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]",
                  ].join(" ")}
                >
                  {slot}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}

/** 48 half-hour slots: "00:00", "00:30", … "23:30". Matches the
 *  DatePicker's internal time list so the two stay in sync. */
const SLOTS: string[] = (() => {
  const out: string[] = [];
  for (let h = 0; h < 24; h++) {
    for (const m of [0, 30]) {
      out.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
    }
  }
  return out;
})();

function ClockGlyph() {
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
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}
