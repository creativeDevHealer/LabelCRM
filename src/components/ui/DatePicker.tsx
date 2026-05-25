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

const TIME_SLOTS = Array.from({ length: 48 }, (_, i) => {
  const h = Math.floor(i / 2);
  const m = i % 2 === 0 ? "00" : "30";
  return `${String(h).padStart(2, "0")}:${m}`;
});

function snapTimeToSlot(time: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!match) return "09:00";
  const mins = Math.min(1439, Number(match[1]) * 60 + Number(match[2]));
  const slot = Math.round(mins / 30) * 30;
  const h = Math.floor(slot / 60) % 24;
  const m = slot % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

type DatePickerProps = {
  value: string | null;
  time?: string;
  onChange: (isoDate: string | null, time?: string) => void;
  onClose: () => void;
  anchorRect: DOMRect | null;
};

type PanelMode = "days" | "months" | "years";

function NavArrowBtn({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--color-border-soft)] bg-white text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
    >
      {children}
    </button>
  );
}

function ChevronLeft() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

function ChevronRight() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}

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
  const [draftTime, setDraftTime] = React.useState(() => snapTimeToSlot(time));
  const [timeOpen, setTimeOpen] = React.useState(false);
  const [panelMode, setPanelMode] = React.useState<PanelMode>("days");
  const [decadeStart, setDecadeStart] = React.useState(() => {
    const y = (selected ?? today).getFullYear();
    return Math.floor(y / 10) * 10;
  });

  const menuRef = React.useRef<HTMLDivElement>(null);
  const timeListRef = React.useRef<HTMLUListElement>(null);
  const selectedTimeRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    setDraftTime(snapTimeToSlot(time));
  }, [time]);

  React.useEffect(() => {
    if (!timeOpen || !timeListRef.current || !selectedTimeRef.current) return;
    const list = timeListRef.current;
    const item = selectedTimeRef.current;
    list.scrollTop =
      item.offsetTop - list.clientHeight / 2 + item.clientHeight / 2;
  }, [timeOpen]);

  const applyTime = (next: string) => {
    setDraftTime(next);
    const dateIso = value ?? toIsoDate(selected ?? today);
    onChange(dateIso, next);
    setTimeOpen(false);
  };

  // Close on outside click / Escape / scroll / resize.
  React.useEffect(() => {
    const onPointer = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (timeOpen) {
        setTimeOpen(false);
        return;
      }
      if (panelMode === "years") {
        setPanelMode("months");
        return;
      }
      if (panelMode === "months") {
        setPanelMode("days");
        return;
      }
      onClose();
    };
    const onScroll = (e: Event) => {
      const t = e.target;
      if (t instanceof Node && menuRef.current?.contains(t)) return;
      onClose();
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose, timeOpen, panelMode]);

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

  const goPrevMonth = () => setView(new Date(year, month - 1, 1));
  const goNextMonth = () => setView(new Date(year, month + 1, 1));
  const goPrevYear = () => setView(new Date(year - 1, month, 1));
  const goNextYear = () => setView(new Date(year + 1, month, 1));

  const goToday = () => {
    setView(new Date(today.getFullYear(), today.getMonth(), 1));
    setPanelMode("days");
    setTimeOpen(false);
    onChange(toIsoDate(today), draftTime);
  };
  const pickDay = (d: Date) => {
    setTimeOpen(false);
    onChange(toIsoDate(d), draftTime);
  };
  const pickMonth = (monthIndex: number) => {
    setView(new Date(year, monthIndex, 1));
    setPanelMode("days");
  };
  const pickYear = (y: number) => {
    setView(new Date(y, month, 1));
    setDecadeStart(Math.floor(y / 10) * 10);
    setPanelMode("months");
  };

  const decadeYears = Array.from({ length: 16 }, (_, i) => decadeStart - 2 + i);

  const headerLabel =
    panelMode === "days"
      ? `${MONTHS[month]} ${year}`
      : panelMode === "months"
        ? String(year)
        : `${decadeStart} - ${decadeStart + 9}`;

  const onHeaderClick = () => {
    setTimeOpen(false);
    if (panelMode === "days") setPanelMode("months");
    else if (panelMode === "months") {
      setDecadeStart(Math.floor(year / 10) * 10);
      setPanelMode("years");
    }
  };

  const cellSelectedCls =
    "bg-[var(--color-fg)] font-bold text-white";
  const cellInRangeCls =
    "font-medium text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]";
  const cellMutedCls =
    "font-medium text-[var(--color-fg-subtle)] hover:bg-[var(--color-bg-soft)]";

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
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setTimeOpen((o) => !o);
          }}
          className={[
            "grid h-9 w-9 place-items-center rounded-xl transition-colors",
            timeOpen
              ? "bg-[var(--color-primary)] text-white"
              : "bg-[var(--color-primary-bg)] text-[var(--color-primary)]",
          ].join(" ")}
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

      {/* Date (right) + time slot trigger (left) */}
      <div className="relative mb-3">
        <div className="flex h-11 items-center rounded-xl border border-[var(--color-primary-soft)] bg-white">
          <button
            type="button"
            className="h-full flex-1 text-center text-[14px] text-[var(--color-fg-muted)]"
          >
            {selected ? fmtDateDisplay(selected) : "—"}
          </button>
          <span className="h-5 w-px bg-[var(--color-border-soft)]" />
          <button
            type="button"
            dir="ltr"
            aria-expanded={timeOpen}
            aria-haspopup="listbox"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setTimeOpen((o) => !o);
            }}
            className={[
              "h-full w-1/2 px-3 text-center text-[14px] tabular-nums transition-colors",
              timeOpen
                ? "font-semibold text-[var(--color-primary-strong)]"
                : "font-medium text-[var(--color-fg)]",
            ].join(" ")}
          >
            {draftTime}
          </button>
        </div>

        {timeOpen && (
          <ul
            ref={timeListRef}
            role="listbox"
            aria-label="בחירת שעה"
            dir="ltr"
            onMouseDown={(e) => e.stopPropagation()}
            className="scrollbar-modern absolute left-0 top-full z-20 mt-0.5 max-h-[220px] w-[112px] overflow-y-auto rounded-xl border border-[#B8C9E8] bg-white py-1 shadow-[0_12px_32px_rgba(15,17,21,0.14)]"
          >
            {TIME_SLOTS.map((slot, i) => {
              const active = slot === draftTime;
              return (
                <li
                  key={slot}
                  className={
                    i < TIME_SLOTS.length - 1
                      ? "border-b border-dotted border-[#C5D4EF]"
                      : ""
                  }
                >
                  <button
                    ref={active ? selectedTimeRef : undefined}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      applyTime(slot);
                    }}
                    className={[
                      "w-full px-3 py-2.5 text-center text-[14px] tabular-nums transition-colors",
                      active
                        ? "font-semibold text-[var(--color-fg)]"
                        : "font-medium text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]",
                    ].join(" ")}
                  >
                    {slot}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Calendar header — click label to drill up (days → months → years) */}
      <div className="mb-2 flex min-h-8 items-center justify-between gap-2">
        {panelMode === "days" && (
          <NavArrowBtn label="חודש הבא" onClick={goNextMonth}>
            <ChevronRight />
          </NavArrowBtn>
        )}
        {panelMode === "months" && (
          <NavArrowBtn label="שנה הבאה" onClick={goNextYear}>
            <ChevronRight />
          </NavArrowBtn>
        )}
        {panelMode === "years" && (
          <NavArrowBtn
            label="עשור הבא"
            onClick={() => setDecadeStart((d) => d + 10)}
          >
            <ChevronRight />
          </NavArrowBtn>
        )}

        {panelMode === "years" ? (
          <span
            dir="ltr"
            className="min-w-0 flex-1 text-center text-[15px] font-bold text-[var(--color-fg)] tabular-nums"
          >
            {headerLabel}
          </span>
        ) : (
          <button
            type="button"
            onClick={onHeaderClick}
            className="min-w-0 flex-1 rounded-lg px-2 py-1 text-center text-[15px] font-bold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            {headerLabel}
          </button>
        )}

        {panelMode === "days" && (
          <NavArrowBtn label="חודש קודם" onClick={goPrevMonth}>
            <ChevronLeft />
          </NavArrowBtn>
        )}
        {panelMode === "months" && (
          <NavArrowBtn label="שנה קודמת" onClick={goPrevYear}>
            <ChevronLeft />
          </NavArrowBtn>
        )}
        {panelMode === "years" && (
          <NavArrowBtn
            label="עשור קודם"
            onClick={() => setDecadeStart((d) => d - 10)}
          >
            <ChevronLeft />
          </NavArrowBtn>
        )}
      </div>

      {panelMode === "days" && (
        <>
          <div className="mb-1 grid grid-cols-7 text-center text-[12px] font-medium text-[var(--color-fg-muted)]">
            {WEEKDAY_LETTERS.map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>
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
                      ? cellSelectedCls
                      : todayCell
                        ? "font-bold text-[var(--color-primary-strong)]"
                        : inMonth
                          ? cellInRangeCls
                          : cellMutedCls,
                  ].join(" ")}
                >
                  {date.getDate()}
                </button>
              );
            })}
          </div>
        </>
      )}

      {panelMode === "months" && (
        <div className="grid min-h-[252px] grid-cols-4 gap-1 py-1">
          {MONTHS.map((name, i) => {
            const active = i === month;
            return (
              <button
                key={name}
                type="button"
                onClick={() => pickMonth(i)}
                className={[
                  "grid h-14 place-items-center rounded-xl px-1 text-[13px] transition-colors",
                  active ? cellSelectedCls : cellInRangeCls,
                ].join(" ")}
              >
                {name}
              </button>
            );
          })}
        </div>
      )}

      {panelMode === "years" && (
        <div className="grid min-h-[252px] grid-cols-4 gap-1 py-1">
          {decadeYears.map((y) => {
            const inDecade = y >= decadeStart && y <= decadeStart + 9;
            const active = y === year;
            return (
              <button
                key={y}
                type="button"
                onClick={() => pickYear(y)}
                className={[
                  "grid h-14 place-items-center rounded-xl text-[14px] tabular-nums transition-colors",
                  active
                    ? cellSelectedCls
                    : inDecade
                      ? cellInRangeCls
                      : cellMutedCls,
                ].join(" ")}
              >
                {y}
              </button>
            );
          })}
        </div>
      )}
    </div>,
    document.body,
  );
}
