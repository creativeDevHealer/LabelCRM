"use client";

import * as React from "react";

/**
 * Project-wide bulk-action toolbar. Floats at the bottom-center of any
 * list/table view when one or more rows are selected.
 *
 * Replaces 3 hand-rolled copies (TasksView / ContactsView / UsersView —
 * all identical structure) and the older flat variant in DocumentsView,
 * so every selection toolbar across the app shares pixel-identical
 * spacing, divider rhythm, button sizing, and color.
 *
 * Surface is intentionally flexible:
 *   - count + noun shows in the left counter (RTL start)
 *   - cancel + delete are always present
 *   - statusOptions is optional — Users view doesn't have a status
 *     concept, so the dropdown + divider are dropped entirely when
 *     omitted
 *   - extras is a render-prop escape hatch for any view that has a
 *     vertical-divider-separated extra action (currently none use it,
 *     but it's there for the next one)
 */
export type BulkActionBarStatusOption = {
  value: string;
  label: string;
  /** Color of the small swatch dot next to each option in the menu. */
  dot: string;
};

export type BulkActionBarProps = {
  /** Number of selected items. The bar renders only when > 0. */
  count: number;
  /** Hebrew noun shown next to the count — e.g. "פריטים", "משתמשים",
   *  "מסמכים", "אנשי קשר". */
  noun: string;
  onClearSelection: () => void;
  onDelete: () => void;
  /** When provided, renders the "שינוי סטטוס" dropdown between cancel
   *  and delete. Pass undefined / empty array to skip it (used for
   *  views without a status concept, e.g. Users). */
  statusOptions?: BulkActionBarStatusOption[];
  onStatusChange?: (value: string) => void;
  /** Optional extra render slot — appears with a leading divider just
   *  before the delete button. */
  extras?: React.ReactNode;
};

export function BulkActionBar({
  count,
  noun,
  onClearSelection,
  onDelete,
  statusOptions,
  onStatusChange,
  extras,
}: BulkActionBarProps) {
  const [statusOpen, setStatusOpen] = React.useState(false);
  const statusBtnRef = React.useRef<HTMLButtonElement>(null);
  const statusMenuRef = React.useRef<HTMLDivElement>(null);

  // Close the status dropdown on outside click / Escape.
  React.useEffect(() => {
    if (!statusOpen) return;
    const onClick = (e: MouseEvent) => {
      const t = e.target as Node;
      if (statusBtnRef.current?.contains(t)) return;
      if (statusMenuRef.current?.contains(t)) return;
      setStatusOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setStatusOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [statusOpen]);

  if (count <= 0) return null;
  const hasStatus = statusOptions && statusOptions.length > 0 && onStatusChange;

  return (
    // Spec 8 §22 — 24px off the bottom and 16px gutters are floors; on an
    // iPhone the bar rides above the home indicator and inside the notch.
    <div className="pointer-events-none fixed inset-x-0 bottom-[max(1.5rem,calc(env(safe-area-inset-bottom)+0.75rem))] z-50 flex justify-center pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]">
      <div
        dir="rtl"
        className="pointer-events-auto flex max-w-[calc(100vw-1rem)] flex-wrap items-center gap-3 rounded-[8px] bg-white px-4 py-3 shadow-[0_12px_32px_rgba(15,17,21,0.18)] ring-1 ring-[var(--color-border-soft)] sm:gap-5 sm:px-6"
      >
        {/* Counter: check icon + N <noun> / נבחרו לביצוע פעולה */}
        <div className="flex items-center gap-3 pl-10">
          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-lg bg-white text-[var(--color-primary-strong)] ring-1 ring-[var(--color-primary-soft)]">
            <CheckGlyph />
          </span>
          <div className="flex flex-col text-right leading-tight">
            <span className="text-[13px]">
              <span className="font-bold text-[var(--color-fg)]">{count}</span>{" "}
              <span className="font-semibold text-[var(--color-primary-strong)]">
                {noun}
              </span>
            </span>
            <span className="text-[12px] text-[var(--color-fg-muted)]">
              נבחרו לביצוע פעולה
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onClearSelection}
          className="h-9 rounded-[8px] border border-[var(--color-border)] bg-white px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
        >
          בטל בחירה
        </button>

        {hasStatus && (
          <>
            <Divider />
            <div className="relative">
              <button
                ref={statusBtnRef}
                type="button"
                onClick={() => setStatusOpen((o) => !o)}
                aria-expanded={statusOpen}
                className="inline-flex h-9 items-center gap-2 rounded-[8px] border border-[var(--color-border)] bg-white px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span>שינוי סטטוס</span>
                <CaretGlyph />
              </button>
              {statusOpen && (
                <div
                  ref={statusMenuRef}
                  role="menu"
                  className="absolute bottom-full right-0 mb-2 w-[180px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
                >
                  {statusOptions!.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        onStatusChange!(opt.value);
                        setStatusOpen(false);
                      }}
                      className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-right text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
                    >
                      <span>{opt.label}</span>
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: opt.dot }}
                      />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {extras !== undefined && (
          <>
            <Divider />
            {extras}
          </>
        )}

        <Divider />

        <button
          type="button"
          onClick={onDelete}
          className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[#FF2056] px-4 text-[13px] font-semibold text-white transition-opacity hover:opacity-90"
        >
          <TrashGlyph />
          <span>מחיקה</span>
        </button>
      </div>
    </div>
  );
}

/* ---------------------- Glyphs ---------------------- */

function Divider() {
  return (
    <span
      aria-hidden="true"
      className="h-9 w-px shrink-0 bg-[var(--color-border)]"
    />
  );
}

function CheckGlyph() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function CaretGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function TrashGlyph() {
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
    >
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}
