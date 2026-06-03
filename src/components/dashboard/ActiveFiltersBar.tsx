"use client";

import * as React from "react";
import type { FilterConditionBase } from "@/lib/dashboard-utils";

/**
 * Active-filters chip strip — appears below the toolbar when at least one
 * filter is set. Renders one chip per condition with an AND/OR pill between
 * them, plus the optional Save / Save-As / Clear actions on the trailing
 * (RTL-end / physical-left) side.
 *
 * Generic over the condition's column union (Contacts/Tasks/Documents all use
 * different unions). `labelOf` resolves the column key into its display label
 * — caller already has this lookup for the panel select.
 */
export function ActiveFiltersBar<C extends string>({
  filters,
  labelOf,
  onRemove,
  onClear,
  onSave,
  onSaveAs,
  saveDisabled = false,
  saveTitle,
}: {
  filters: FilterConditionBase<C>[];
  labelOf: (key: C) => string;
  onRemove: (id: string) => void;
  onClear: () => void;
  /** Saves the current state to the active segment. Omit to hide the
   *  button (e.g. Documents currently doesn't expose Save). */
  onSave?: () => void;
  /** Creates a new segment from the current state. Optional. */
  onSaveAs?: () => void;
  /** Greys out the Save button when there's nothing to save (no dirty
   *  changes from the active segment baseline). */
  saveDisabled?: boolean;
  /** Tooltip surfaced on hover for the Save button (e.g. "no changes to
   *  save" vs "save changes to the current segment"). */
  saveTitle?: string;
}) {
  if (filters.length === 0) return null;
  return (
    <div className="flex items-center gap-3 border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/50 px-8 py-3">
      <span className="shrink-0 text-[13px] font-medium text-[var(--color-fg-muted)]">
        סינונים פעילים:
      </span>
      <div className="scrollbar-modern -my-1 flex min-w-0 items-center gap-2.5 overflow-x-auto py-2">
        {filters.map((f, idx) => (
          <React.Fragment key={f.id}>
            {idx > 0 && (
              <span className="shrink-0 rounded-full bg-[var(--color-bg-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--color-fg-muted)]">
                {f.logic === "AND" ? "וגם" : "או"}
              </span>
            )}
            <span className="flex shrink-0 items-stretch overflow-hidden rounded-[12px] bg-white text-[13px] shadow-[0px_1px_3px_rgba(0,0,0,0.1),0px_1px_2px_-1px_rgba(0,0,0,0.1)]">
              <span className="flex items-center bg-[#EBEEF3] px-4 py-2 font-bold text-[var(--color-fg-muted)]">
                {labelOf(f.column)}
              </span>
              <span className="flex items-center gap-1 px-3">
                <span className="font-bold text-[var(--color-fg)]">{f.op}</span>
                {f.op !== "לא ריק" && (
                  <span className="font-bold text-[var(--color-primary-strong)]">
                    &quot;{f.value || "..."}&quot;
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={() => onRemove(f.id)}
                aria-label="הסר סינון"
                className="flex items-center pl-3 pr-1 text-[var(--color-fg-subtle)] transition-colors hover:text-[var(--color-fg)]"
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </span>
          </React.Fragment>
        ))}
      </div>

      {onSave && (
        <button
          type="button"
          onClick={onSave}
          disabled={saveDisabled}
          title={saveTitle}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-[12px] border border-[var(--color-primary)] bg-[var(--color-primary)] px-3.5 py-1.5 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <span>שמור פילוח</span>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
            <path d="M17 21v-8H7v8M7 3v5h8" />
          </svg>
        </button>
      )}
      {onSaveAs && (
        <button
          type="button"
          onClick={onSaveAs}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-[12px] border border-dashed border-[var(--color-primary)] bg-white px-3.5 py-1.5 text-[13px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-primary-bg)]"
        >
          <span>שמור כפילוח חדש</span>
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
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      )}
      <button
        type="button"
        onClick={onClear}
        className="shrink-0 text-[13px] font-medium text-[var(--color-primary-strong)] hover:underline"
      >
        נקה הכל
      </button>
    </div>
  );
}
