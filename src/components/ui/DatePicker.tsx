"use client";

import * as React from "react";
import { createPortal } from "react-dom";

/** Hebrew month names (Jan–Dec). */
const MONTHS = [
  "ינואר",
  "פברואר",
  "מרץ",
  "אפריל",
  "מאי",
  "יוני",
  "יולי",
  "אוגוסט",
  "ספטמבר",
  "אוקטובר",
  "נובמבר",
  "דצמבר",
];

/** Hebrew weekday abbreviations Sun→Sat (matching Date.getDay() = 0..6). */
const WEEKDAY_LETTERS = ["א'", "ב'", "ג'", "ד'", "ה'", "ו'", "ש'"];

/** Format yyyy-mm-dd, robust against Date.toISOString() timezone drift. */
function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function fmtDateDisplay(d: Date): string {
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

type DatePickerProps = {
  value: string | null;
  time?: string;
  onChange: (isoDate: string | null, time?: string) => void;
  onClose: () => void;
  anchorRect: DOMRect | null;
};

/**
 * Custom Hebrew RTL date+time picker rendered as a portal-anchored popover.
 *
 * Layout (per design):
 *   [clock icon]                              [היום]
 *   [time HH:MM]   |   [date DD/MM/YYYY]
 *   <prev          מרץ 2026                next>
 *   day-of-week headers (RTL: א' on right)
 *   6×7 grid of date cells; selected cell is a filled dark square.
 */
export function DatePicker({
  value,
  time = "09:00",
  onChange,
  onClose,
  anchorRect,
}: DatePickerProps) {
  const selected = value ? new Date(value) : null;
  const today = new Date();

  // The month currently shown in the grid (1st of month, no time).
  const [view, setView] = React.useState<Date>(() => {
    const base = selected ?? today;
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const [draftTime, setDraftTime] = React.useState(time);

  const menuRef = React.useRef<HTMLDivElement>(null);

  // Close on outside click / Escape / scroll / resize.
  React.useEffect(() => {
    const onPointer = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onClose, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onClose, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  if (!anchorRect) return null;

  const year = view.getFullYear();
  const month = view.getMonth(); // 0..11
  const firstOfMonth = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const startDow = firstOfMonth.getDay(); // 0 = Sun

  // Build 6 rows × 7 cols (42 cells), padded with prev/next month days.
  const prevMonthDays = new Date(year, month, 0).getDate();
  const cells: { date: Date; inMonth: boolean }[] = [];
  for (let i = startDow - 1; i >= 0; i--) {
    cells.push({
      date: new Date(year, month - 1, prevMonthDays - i),
      inMonth: false,
    });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ date: new Date(year, month, d), inMonth: true });
  }
  while (cells.length < 42) {
    const last = cells[cells.length - 1].date;
    cells.push({
      date: new Date(
        last.getFullYear(),
        last.getMonth(),
        last.getDate() + 1,
      ),
      inMonth: false,
    });
  }

  const isSameDay = (a: Date, b: Date | null) =>
    !!b &&
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  const isToday = (d: Date) => isSameDay(d, today);

  const goPrev = () => setView(new Date(year, month - 1, 1));
  const goNext = () => setView(new Date(year, month + 1, 1));
  const goToday = () => {
    setView(new Date(today.getFullYear(), today.getMonth(), 1));
    onChange(toIsoDate(today), draftTime);
  };
  const pickDay = (d: Date) => onChange(toIsoDate(d), draftTime);

  // Anchor to the LEFT of the trigger (picker pops out sideways). Its right
  // edge sits flush against the trigger's left edge; if it would clip the
  // viewport, flip to the right side instead. Clamp the vertical position so
  // the bottom of the panel never goes below the viewport.
  const PANEL_WIDTH = 320;
  const PANEL_HEIGHT = 440;
  const GAP = 8;
  const VIEWPORT_MARGIN = 8;
  const fitsLeft = anchorRect.left - PANEL_WIDTH - GAP >= VIEWPORT_MARGIN;
  const left = fitsLeft
    ? anchorRect.left - PANEL_WIDTH - GAP
    : Math.min(
        anchorRect.right + GAP,
        window.innerWidth - PANEL_WIDTH - VIEWPORT_MARGIN,
      );
  // Prefer top-aligned with the trigger, but slide up if it would overflow.
  let top = anchorRect.top;
  const maxTop = window.innerHeight - PANEL_HEIGHT - VIEWPORT_MARGIN;
  if (top > maxTop) top = maxTop;
  if (top < VIEWPORT_MARGIN) top = VIEWPORT_MARGIN;

  return createPortal(
    <div
      ref={menuRef}
      dir="rtl"
      role="dialog"
      aria-label="בחירת תאריך"
      style={{ top, left, width: PANEL_WIDTH }}
      className="dialog-anim-card fixed z-[100] rounded-2xl border border-[var(--color-border-soft)] bg-white p-3 shadow-[0_20px_60px_rgba(15,17,21,0.18)]"
    >
      {/* Top toolbar: 'היום' on the right, clock on the left */}
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          onClick={goToday}
          className="rounded-xl border border-[var(--color-border-soft)] bg-white px-4 py-1.5 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
        >
          היום
        </button>
        <button
          type="button"
          aria-label="שעון"
          className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--color-primary-bg)] text-[var(--color-primary)]"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </svg>
        </button>
      </div>

      {/* Date display on the right, time input on the left, divider between */}
      <div className="mb-3 flex h-11 items-center rounded-xl border border-[var(--color-primary-soft)] bg-white">
        <button
          type="button"
          className="h-full flex-1 text-center text-[14px] text-[var(--color-fg-muted)]"
        >
          {selected ? fmtDateDisplay(selected) : "—"}
        </button>
        <span className="h-5 w-px bg-[var(--color-border-soft)]" />
        <input
          type="time"
          dir="ltr"
          value={draftTime}
          onChange={(e) => {
            setDraftTime(e.target.value);
            if (selected) onChange(toIsoDate(selected), e.target.value);
          }}
          className="h-full w-1/2 bg-transparent px-3 text-center text-[14px] text-[var(--color-fg)] outline-none [&::-webkit-calendar-picker-indicator]:hidden"
        />
      </div>

      {/* Month nav */}
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          onClick={goNext}
          aria-label="חודש הבא"
          className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>
        <h3 className="text-[15px] font-bold text-[var(--color-fg)]">
          {MONTHS[month]} {year}
        </h3>
        <button
          type="button"
          onClick={goPrev}
          aria-label="חודש קודם"
          className="grid h-8 w-8 place-items-center rounded-lg border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>
      </div>

      {/* Day-of-week headers (Sun..Sat in DOM; RTL renders א' rightmost). */}
      <div className="mb-1 grid grid-cols-7 text-center text-[12px] font-medium text-[var(--color-fg-muted)]">
        {WEEKDAY_LETTERS.map((d) => (
          <div key={d} className="py-1">
            {d}
          </div>
        ))}
      </div>

      {/* Date grid */}
      <div className="grid grid-cols-7 gap-0.5">
        {cells.map(({ date, inMonth }, i) => {
          const sel = isSameDay(date, selected);
          const todayCell = isToday(date) && !sel;
          return (
            <button
              key={i}
              type="button"
              onClick={() => pickDay(date)}
              className={[
                "grid h-9 place-items-center rounded-xl text-[13px] transition-colors",
                sel
                  ? "bg-[var(--color-fg)] font-bold text-white"
                  : todayCell
                    ? "font-bold text-[var(--color-primary-strong)]"
                    : inMonth
                      ? "text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]"
                      : "text-[var(--color-fg-subtle)] hover:bg-[var(--color-bg-soft)]",
              ].join(" ")}
            >
              {date.getDate()}
            </button>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}
