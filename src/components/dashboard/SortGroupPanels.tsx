"use client";

import * as React from "react";
import { PanelHeader, PanelItem } from "@/components/dashboard/Toolbar";
import { NO_GROUP_LABEL } from "@/lib/grouping";

/**
 * Shared SortPanel / GroupPanel — drop-in bodies for the sort and group
 * `ToolbarPopover` instances. Each takes a list of selectable columns plus
 * the current value/toggle callback; the shared `PanelHeader` and
 * `PanelItem` chrome makes the styling identical across views.
 */
export function SortPanel({
  columns,
  value,
  onChange,
  onClose,
  direction,
  onDirectionChange,
}: {
  columns: { key: string; label: string }[];
  /** `null` means "no sort selected". */
  value: string | null;
  /** Called with the new key (or `null` to clear when the active item is
   *  re-clicked). Caller is responsible for tracking ascending/descending. */
  onChange: (next: string | null) => void;
  /** Closes the surrounding popover. Sort selection commits immediately. */
  onClose: () => void;
  /** Optional — when both direction props are provided the panel shows an
   *  explicit ascending / descending toggle above the column list and
   *  lets the user flip direction without leaving the panel. Direction
   *  changes are sticky: switching columns keeps the chosen direction. */
  direction?: "asc" | "desc";
  onDirectionChange?: (d: "asc" | "desc") => void;
}) {
  const showDir = direction !== undefined && onDirectionChange !== undefined;
  return (
    <>
      <PanelHeader title="בחר עמודה למיון" />
      {showDir && (
        <div className="border-b border-[var(--color-border-soft)] px-3 py-2">
          <div
            role="radiogroup"
            aria-label="כיוון מיון"
            className="grid grid-cols-2 overflow-hidden rounded-lg bg-[var(--color-bg-soft)] p-0.5"
          >
            <button
              type="button"
              role="radio"
              aria-checked={direction === "asc"}
              onClick={() => onDirectionChange("asc")}
              className={[
                "inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[12.5px] font-medium transition-colors",
                direction === "asc"
                  ? "bg-white text-[var(--color-fg)] shadow-[0_1px_3px_rgba(15,17,21,0.08)]"
                  : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
              ].join(" ")}
            >
              <SortAscGlyph />
              <span>סדר עולה</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={direction === "desc"}
              onClick={() => onDirectionChange("desc")}
              className={[
                "inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[12.5px] font-medium transition-colors",
                direction === "desc"
                  ? "bg-white text-[var(--color-fg)] shadow-[0_1px_3px_rgba(15,17,21,0.08)]"
                  : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
              ].join(" ")}
            >
              <SortDescGlyph />
              <span>סדר יורד</span>
            </button>
          </div>
        </div>
      )}
      <div className="py-1.5">
        {columns.map((col) => (
          <PanelItem
            key={col.key}
            active={value === col.key}
            onClick={() => {
              onChange(value === col.key ? null : col.key);
              onClose();
            }}
          >
            {col.label}
          </PanelItem>
        ))}
      </div>
    </>
  );
}

function SortAscGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 20V4M3 8l4-4 4 4M15 7h6M15 12h4M15 17h2" />
    </svg>
  );
}

function SortDescGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 4v16M3 16l4 4 4-4M15 7h2M15 12h4M15 17h6" />
    </svg>
  );
}

export function GroupPanel({
  options,
  value,
  onChange,
  onClose,
  title = "סדר לפי עמודה",
  clearLabel = "נקה",
  noneLabel = NO_GROUP_LABEL,
}: {
  /** The module's OWN groupable columns (Spec 8 §23) — build them with
   *  `groupOptionsFromColumns` (lib/grouping) rather than a hand-kept list. */
  options: { key: string; label: string }[];
  value: string | null;
  onChange: (next: string | null) => void;
  onClose: () => void;
  /** Overridable panel header. Spec 8 §7 — the affordance is called
   *  "סדר לפי עמודה" everywhere (formerly "קיבוץ שורות" / "קבץ לפי"); the
   *  behaviour — rows grouped under a header row per value — is unchanged. */
  title?: string;
  /** Label for the right-side header action shown when a value is set. */
  clearLabel?: string;
  /** Spec 8 §23 — every module leads with the same explicit "no grouping"
   *  option ("ללא"), checked while nothing is grouped. */
  noneLabel?: string;
}) {
  return (
    <>
      <PanelHeader
        title={title}
        action={value ? clearLabel : undefined}
        onAction={
          value
            ? () => {
                onChange(null);
                onClose();
              }
            : undefined
        }
      />
      <div className="py-1.5">
        <PanelItem
          active={!value}
          onClick={() => {
            if (value) onChange(null);
            onClose();
          }}
        >
          {noneLabel}
        </PanelItem>
        {options.map((opt) => (
          <PanelItem
            key={opt.key}
            active={value === opt.key}
            onClick={() => {
              onChange(value === opt.key ? null : opt.key);
              onClose();
            }}
          >
            {opt.label}
          </PanelItem>
        ))}
      </div>
    </>
  );
}
