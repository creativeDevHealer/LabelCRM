"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { clampPopoverLeft, popoverBounds } from "@/lib/safe-area";

export type DropdownOption = {
  value: string;
  /** Rich label — can be a string or any React node (icon + text, swatch
   *  bullet + name, etc.). Strings remain the common case. */
  label: React.ReactNode;
  hint?: string;
};

type Size = "sm" | "md";

type DropdownProps = {
  value: string;
  onChange: (value: string) => void;
  options: DropdownOption[];
  placeholder?: string;
  size?: Size;
  className?: string;
  menuWidth?: number;
  ariaLabel?: string;
  /** Optional leading icon rendered before the selected label in the
   *  trigger button. Used by the new-event dialog for the calendar /
   *  reminder pills (calendar + bell icons). */
  leadingIcon?: React.ReactNode;
  /** When true the trigger button is non-interactive and the menu
   *  cannot be opened. Selected label still renders so the user can
   *  see the current value. Used for read-only fields like the role
   *  selector on the workspace owner's own team_members row. */
  disabled?: boolean;
};

/**
 * Modern single-select dropdown — replaces native <select>. Matches the rest
 * of the form-input look (rounded soft surface) and opens a portal-anchored
 * menu so it can escape any overflow:hidden container.
 */
export function Dropdown({
  value,
  onChange,
  options,
  placeholder = "בחר",
  size = "md",
  className = "",
  menuWidth,
  ariaLabel,
  leadingIcon,
  disabled = false,
}: DropdownProps) {
  const [open, setOpen] = React.useState(false);
  const [coords, setCoords] = React.useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);

  const current = options.find((o) => o.value === value);

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const width = menuWidth ?? Math.max(rect.width, 200);
      setCoords({
        top: rect.bottom + 6,
        // Spec 8 §22 — a trigger near the edge used to open its menu off
        // screen (or under the notch in landscape); keep it inside.
        left: clampPopoverLeft(rect.left, width, popoverBounds(8)),
        width,
      });
    }
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !menuRef.current?.contains(t))
        setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    // Close the menu only when the user scrolls something OUTSIDE the menu
    // (e.g. the page underneath). Scrolling inside the menu itself shouldn't
    // tear it down. Same for resize. Stored refs so the cleanup actually
    // unregisters them.
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  const triggerCls =
    size === "sm"
      ? "h-9 px-3 text-[13px] rounded-lg"
      : "h-11 px-4 text-[14px] rounded-xl";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-disabled={disabled || undefined}
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          open ? setOpen(false) : openMenu();
        }}
        className={[
          "flex w-full items-center justify-between bg-[var(--color-bg-soft)] text-right outline-none transition-colors focus-visible:ring-1 focus-visible:ring-[var(--color-primary)]",
          triggerCls,
          disabled ? "cursor-not-allowed opacity-60" : "",
          className,
        ].join(" ")}
      >
        <span
          className={[
            "flex min-w-0 flex-1 items-center gap-2",
            current
              ? "text-[var(--color-fg)]"
              : "text-[var(--color-fg-subtle)]",
          ].join(" ")}
        >
          {leadingIcon && (
            <span
              aria-hidden="true"
              className="grid h-5 w-5 shrink-0 place-items-center text-[var(--color-fg-muted)]"
            >
              {leadingIcon}
            </span>
          )}
          <span className="min-w-0 flex-1 truncate text-right">
            {current?.label ?? placeholder}
          </span>
        </span>
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={[
            "shrink-0 text-[var(--color-fg-muted)] transition-transform",
            open ? "rotate-180" : "",
          ].join(" ")}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            dir="rtl"
            // The menu is portaled to <body>, so a click inside it would look
            // "outside" to an ancestor popover and close it. Stop the mousedown
            // from reaching those document-level outside-click handlers.
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              top: coords.top,
              left: coords.left,
              width: coords.width,
            }}
            className="dialog-anim-card fixed z-[120] max-h-[280px] overflow-auto rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            {options.length === 0 && (
              <p className="px-4 py-2 text-center text-[13px] text-[var(--color-fg-subtle)]">
                אין אפשרויות
              </p>
            )}
            {options.map((o) => {
              const active = o.value === value;
              return (
                <button
                  key={o.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    onChange(o.value);
                    setOpen(false);
                  }}
                  className={[
                    "flex w-full items-center justify-between gap-3 px-4 py-2.5 text-right text-[14px] transition-colors hover:bg-[var(--color-bg-soft)]",
                    active
                      ? "font-semibold text-[var(--color-primary-strong)]"
                      : "text-[var(--color-fg)]",
                  ].join(" ")}
                >
                  <span className="flex items-center gap-2">
                    {o.hint && (
                      <span className="text-[12px] text-[var(--color-fg-subtle)]">
                        {o.hint}
                      </span>
                    )}
                    <span>{o.label}</span>
                  </span>
                  {active && (
                    <svg
                      width="14"
                      height="14"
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
                  )}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
