"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { SearchIcon } from "@/components/icons";
import { globalSearchAction } from "@/app/dashboard/search/actions";
import type {
  SearchResult,
  SearchResults,
  SearchResultType,
} from "@/lib/db/search";

const GROUP_ORDER: { key: keyof Omit<SearchResults, "total">; label: string }[] =
  [
    { key: "contacts", label: "אנשי קשר" },
    { key: "pipeline", label: "פייפליין" },
    { key: "tasks", label: "משימות" },
    { key: "events", label: "פגישות" },
    { key: "documents", label: "מסמכים" },
  ];

/**
 * Header command palette. Live cross-entity search (contacts / pipeline /
 * tasks / documents) with debounced queries, keyboard navigation, and
 * ⌘K / Ctrl+K to focus. Selecting a result deep-links into the relevant
 * section (each view opens the matching record via its `?open…=<id>` param).
 */
export function GlobalSearch() {
  const router = useRouter();
  const [shortcutKey, setShortcutKey] = React.useState("⌘");
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<SearchResults | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(0);

  const inputRef = React.useRef<HTMLInputElement>(null);
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const labelRef = React.useRef<HTMLLabelElement>(null);
  const dropdownRef = React.useRef<HTMLDivElement>(null);
  const reqId = React.useRef(0);
  // The dropdown renders in a portal (below) so no ancestor `overflow-hidden`
  // (the app shell clips its content column) can hide it. We track the input's
  // on-screen box to anchor the fixed-position panel under it.
  const [anchor, setAnchor] = React.useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);

  React.useEffect(() => {
    const isMac =
      typeof navigator !== "undefined" &&
      /Mac|iPod|iPhone|iPad/.test(navigator.platform);
    setShortcutKey(isMac ? "⌘" : "Ctrl");
  }, []);

  // Flattened result list for keyboard navigation (matches render order).
  const flat = React.useMemo<SearchResult[]>(() => {
    if (!results) return [];
    return GROUP_ORDER.flatMap((g) => results[g.key]);
  }, [results]);

  // ⌘K / Ctrl+K focuses the search from anywhere.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Close on outside click. The dropdown lives in a portal, so it's checked
  // separately from the input wrapper (a click inside it must NOT close).
  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (wrapperRef.current?.contains(t)) return;
      if (dropdownRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [open]);

  // Keep the portal dropdown anchored under the input as the layout shifts.
  React.useEffect(() => {
    if (!(open && query.trim().length >= 2)) return;
    const update = () => {
      const el = labelRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setAnchor({ top: r.bottom + 8, left: r.left, width: r.width });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, query]);

  // Debounced search.
  React.useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    const id = ++reqId.current;
    const handle = setTimeout(async () => {
      const res = await globalSearchAction(q);
      // Ignore out-of-order responses.
      if (id !== reqId.current) return;
      setResults(res);
      setActiveIndex(0);
      setLoading(false);
    }, 250);
    return () => clearTimeout(handle);
  }, [query]);

  const go = (result: SearchResult) => {
    setOpen(false);
    setQuery("");
    setResults(null);
    router.push(result.href);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setOpen(false);
      inputRef.current?.blur();
      return;
    }
    if (!flat.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % flat.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + flat.length) % flat.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = flat[activeIndex];
      if (target) go(target);
    }
  };

  const showDropdown = open && query.trim().length >= 2;

  return (
    <div
      ref={wrapperRef}
      // In flow, not absolutely centered. It used to be positioned at
      // `left-1/2` regardless of the header cluster's width, so it had no way
      // to know how much room the team switcher and profile actually needed —
      // and simply overlapped them once the window narrowed.
      //
      // As a flex item it grows into whatever space is left, capped at the
      // 520px design width, and `mx-auto` absorbs the remaining free space so
      // it still reads as centered when the header is wide.
      //
      // Still hidden below md: at that width there is no room for a search
      // field and the cluster, and shrinking it further makes it unusable
      // rather than merely tight.
      className="relative mx-auto hidden min-w-0 max-w-[320px] flex-1 md:block lg:max-w-[520px]"
    >
      <label
        ref={labelRef}
        // Focus ring matters more here than on a normal input: the search box
        // is always on screen, so pressing ⌘K used to produce no visible
        // change at all — the shortcut landed, but looked like it did nothing.
        className="flex h-11 w-full items-center gap-3 rounded-full bg-[var(--color-bg-soft)] px-4 transition-shadow focus-within:bg-white focus-within:ring-2 focus-within:ring-[var(--color-primary)]"
      >
        <SearchIcon
          size={18}
          className="shrink-0 text-[var(--color-fg-muted)]"
        />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          // Names what is actually searchable. "חיפוש מהיר בדשבורד" described
          // where the box lives rather than what it finds, which left the
          // whole control — shortcut included — reading as decoration.
          placeholder="חיפוש אנשי קשר, פרויקטים, משימות, פגישות ומסמכים..."
          className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-muted)]"
        />
        {/* The badge is a hint, not a control — but it sits at the far end of
            a 520px bar, so on its own it reads as a stray pill. The tooltip
            makes it self-explanatory on hover. */}
        <div
          className="flex shrink-0 items-center gap-1"
          title={`${shortcutKey}+K — מעבר מהיר לחיפוש מכל מקום במערכת`}
        >
          <Kbd>{shortcutKey}</Kbd>
          <Kbd>K</Kbd>
        </div>
      </label>

      {showDropdown &&
        anchor &&
        createPortal(
        <div
          ref={dropdownRef}
          role="listbox"
          dir="rtl"
          style={{
            position: "fixed",
            top: anchor.top,
            left: anchor.left,
            width: anchor.width,
            zIndex: 60,
          }}
          className="max-h-[70vh] overflow-y-auto rounded-2xl bg-white p-2 shadow-[0_16px_48px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
        >
          {loading && !results && (
            <div className="px-3 py-6 text-center text-[13px] text-[var(--color-fg-muted)]">
              מחפש...
            </div>
          )}

          {results && results.total === 0 && !loading && (
            <div className="px-3 py-6 text-center text-[13px] text-[var(--color-fg-muted)]">
              לא נמצאו תוצאות עבור &ldquo;{query.trim()}&rdquo;
            </div>
          )}

          {results &&
            GROUP_ORDER.map((group) => {
              const rows = results[group.key];
              if (rows.length === 0) return null;
              return (
                <div key={group.key} className="mb-1 last:mb-0">
                  <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--color-fg-muted)]">
                    {group.label}
                  </div>
                  {rows.map((row) => {
                    const idx = flat.indexOf(row);
                    const active = idx === activeIndex;
                    return (
                      <button
                        key={`${row.type}-${row.id}`}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => go(row)}
                        className={[
                          "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-right transition-colors",
                          active
                            ? "bg-[var(--color-bg-soft)]"
                            : "hover:bg-[var(--color-bg-soft)]",
                        ].join(" ")}
                      >
                        <ResultIcon type={row.type} />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-[14px] font-medium text-[var(--color-fg)]">
                            {row.title}
                          </span>
                          <span className="truncate text-[12px] text-[var(--color-fg-muted)]">
                            {row.subtitle}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
        </div>,
          document.body,
        )}
    </div>
  );
}

function ResultIcon({ type }: { type: SearchResultType }) {
  const paths: Record<SearchResultType, React.ReactNode> = {
    contact: (
      <>
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="12" cy="7" r="4" />
      </>
    ),
    task: (
      <>
        <path d="M9 11l3 3L22 4" />
        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
      </>
    ),
    pipeline: (
      <>
        <line x1="6" y1="3" x2="6" y2="15" />
        <circle cx="18" cy="6" r="3" />
        <circle cx="6" cy="18" r="3" />
        <path d="M18 9a9 9 0 0 1-9 9" />
      </>
    ),
    document: (
      <>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6" />
      </>
    ),
    event: (
      <>
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <path d="M16 2v4M8 2v4M3 10h18" />
      </>
    ),
  };
  return (
    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]">
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {paths[type]}
      </svg>
    </span>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="grid h-6 min-w-[24px] place-items-center rounded-md border border-[var(--color-border-soft)] bg-white px-1 text-[11px] font-medium text-[var(--color-fg-muted)] shadow-[0_1px_2px_rgba(15,17,21,0.06)]">
      {children}
    </kbd>
  );
}
