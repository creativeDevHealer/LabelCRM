"use client";

import * as React from "react";

/**
 * Shared `Th` / `Td` wrappers for the dashboard's spreadsheet-style data
 * tables. Used by ContactsView, TasksView, DocumentsView, and PipelinesView.
 *
 * These are intentionally thin — they only fix the visual chrome (grid
 * border, fixed 44px row height, padding, header fill) so every page renders
 * cells that look identical. Anything view-specific (sort icons, the
 * `cv-col-resizer` drag handle) stays the responsibility of the caller via
 * the `children` slot or via an extra prop.
 *
 * Notes on the shared classes:
 *   - The `cv-grid` table wrapper (and `cv-grid--wrap` toggle for word-wrap)
 *     lives in `globals.css`. Keep that import side at the page level.
 *   - `Td.colSpan` is optional and only used by Pipelines' group-header rows.
 */
export function Th({
  children,
  className = "",
  colKey,
  onResize,
  onAutoFit,
}: {
  children?: React.ReactNode;
  className?: string;
  /** When supplied, exposes `data-col-key` so the autofit/resize logic can
   *  locate this header inside the table later. */
  colKey?: string;
  /** Show the `cv-col-resizer` drag handle on the inline-end edge. Caller
   *  owns the pointer handler. */
  onResize?: (e: React.PointerEvent) => void;
  /** Double-click the resizer → fit the column to its widest content. */
  onAutoFit?: () => void;
}) {
  return (
    <th
      data-col-key={colKey}
      className={[
        "relative select-none border border-[var(--color-border)] bg-[var(--color-bg-soft)] px-4 py-2.5 font-semibold",
        className,
      ].join(" ")}
    >
      {children}
      {onResize && (
        <span
          className="cv-col-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="שנה רוחב עמודה"
          title="גרור לשינוי רוחב · לחיצה כפולה להתאמה אוטומטית"
          onPointerDown={onResize}
          onDoubleClick={onAutoFit}
        />
      )}
    </th>
  );
}

export function Td({
  children,
  className = "",
  dir,
  colSpan,
}: {
  children?: React.ReactNode;
  className?: string;
  dir?: "ltr" | "rtl";
  /** Only used for group-header rows that span the entire row. */
  colSpan?: number;
}) {
  return (
    <td
      dir={dir}
      colSpan={colSpan}
      className={[
        "relative h-[44px] border border-[var(--color-border)] px-4 transition-colors",
        className,
      ].join(" ")}
    >
      {children}
    </td>
  );
}
