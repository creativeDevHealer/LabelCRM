"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { popoverBounds } from "@/lib/safe-area";

/**
 * Is this event target inside an open date-picker calendar?
 *
 * The calendar renders through a portal on `document.body` so it can escape
 * the overflow of whatever contains its trigger. That means it is NOT a DOM
 * descendant of the popover the trigger lives in, so a plain
 * `wrapper.contains(target)` outside-click test says "outside" for every click
 * on a day, a month arrow or the "היום" button — closing the popover, taking
 * the calendar with it, and making the date impossible to pick.
 *
 * Any popover that closes on outside click AND contains a `DatePickerField`
 * must consult this before deciding a click was outside.
 */
export function isWithinDatePicker(target: EventTarget | null): boolean {
  // A mousedown target is normally an Element, but fall back through a text
  // node's parent rather than assuming.
  const el =
    target instanceof Element
      ? target
      : target instanceof Node
        ? target.parentElement
        : null;
  return Boolean(el?.closest("[data-datepicker-panel]"));
}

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
function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function splitTime(t: string): { h: string; m: string } {
  const [h = "", m = ""] = t.split(":");
  return { h, m };
}

type DateParts = { d: string; m: string; y: string };

function toParts(date: Date | null): DateParts {
  return {
    d: date ? pad2(date.getDate()) : "",
    m: date ? pad2(date.getMonth() + 1) : "",
    y: date ? String(date.getFullYear()) : "",
  };
}

/** Number of days in a 1-based month (uses the current year for Feb if none). */
function daysInMonth(month: number, year?: number): number {
  if (month === 2) {
    const y = year ?? new Date().getFullYear();
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return leap ? 29 : 28;
  }
  return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 31;
}

/** Pull the day down to the last valid day of the chosen month (31 Apr -> 30). */
function clampDayToMonth(p: DateParts): DateParts {
  if (!p.d || !p.m) return p;
  const month = Number(p.m);
  if (month < 1 || month > 12) return p;
  const year = p.y.length === 4 ? Number(p.y) : undefined;
  const maxDay = daysInMonth(month, year);
  return Number(p.d) > maxDay ? { ...p, d: pad2(maxDay) } : p;
}

/** A complete, real calendar date from the segments, or null if invalid. */
function partsToDate({ d, m, y }: DateParts): Date | null {
  if (!d || !m || y.length !== 4) return null;
  const day = Number(d);
  const month = Number(m);
  const year = Number(y);
  if (!day || !month || !year) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null; // rejects e.g. 30/02
  }
  return date;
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
  /** Initial state of the date/time clock toggle (defaults to off). */
  initialWithTime?: boolean;
  /** Hide the clock toggle button entirely. Use this for surfaces
   *  that are conceptually date-only (e.g. the custom-recurrence
   *  end-on-date picker) so the user doesn't even see the option to
   *  enable a time. The time toggle stays at its default (off) and
   *  no time component is ever emitted via `onChange`. */
  hideTimeToggle?: boolean;
  onChange: (isoDate: string | null, time?: string) => void;
  onClose: () => void;
  anchorRect: DOMRect | null;
};

/**
 * Segmented DD / MM / YYYY field. Click a segment and type to edit; digits
 * auto-advance to the next segment, ArrowUp/Down steps the focused segment, and
 * a complete valid date is committed via onPick (which also moves the calendar).
 */
function EditableDateField({
  selected,
  onPick,
}: {
  selected: Date | null;
  onPick: (d: Date) => void;
}) {
  const [parts, setParts] = React.useState<DateParts>(() => toParts(selected));
  const focusedRef = React.useRef(false);
  const dayRef = React.useRef<HTMLInputElement>(null);
  const monthRef = React.useRef<HTMLInputElement>(null);
  const yearRef = React.useRef<HTMLInputElement>(null);

  // Sync from an external change (calendar pick / "today") — but never while the
  // user is mid-edit, so we don't clobber partially typed segments.
  const selTime = selected ? selected.getTime() : 0;
  React.useEffect(() => {
    if (focusedRef.current) return;
    setParts(toParts(selected));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selTime]);

  const update = (
    next: DateParts,
    advanceTo?: React.RefObject<HTMLInputElement | null>,
  ) => {
    const normalized = clampDayToMonth(next);
    setParts(normalized);
    const date = partsToDate(normalized);
    if (date) onPick(date);
    if (advanceTo?.current) {
      advanceTo.current.focus();
      advanceTo.current.select();
    }
  };

  const onSeg =
    (
      key: keyof DateParts,
      maxLen: number,
      maxVal?: number,
      next?: React.RefObject<HTMLInputElement | null>,
    ) =>
    (raw: string) => {
      let v = raw.replace(/\D/g, "").slice(0, maxLen);
      // Clamp out-of-range values (e.g. month 13 -> 12, day 45 -> 31).
      if (maxVal !== undefined && v !== "" && Number(v) > maxVal) {
        v = String(maxVal);
      }
      update({ ...parts, [key]: v }, v.length === maxLen ? next : undefined);
    };

  const step = (
    key: keyof DateParts,
    delta: number,
    min: number,
    maxV: number,
    pad: number,
  ) => {
    let n = (Number(parts[key]) || 0) + delta;
    if (n < min) n = maxV;
    if (n > maxV) n = min;
    update({ ...parts, [key]: String(n).padStart(pad, "0") });
  };

  const keyNav =
    (key: keyof DateParts, min: number, maxV: number, pad: number) =>
    (e: React.KeyboardEvent) => {
      if (e.key === "ArrowUp") {
        e.preventDefault();
        step(key, 1, min, maxV, pad);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        step(key, -1, min, maxV, pad);
      }
    };

  const segCls =
    "rounded bg-transparent text-center tabular-nums outline-none placeholder:text-[var(--color-fg-subtle)] focus:font-semibold focus:text-[var(--color-primary-strong)]";

  return (
    <div
      dir="ltr"
      className="flex h-full flex-1 items-center justify-center gap-0.5 text-[14px] text-[var(--color-fg-muted)]"
      onFocus={() => {
        focusedRef.current = true;
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          focusedRef.current = false;
          // Discard a partial/invalid entry, restoring the committed date.
          if (!partsToDate(parts)) setParts(toParts(selected));
        }
      }}
    >
      <input
        ref={dayRef}
        inputMode="numeric"
        aria-label="יום"
        placeholder="dd"
        value={parts.d}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => onSeg("d", 2, 31, monthRef)(e.target.value)}
        onKeyDown={keyNav("d", 1, 31, 2)}
        className={`${segCls} w-[2.4ch]`}
      />
      <span className="text-[var(--color-fg-subtle)]">/</span>
      <input
        ref={monthRef}
        inputMode="numeric"
        aria-label="חודש"
        placeholder="mm"
        value={parts.m}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => onSeg("m", 2, 12, yearRef)(e.target.value)}
        onKeyDown={keyNav("m", 1, 12, 2)}
        className={`${segCls} w-[2.4ch]`}
      />
      <span className="text-[var(--color-fg-subtle)]">/</span>
      <input
        ref={yearRef}
        inputMode="numeric"
        aria-label="שנה"
        placeholder="yyyy"
        value={parts.y}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => onSeg("y", 4, undefined)(e.target.value)}
        onKeyDown={keyNav("y", 1, 9999, 4)}
        className={`${segCls} w-[4.4ch]`}
      />
    </div>
  );
}

/**
 * Segmented HH : MM field. Click a segment and type; hours clamp to 23 and
 * minutes to 59, digits auto-advance, ArrowUp/Down step the focused segment.
 * The caret opens the 30-minute quick-pick list. Every valid edit is committed
 * via onChangeTime.
 */
function EditableTimeField({
  value,
  onChangeTime,
  onToggleList,
  listOpen,
}: {
  value: string;
  onChangeTime: (hhmm: string) => void;
  onToggleList: () => void;
  listOpen: boolean;
}) {
  const [h, setH] = React.useState(() => splitTime(value).h);
  const [m, setM] = React.useState(() => splitTime(value).m);
  const focusedRef = React.useRef(false);
  const hRef = React.useRef<HTMLInputElement>(null);
  const mRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (focusedRef.current) return;
    const p = splitTime(value);
    setH(p.h);
    setM(p.m);
  }, [value]);

  const commit = (hh: string, mm: string) => {
    if (hh === "" || mm === "") return;
    onChangeTime(`${pad2(Number(hh))}:${pad2(Number(mm))}`);
  };

  const onH = (raw: string) => {
    let v = raw.replace(/\D/g, "").slice(0, 2);
    if (v !== "" && Number(v) > 23) v = "23";
    setH(v);
    commit(v, m);
    if (v.length === 2 && mRef.current) {
      mRef.current.focus();
      mRef.current.select();
    }
  };
  const onM = (raw: string) => {
    let v = raw.replace(/\D/g, "").slice(0, 2);
    if (v !== "" && Number(v) > 59) v = "59";
    setM(v);
    commit(h, v);
  };

  const step = (isHour: boolean, delta: number) => {
    const maxV = isHour ? 23 : 59;
    let n = (Number(isHour ? h : m) || 0) + delta;
    if (n < 0) n = maxV;
    if (n > maxV) n = 0;
    const v = pad2(n);
    if (isHour) {
      setH(v);
      commit(v, m);
    } else {
      setM(v);
      commit(h, v);
    }
  };

  const segCls =
    "rounded bg-transparent text-center tabular-nums outline-none placeholder:text-[var(--color-fg-subtle)] focus:font-semibold focus:text-[var(--color-primary-strong)]";

  return (
    <div
      dir="ltr"
      className="flex h-full w-1/2 items-center justify-center gap-0.5 text-[14px] font-medium text-[var(--color-fg)]"
      onFocus={() => {
        focusedRef.current = true;
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          focusedRef.current = false;
          const p = splitTime(value);
          setH(p.h);
          setM(p.m);
        }
      }}
    >
      <input
        ref={hRef}
        inputMode="numeric"
        aria-label="שעה"
        placeholder="HH"
        value={h}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => onH(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") {
            e.preventDefault();
            step(true, 1);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            step(true, -1);
          }
        }}
        className={`${segCls} w-[2.2ch]`}
      />
      <span className="text-[var(--color-fg-subtle)]">:</span>
      <input
        ref={mRef}
        inputMode="numeric"
        aria-label="דקות"
        placeholder="MM"
        value={m}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => onM(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") {
            e.preventDefault();
            step(false, 1);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            step(false, -1);
          }
        }}
        className={`${segCls} w-[2.2ch]`}
      />
      <button
        type="button"
        aria-label="בחר שעה מהרשימה"
        aria-expanded={listOpen}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onToggleList}
        className="ms-0.5 grid h-5 w-5 place-items-center rounded text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={listOpen ? "rotate-180" : ""}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
    </div>
  );
}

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
  time,
  initialWithTime,
  hideTimeToggle = false,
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
  // Clock toggle: on = date+time, off = date only. Defaults to off; the user
  // opts into a time explicitly (callers can seed it via initialWithTime).
  const [withTime, setWithTime] = React.useState(initialWithTime ?? false);
  const [draftTime, setDraftTime] = React.useState(() =>
    snapTimeToSlot(time ?? "09:00"),
  );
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
    setDraftTime(snapTimeToSlot(time ?? "09:00"));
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
    onChange(toIsoDate(today), withTime ? draftTime : undefined);
  };
  const pickDay = (d: Date) => {
    setTimeOpen(false);
    onChange(toIsoDate(d), withTime ? draftTime : undefined);
  };
  // Clock toggles whether a time is part of the value. Re-emit so the parent
  // picks up (or drops) the time immediately when a date is already selected.
  const toggleWithTime = () => {
    const next = !withTime;
    setWithTime(next);
    setTimeOpen(false);
    if (value) onChange(value, next ? draftTime : undefined);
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
  // Spec 8 §22 — the margin is measured from the safe area (notch / home
  // indicator), not the raw screen edge.
  const bounds = popoverBounds(VIEWPORT_MARGIN);
  const fitsLeft = anchorRect.left - PANEL_WIDTH - GAP >= bounds.minLeft;
  const left = fitsLeft
    ? anchorRect.left - PANEL_WIDTH - GAP
    : Math.max(
        bounds.minLeft,
        Math.min(anchorRect.right + GAP, bounds.maxRight - PANEL_WIDTH),
      );
  // Prefer top-aligned with the trigger, but slide up if it would overflow.
  let top = anchorRect.top;
  const maxTop = bounds.maxBottom - PANEL_HEIGHT;
  if (top > maxTop) top = maxTop;
  if (top < bounds.minTop) top = bounds.minTop;

  return createPortal(
    <div
      ref={menuRef}
      dir="rtl"
      role="dialog"
      aria-label="בחירת תאריך"
      // Marks this subtree as "part of the date picker" for any surrounding
      // popover's outside-click handler. See `isWithinDatePicker`.
      data-datepicker-panel=""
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
        {/* Clock toggle — surface for opting into a time component
            alongside the date. Hidden when the caller passes
            `hideTimeToggle` (date-only surfaces). When hidden, an
            invisible spacer keeps the "היום" button flush at the
            visual right so the header stays balanced. */}
        {!hideTimeToggle ? (
          <button
            type="button"
            aria-label="כלול שעה"
            aria-pressed={withTime}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              toggleWithTime();
            }}
            className={[
              "grid h-9 w-9 place-items-center rounded-xl transition-colors",
              withTime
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
        ) : (
          <span aria-hidden="true" className="h-9 w-9" />
        )}
      </div>

      {/* Date (right) + time slot trigger (left, only in date+time mode) */}
      <div className="relative mb-3">
        <div className="flex h-11 items-center rounded-xl border border-[var(--color-primary-soft)] bg-white">
          <EditableDateField
            selected={selected}
            onPick={(d) => {
              setView(new Date(d.getFullYear(), d.getMonth(), 1));
              setTimeOpen(false);
              onChange(toIsoDate(d), withTime ? draftTime : undefined);
            }}
          />
          {withTime && (
            <>
              <span className="h-5 w-px bg-[var(--color-border-soft)]" />
              <EditableTimeField
                value={draftTime}
                listOpen={timeOpen}
                onToggleList={() => setTimeOpen((o) => !o)}
                onChangeTime={applyTime}
              />
            </>
          )}
        </div>

        {withTime && timeOpen && (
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
