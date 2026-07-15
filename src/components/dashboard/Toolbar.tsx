"use client";

import * as React from "react";
import { CheckIcon } from "@/components/icons";
import { Dropdown } from "@/components/ui/Dropdown";

/**
 * Shared toolbar primitives used by ContactsView, TasksView, DocumentsView,
 * and PipelinesView. Previously each file declared its own identical copies;
 * lifting them here means a style fix lands in one place and the four views
 * stay visually in lockstep.
 *
 * What lives here:
 *   - `ToolbarPopover` — the plain text + icon trigger that opens a panel
 *     (filter / hide-columns / sort / group affordances).
 *   - `PanelHeader` — title + optional right-side action link, used as the
 *     panel's top row.
 *   - `PanelItem` — a single selectable row inside a panel (with active
 *     check). Used by sort/group lists.
 *   - `PanelSelect` — the small inline `Dropdown` chrome used inside the
 *     filter dialog for column/operator pickers.
 */

/** Union of the four toolbar affordances. Each view stores a single
 *  `openTool` slot so only one panel can be open at a time — matches the
 *  Contacts/Tasks pattern. `null` means everything is closed. */
export type OpenTool = "filter" | "sort" | "group" | "columns" | null;

export function ToolbarPopover({
  id,
  openTool,
  setOpenTool,
  icon,
  label,
  width,
  scrollable = false,
  active = false,
  children,
}: {
  id: Exclude<OpenTool, null>;
  openTool: OpenTool;
  setOpenTool: (t: OpenTool) => void;
  icon: React.ReactNode;
  label: string;
  width: number;
  scrollable?: boolean;
  /** Highlight the trigger in primary color when something is applied (e.g.
   *  active sort/group/filter), independent of whether the panel is open. */
  active?: boolean;
  children: React.ReactNode;
}) {
  const open = openTool === id;
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpenTool(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenTool(null);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, setOpenTool]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpenTool(open ? null : id)}
        aria-expanded={open}
        aria-pressed={active}
        className={[
          "inline-flex items-center gap-2 text-[13px] font-medium transition-colors",
          open || active
            ? "text-[var(--color-primary-strong)]"
            : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
        ].join(" ")}
      >
        <span
          className={
            open || active
              ? "text-[var(--color-primary-strong)]"
              : "text-[var(--color-fg-subtle)]"
          }
        >
          {icon}
        </span>
        <span>{label}</span>
        {active && (
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-primary)]"
          />
        )}
      </button>

      {open && (
        <div
          role="dialog"
          style={{ width }}
          className={[
            "absolute right-0 top-full z-50 mt-2 max-w-[calc(100vw-2rem)] rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]",
            scrollable
              ? "flex max-h-[min(70vh,32rem)] flex-col overflow-hidden"
              : "overflow-hidden",
          ].join(" ")}
        >
          {scrollable ? (
            <div className="scrollbar-modern min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {children}
            </div>
          ) : (
            children
          )}
        </div>
      )}
    </div>
  );
}

export function PanelHeader({
  title,
  action,
  actionIcon,
  onAction,
  bordered = true,
}: {
  title: string;
  /** Optional right-side action label (e.g. "נקה הכל"). */
  action?: string;
  actionIcon?: React.ReactNode;
  onAction?: () => void;
  /** When false, drops the bottom border — useful when stacking headers
   *  directly above each other without doubling up the divider. */
  bordered?: boolean;
}) {
  return (
    <div
      className={[
        "flex items-center justify-between px-4 py-3",
        bordered ? "border-b border-[var(--color-border-soft)]" : "",
      ].join(" ")}
    >
      <h4 className="text-[14px] font-bold text-[var(--color-fg)]">{title}</h4>
      {action && (
        <button
          type="button"
          onClick={onAction}
          className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--color-primary-strong)] hover:underline"
        >
          {actionIcon}
          <span>{action}</span>
        </button>
      )}
    </div>
  );
}

export function PanelItem({
  active = false,
  onClick,
  children,
}: {
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "flex w-full items-center justify-between px-4 py-2.5 text-right text-[14px] transition-colors hover:bg-[var(--color-bg-soft)]",
        active
          ? "font-semibold text-[var(--color-primary-strong)]"
          : "text-[var(--color-fg)]",
      ].join(" ")}
    >
      <span>{children}</span>
      {active && <CheckIcon size={15} />}
    </button>
  );
}

export function PanelSelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <Dropdown
      value={value}
      onChange={onChange}
      options={options}
      size="sm"
      className="border border-[var(--color-border-soft)] !bg-white"
    />
  );
}

/* ===========================================================================
 * Toolbar glyphs — 16px stroke-1.8 icons reused by the four affordances.
 * Identical SVGs used to be redeclared in Contacts/Tasks/Documents.
 * ========================================================================= */

export function FilterGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M22 3H2l8 9.5V19l4 2v-8.5L22 3z" />
    </svg>
  );
}

export function SortGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 4v16M3 8l4-4 4 4M17 20V4M21 16l-4 4-4-4" />
    </svg>
  );
}

export function HideColumnsGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </svg>
  );
}

export function UploadGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="M7 9l5-5 5 5" />
      <path d="M12 4v12" />
    </svg>
  );
}
