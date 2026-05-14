"use client";

import * as React from "react";
import { CheckIcon, ChevronDownIcon, SearchIcon, XIcon } from "../icons";

export type SelectOption = { value: string; label: string };

type Props = {
  options: SelectOption[];
  value: string | null;
  onChange: (value: string) => void;
  label?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  startIcon?: React.ReactNode;
  /**
   * When the search yields no matches, render this option instead of a
   * "no results" message. The callback receives the typed search text so the
   * caller can pre-fill a custom-value input.
   */
  otherOption?: {
    label: (typed: string) => string;
    onSelect: (typed: string) => void;
  };
};

export function SearchSelect({
  options,
  value,
  onChange,
  label,
  placeholder = "בחר מהרשימה",
  searchPlaceholder = "חיפוש...",
  startIcon,
  otherOption,
}: Props) {
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const containerRef = React.useRef<HTMLDivElement>(null);
  const searchRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setSearch("");
      }
    };
    const escHandler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setSearch("");
      }
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("keydown", escHandler);
    searchRef.current?.focus();
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("keydown", escHandler);
    };
  }, [open]);

  const filtered = search
    ? options.filter((o) => o.label.includes(search))
    : options;
  const selected = options.find((o) => o.value === value) ?? null;

  return (
    <div className="flex flex-col gap-2">
      {label && (
        <label className="text-[13px] font-medium text-[var(--color-fg)]">
          {label}
        </label>
      )}
      <div ref={containerRef} className="relative">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className={[
            "relative h-[52px] w-full rounded-[14px] border bg-white text-right text-[15px] transition-colors",
            "focus:border-[var(--color-primary)] focus:outline-none",
            open ? "border-[var(--color-primary)]" : "border-[var(--color-border)]",
            startIcon ? "pr-12" : "pr-4",
            "pl-12",
          ].join(" ")}
        >
          {startIcon && (
            <span className="pointer-events-none absolute inset-y-0 right-4 z-10 flex items-center text-[var(--color-fg-subtle)]">
              {startIcon}
            </span>
          )}
          <span
            className={
              selected
                ? "text-[var(--color-fg)]"
                : "text-[var(--color-fg-subtle)]"
            }
          >
            {selected ? selected.label : placeholder}
          </span>
          <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-[var(--color-fg-subtle)]">
            <ChevronDownIcon
              size={18}
              style={{
                transform: open ? "rotate(180deg)" : undefined,
                transition: "transform 150ms",
              }}
            />
          </span>
        </button>

        {open && (
          <div className="absolute left-0 right-0 top-full z-20 mt-2 overflow-hidden rounded-[14px] border border-[var(--color-border)] bg-white shadow-[0_10px_30px_rgba(15,17,21,0.10)]">
            {/* Search bar at top */}
            <div className="flex h-[52px] items-center gap-3 border-b border-[var(--color-border)] px-5">
              <SearchIcon size={18} className="text-[var(--color-fg-subtle)]" />
              <input
                ref={searchRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={searchPlaceholder}
                className="flex-1 bg-transparent text-[14px] text-[var(--color-fg)] placeholder:text-[var(--color-fg-subtle)] outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  searchRef.current?.focus();
                }}
                className="text-[var(--color-fg-subtle)] transition-colors hover:text-[var(--color-fg)]"
                aria-label="נקה חיפוש"
              >
                <XIcon size={16} />
              </button>
            </div>
            <ul className="max-h-[280px] overflow-y-auto">
              {filtered.length === 0 &&
                (otherOption ? (
                  <li>
                    <button
                      type="button"
                      onClick={() => {
                        otherOption.onSelect(search.trim());
                        setOpen(false);
                        setSearch("");
                      }}
                      className="flex h-[52px] w-full items-center justify-between px-5 text-[15px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
                    >
                      <span>{otherOption.label(search.trim())}</span>
                    </button>
                  </li>
                ) : (
                  <li className="px-5 py-4 text-[14px] text-[var(--color-fg-subtle)]">
                    לא נמצאו תוצאות
                  </li>
                ))}
              {filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                return (
                  <li
                    key={opt.value}
                    className={
                      idx > 0
                        ? "border-t border-[var(--color-border-soft)]"
                        : ""
                    }
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                        setSearch("");
                      }}
                      className={[
                        "flex h-[52px] w-full items-center justify-between px-5 text-[15px] transition-colors",
                        "hover:bg-[var(--color-bg-soft)]",
                        isSelected
                          ? "font-medium text-[var(--color-primary-strong)]"
                          : "text-[var(--color-fg)]",
                      ].join(" ")}
                    >
                      <span>{opt.label}</span>
                      {isSelected && (
                        <CheckIcon
                          size={18}
                          className="text-[var(--color-primary-strong)]"
                        />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
