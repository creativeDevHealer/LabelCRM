"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import type { TeamMember } from "@/lib/db/team-types";

/**
 * Searchable assignee picker — replaces the legacy hard-coded
 * `TASK_ASSIGNEE_OPTIONS` dropdown. Surfaces only ACTIVE team members
 * (loaded by the caller via `listActiveTeamMembersAction`) and shows
 * name + email + phone per the spec.
 *
 * The value persisted is the team member's NAME (string) so the
 * existing `Task.assignee: string` column doesn't need a schema
 * change. Email + phone are decorative for the picker UI only.
 *
 *   - Click the trigger → portal menu opens below it.
 *   - Type to filter (matches name, email, or phone).
 *   - Click a row → name commits, menu closes.
 *   - Outside-click / Escape → menu closes without changing the value.
 */
export function AssigneePicker({
  value,
  members,
  onChange,
  placeholder = "בחר אחראי",
  size = "md",
  className = "",
  menuWidth,
  renderTrigger,
}: {
  value: string;
  members: TeamMember[];
  onChange: (name: string) => void;
  placeholder?: string;
  size?: "sm" | "md";
  className?: string;
  menuWidth?: number;
  /** Override the default soft-gray pill trigger. When provided the
   *  callback receives the current value + a ref + an open/close
   *  helper, and the picker renders the supplied node instead of the
   *  built-in button. Used by the tasks table to display an avatar +
   *  name "cell" that opens the same searchable menu when clicked. */
  renderTrigger?: (args: {
    value: string;
    open: boolean;
    triggerRef: React.RefObject<HTMLButtonElement | null>;
    toggle: () => void;
  }) => React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [coords, setCoords] = React.useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      setCoords({
        top: rect.bottom + 6,
        left: rect.left,
        width: menuWidth ?? Math.max(rect.width, 280),
      });
    }
    setOpen(true);
    setQuery("");
    // Defer focus to next frame so the portal has time to mount.
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !menuRef.current?.contains(t)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  /**
   * What this member is shown as, and stored as.
   *
   * `Task.assignee` is a plain string keyed on the member's name, so a member
   * whose profile has no name yet used to render as a blank row that stored an
   * empty assignee when clicked — indistinguishable from "not in the list".
   * Falling back to the email keeps such a member both visible and assignable.
   */
  const labelOf = React.useCallback(
    (m: TeamMember) => m.fullName.trim() || m.email.trim(),
    [],
  );

  const filtered = React.useMemo(() => {
    // Nothing to label with means nothing to store — never offer the row.
    const usable = members.filter((m) => labelOf(m));
    const q = query.trim().toLowerCase();
    if (!q) return usable;
    return usable.filter(
      (m) =>
        m.fullName.toLowerCase().includes(q) ||
        (m.email && m.email.toLowerCase().includes(q)) ||
        (m.phone && m.phone.includes(q)),
    );
  }, [members, query, labelOf]);

  const triggerCls =
    size === "sm"
      ? "h-9 px-3 text-[13px] rounded-lg"
      : "h-11 px-4 text-[14px] rounded-xl";

  const toggle = () => (open ? setOpen(false) : openMenu());

  return (
    <>
      {renderTrigger
        ? renderTrigger({ value, open, triggerRef, toggle })
        : (
          <button
            ref={triggerRef}
            type="button"
            aria-label="בחר אחראי"
            aria-expanded={open}
            onClick={toggle}
            className={[
              "flex w-full items-center justify-between bg-[var(--color-bg-soft)] text-right outline-none transition-colors focus-visible:ring-1 focus-visible:ring-[var(--color-primary)]",
              triggerCls,
              className,
            ].join(" ")}
          >
            <span
              className={
                value
                  ? "min-w-0 flex-1 truncate text-[var(--color-fg)]"
                  : "min-w-0 flex-1 truncate text-[var(--color-fg-subtle)]"
              }
            >
              {value || placeholder}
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
        )}

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            dir="rtl"
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              top: coords.top,
              left: coords.left,
              width: coords.width,
            }}
            className="dialog-anim-card fixed z-[120] max-h-[320px] overflow-hidden rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            <div className="border-b border-[var(--color-border-soft)] p-2">
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="חפש לפי שם / מייל / טלפון..."
                className="h-9 w-full rounded-lg bg-[var(--color-bg-soft)] px-3 text-right text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:ring-1 focus:ring-[var(--color-primary)]"
              />
            </div>
            <div className="scrollbar-modern max-h-[260px] overflow-y-auto py-1">
              {filtered.length === 0 ? (
                <p className="px-4 py-6 text-center text-[12.5px] text-[var(--color-fg-subtle)]">
                  {members.length === 0
                    ? "אין משתמשים פעילים במערכת"
                    : "אין תוצאות לחיפוש"}
                </p>
              ) : (
                filtered.map((m) => {
                  const label = labelOf(m);
                  const active = label === value;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        onChange(label);
                        setOpen(false);
                      }}
                      className={[
                        "flex w-full items-center gap-2.5 px-3 py-2 text-right transition-colors hover:bg-[var(--color-bg-soft)]",
                        active
                          ? "bg-[var(--color-primary-bg)]/60"
                          : "",
                      ].join(" ")}
                    >
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#9DD9B8] text-[11px] font-bold text-white">
                        {initials(label)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-[var(--color-fg)]">
                          {label}
                        </span>
                        {(m.email || m.phone) && (
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--color-fg-muted)]">
                            {m.email && (
                              <span dir="ltr" className="truncate">
                                {m.email}
                              </span>
                            )}
                            {m.phone && (
                              <span dir="ltr" className="truncate">
                                {m.phone}
                              </span>
                            )}
                          </span>
                        )}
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
                          className="shrink-0 text-[var(--color-primary)]"
                          aria-hidden="true"
                        >
                          <path d="M20 6 9 17l-5-5" />
                        </svg>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return parts[0][0] + parts[1][0];
  return name.trim().slice(0, 2) || "?";
}
