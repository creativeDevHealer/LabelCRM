"use client";

import * as React from "react";
import { Spinner } from "@/components/ui/Spinner";
import type { ContactGroup } from "@/lib/db/contact-groups-types";

/**
 * Bulk-bar "add to group" control. Lists the team's static groups (dynamic
 * groups have rule-based membership, so they can't take manual members) and
 * adds the current selection to the chosen one. Opens upward — it lives in
 * the floating bulk-action bar pinned to the bottom of the viewport.
 */
export function AddToGroupMenu({
  groups,
  busy,
  onAdd,
  onManage,
  placement = "up",
}: {
  groups: ContactGroup[];
  busy: boolean;
  onAdd: (groupId: string) => void;
  onManage: () => void;
  /** Spec 8 §17 — the broadcast recipient step sits near the top of the
   *  page, so it opens the menu downward instead. */
  placement?: "up" | "down";
}) {
  const [open, setOpen] = React.useState(false);
  const btnRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const staticGroups = groups.filter((g) => g.kind === "static");

  return (
    <div className="relative">
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        disabled={busy}
        className="inline-flex h-9 items-center gap-2 rounded-[8px] border border-[var(--color-border)] bg-white px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-60"
      >
        {busy && <Spinner size={14} />}
        <span>הוסף לקבוצה</span>
        <CaretGlyph />
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          className={`absolute right-0 ${placement === "down" ? "top-full mt-2" : "bottom-full mb-2"} z-30 w-[220px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]`}
        >
          {staticGroups.length === 0 ? (
            <p className="px-4 py-3 text-right text-[13px] text-[var(--color-fg-muted)]">
              אין קבוצות ידניות עדיין
            </p>
          ) : (
            <div className="max-h-[240px] overflow-y-auto">
              {staticGroups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    onAdd(g.id);
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-right text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
                >
                  <span className="truncate">{g.name}</span>
                  <span className="shrink-0 text-[12px] text-[var(--color-fg-muted)]">
                    {g.memberCount}
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="my-1 h-px bg-[var(--color-border-soft)]" />
          <button
            type="button"
            onClick={() => {
              onManage();
              setOpen(false);
            }}
            className="flex w-full items-center gap-2 px-4 py-2.5 text-right text-[13px] font-medium text-[var(--color-primary)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            <span>＋ קבוצה חדשה / ניהול</span>
          </button>
        </div>
      )}
    </div>
  );
}

function CaretGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}
