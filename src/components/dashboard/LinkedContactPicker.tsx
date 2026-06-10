"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import type { Contact } from "@/lib/db/contact-types";

/**
 * Searchable contact picker used by the task table's "linkedEntity"
 * (Contact / ישות מקושרת) inline cell. Mirrors the chrome and
 * portal-menu mechanics of `AssigneePicker`, but commits a contact ID
 * (so the caller can persist the FK + denormalised display fields)
 * instead of a free-text name.
 *
 * Same UX as AssigneePicker:
 *   - Trigger render is overridable via `renderTrigger`.
 *   - Menu opens via `createPortal` with `z-[120]` so it escapes any
 *     `overflow: hidden` ancestor (the table cell's `td` rule).
 *   - Search matches name, email, and phone — NOT company (a person's
 *     employer doesn't identify the person themselves).
 *   - Outside click / Escape / scroll / resize all close the menu.
 */
export function LinkedContactPicker({
  value,
  contacts,
  onChange,
  placeholder = "בחר איש קשר",
  menuWidth = 320,
  renderTrigger,
}: {
  /** Currently-linked contact id, or empty string when none. */
  value: string;
  /** Contacts the user can pick from. */
  contacts: Contact[];
  /** Fires when the user picks a row. Receives the chosen contact so
   *  callers can persist both the FK and the denormalised display
   *  copy (linkedEntity = "Name • Company"). Receives `null` when the
   *  user explicitly clears the link via the menu's "ללא" row. */
  onChange: (contact: Contact | null) => void;
  placeholder?: string;
  menuWidth?: number;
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
        width: menuWidth,
      });
    }
    setOpen(true);
    setQuery("");
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  React.useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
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
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        c.fullName.toLowerCase().includes(q) ||
        (c.email && c.email.toLowerCase().includes(q)) ||
        (c.phone && c.phone.replace(/\s/g, "").includes(q.replace(/\s/g, ""))),
    );
  }, [contacts, query]);

  const selected = contacts.find((c) => c.id === value);
  const toggle = () => (open ? setOpen(false) : openMenu());

  return (
    <>
      {renderTrigger ? (
        renderTrigger({ value, open, triggerRef, toggle })
      ) : (
        <button
          ref={triggerRef}
          type="button"
          onClick={toggle}
          className="flex h-9 w-full items-center justify-between rounded-lg bg-[var(--color-bg-soft)] px-3 text-[13px] text-right outline-none"
        >
          <span
            className={
              selected
                ? "min-w-0 flex-1 truncate text-[var(--color-fg)]"
                : "min-w-0 flex-1 truncate text-[var(--color-fg-subtle)]"
            }
          >
            {selected ? selected.fullName : placeholder}
          </span>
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
            style={{ top: coords.top, left: coords.left, width: coords.width }}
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
              {/* "ללא" row — clear the current link. Only renders when
                  there's actually something to clear, otherwise the
                  row would be a no-op. */}
              {selected && (
                <button
                  type="button"
                  onClick={() => {
                    onChange(null);
                    setOpen(false);
                  }}
                  className="flex w-full items-center gap-2 border-b border-[var(--color-border-soft)] px-3 py-2 text-right transition-colors hover:bg-[var(--color-bg-soft)]"
                >
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-dashed border-[var(--color-border)] text-[12px] text-[var(--color-fg-subtle)]">
                    —
                  </span>
                  <span className="text-[13px] text-[var(--color-fg-muted)]">
                    ללא איש קשר
                  </span>
                </button>
              )}
              {filtered.length === 0 ? (
                <p className="px-4 py-6 text-center text-[12.5px] text-[var(--color-fg-subtle)]">
                  {contacts.length === 0
                    ? "אין אנשי קשר זמינים"
                    : "אין תוצאות לחיפוש"}
                </p>
              ) : (
                filtered.map((c) => {
                  const active = c.id === value;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        onChange(c);
                        setOpen(false);
                      }}
                      className={[
                        "flex w-full items-center gap-2.5 px-3 py-2 text-right transition-colors hover:bg-[var(--color-bg-soft)]",
                        active ? "bg-[var(--color-primary-bg)]/60" : "",
                      ].join(" ")}
                    >
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#9DD9B8] text-[11px] font-bold text-white">
                        {initials(c.fullName)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-[var(--color-fg)]">
                          {c.fullName}
                        </span>
                        {(c.email || c.phone) && (
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--color-fg-muted)]">
                            {c.email && (
                              <span dir="ltr" className="truncate">
                                {c.email}
                              </span>
                            )}
                            {c.phone && (
                              <span dir="ltr" className="truncate">
                                {c.phone}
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
