"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { LayersIcon } from "@/components/icons";

/**
 * "פרויקטים מקושרים" — pick projects for a contact directly in the table.
 *
 * The column used to be a free-text input whose string had nothing to do with
 * `pipeline_items.contact_id`, so typing a project name linked nothing. This
 * writes the real relationship: checking a project sets its `contactId` to this
 * contact, unchecking clears it.
 *
 * The menu is PORTALLED to <body> rather than positioned inside the cell. The
 * contacts grid is a scroll container with `overflow` set, so an in-flow
 * popover is clipped by the first row it tries to escape — which is every row
 * except the last few.
 */

export type ProjectOption = {
  id: string;
  title: string;
  /** Contact this project is currently attached to, if any. */
  contactId: string | null;
  /** Display name of that contact — shown so re-assigning is a visible choice
   *  rather than a silent steal. */
  contactName?: string;
  /** Board the project lives on. Two boards routinely hold projects with the
   *  same or similar names ("test1" on SECOND, "test2" on לידים כלליים), and
   *  without this the list is a set of titles with no way to tell them apart. */
  pipelineName?: string;
};

export function LinkedProjectsCell({
  contactId,
  projects,
  onToggle,
  disabled = false,
}: {
  contactId: string;
  /** Every project in the workspace; linkage is read off `contactId`. */
  projects: ProjectOption[];
  /** `nextContactId` is this contact's id when linking, null when unlinking. */
  onToggle: (projectId: string, nextContactId: string | null) => Promise<void>;
  disabled?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [coords, setCoords] = React.useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);

  const linked = React.useMemo(
    () => projects.filter((p) => p.contactId === contactId),
    [projects, contactId],
  );

  const visible = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    // The board name is searchable too, so typing "SECOND" narrows to that
    // board's projects rather than returning nothing.
    const rows = q
      ? projects.filter(
          (p) =>
            p.title.toLowerCase().includes(q) ||
            (p.pipelineName ?? "").toLowerCase().includes(q),
        )
      : projects;
    // Linked first — the current state of the cell should be the first thing
    // you see, not something to scroll for — then grouped by board so two
    // similarly-named projects never sit adjacent without context.
    return [...rows].sort((a, b) => {
      const al = a.contactId === contactId ? 0 : 1;
      const bl = b.contactId === contactId ? 0 : 1;
      return (
        al - bl ||
        (a.pipelineName ?? "").localeCompare(b.pipelineName ?? "", "he") ||
        a.title.localeCompare(b.title, "he")
      );
    });
  }, [projects, query, contactId]);

  const place = React.useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = Math.max(260, r.width);
    const MENU_H = 320;
    // Flip above when there isn't room below — the last rows of a long table
    // are exactly where this gets used.
    const below = window.innerHeight - r.bottom;
    const top = below < MENU_H && r.top > MENU_H ? r.top - MENU_H - 4 : r.bottom + 4;
    setCoords({
      top,
      left: Math.min(
        Math.max(8, r.left),
        Math.max(8, window.innerWidth - width - 8),
      ),
      width,
    });
  }, []);

  React.useEffect(() => {
    if (!open) return;
    place();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    // Reposition rather than close: the grid scrolls under the menu.
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, place]);

  const toggle = async (p: ProjectOption) => {
    if (busyId) return;
    setBusyId(p.id);
    await onToggle(p.id, p.contactId === contactId ? null : contactId);
    setBusyId(null);
  };

  const label = linked.map((p) => p.title).join(", ");
  // Collapsed, the cell shows titles only — board names would make a narrow
  // column unreadable. The tooltip carries them, so two same-named projects
  // are still distinguishable without opening the menu.
  const labelTitle = linked
    .map((p) => (p.pipelineName ? `${p.title} — ${p.pipelineName}` : p.title))
    .join("\n");

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => {
          setQuery("");
          setOpen((o) => !o);
        }}
        aria-expanded={open}
        aria-label="בחירת פרויקטים מקושרים"
        className="flex w-full items-center gap-2 rounded-lg px-1 py-1 text-start transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-60"
      >
        <LayersIcon size={15} className="shrink-0 text-[#8B9BFF]" />
        {label ? (
          <span className="truncate text-[var(--color-fg)]" title={labelTitle}>
            {label}
          </span>
        ) : (
          <span className="text-[var(--color-fg-subtle)]">בחר פרויקט…</span>
        )}
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            dir="rtl"
            role="listbox"
            aria-multiselectable="true"
            style={{ top: coords.top, left: coords.left, width: coords.width }}
            className="dialog-anim-card fixed z-[140] overflow-hidden rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            <div className="border-b border-[var(--color-border-soft)] p-2">
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="חיפוש פרויקט…"
                className="h-9 w-full rounded-lg border border-[var(--color-border)] bg-white px-3 text-[13px] outline-none focus:border-[var(--color-primary)]"
              />
            </div>

            <div className="scrollbar-modern max-h-[240px] overflow-y-auto py-1">
              {visible.length === 0 && (
                <p className="px-4 py-6 text-center text-[12px] text-[var(--color-fg-muted)]">
                  {projects.length === 0
                    ? "אין פרויקטים במערכת"
                    : "לא נמצאו פרויקטים"}
                </p>
              )}
              {visible.map((p) => {
                const isLinked = p.contactId === contactId;
                // Attached to someone else — re-assigning is allowed but must
                // be an informed choice, so the current owner is named.
                const takenBy =
                  !isLinked && p.contactId ? (p.contactName ?? "איש קשר אחר") : "";
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="option"
                    aria-selected={isLinked}
                    disabled={busyId !== null}
                    onClick={() => void toggle(p)}
                    className="flex w-full items-start gap-2.5 px-3 py-2 text-start transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-60"
                  >
                    <span
                      aria-hidden
                      className={[
                        "mt-[2px] grid h-[17px] w-[17px] shrink-0 place-items-center rounded-[5px] border transition-colors",
                        isLinked
                          ? "border-[var(--color-primary)] bg-[var(--color-primary)]"
                          : "border-[var(--color-border)] bg-white",
                      ].join(" ")}
                    >
                      {busyId === p.id ? (
                        <span className="h-2.5 w-2.5 animate-spin rounded-full border-2 border-[var(--color-primary)] border-t-transparent" />
                      ) : isLinked ? (
                        <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
                          <path
                            d="M2.5 6.2 4.8 8.5 9.5 3.5"
                            stroke="white"
                            strokeWidth="1.9"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      ) : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="min-w-0 truncate text-[13px] text-[var(--color-fg)]">
                          {p.title}
                        </span>
                        {p.pipelineName && (
                          // Which board this project lives on. Without it the
                          // menu is a list of bare titles, and two boards
                          // holding "test1"/"test2" are indistinguishable.
                          <span className="shrink-0 rounded-full bg-[var(--color-bg-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--color-fg-muted)]">
                            {p.pipelineName}
                          </span>
                        )}
                      </span>
                      {takenBy && (
                        <span className="block truncate text-[11px] text-[var(--color-fg-subtle)]">
                          משויך כרגע ל{takenBy}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
