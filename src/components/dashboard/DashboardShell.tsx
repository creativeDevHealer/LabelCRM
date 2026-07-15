"use client";

import * as React from "react";
import { XIcon } from "@/components/icons";

type DashboardShellProps = {
  sidebar: React.ReactNode;
  header: React.ReactNode;
  children: React.ReactNode;
};

/**
 * Client shell for the dashboard layout — owns the mobile navigation state.
 *
 * Desktop (lg+): the sidebar renders as a persistent flex column exactly as
 * before. Below lg the sidebar disappears and a hamburger button appears at
 * the start of the header row; tapping it opens the sidebar as a
 * right-anchored slide-over drawer (RTL — the drawer slides in from the
 * right edge, matching the sidebar's resting side).
 *
 * The drawer closes on: backdrop click, Escape, the ✕ button, and any link
 * click inside the panel (nav rows are <a> elements, so navigating away
 * always dismisses the drawer).
 */
export function DashboardShell({
  sidebar,
  header,
  children,
}: DashboardShellProps) {
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  // Two-phase mount so the slide-in transition actually animates: the panel
  // mounts translated off-screen, then `entered` flips on the next frame and
  // the translate-x transition runs.
  const [entered, setEntered] = React.useState(false);

  React.useEffect(() => {
    if (!drawerOpen) {
      setEntered(false);
      return;
    }
    const id = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(id);
  }, [drawerOpen]);

  // Close on Escape while the drawer is open.
  React.useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  const closeDrawer = React.useCallback(() => setDrawerOpen(false), []);

  return (
    <>
      {/* Persistent sidebar — desktop only. */}
      <div className="hidden shrink-0 lg:flex">{sidebar}</div>

      <div className="flex flex-1 flex-col overflow-hidden">
        {/* Header row: hamburger (mobile only) + the existing header. The
            hamburger cell is self-stretch with its own border-b so the
            header's bottom border reads as one continuous line. */}
        <div className="flex shrink-0 items-stretch">
          <div className="flex items-center border-b border-[var(--color-border-soft)] bg-white ps-3 lg:hidden">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="פתח תפריט ניווט"
              aria-haspopup="dialog"
              aria-expanded={drawerOpen}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
          </div>
          <div className="min-w-0 flex-1">{header}</div>
        </div>

        {children}
      </div>

      {/* Mobile slide-over drawer — mounted only while open. */}
      {drawerOpen && (
        <div className="lg:hidden">
          {/* Backdrop */}
          <div
            aria-hidden="true"
            onClick={closeDrawer}
            className={[
              "fixed inset-0 z-[70] bg-black/40 transition-opacity duration-200",
              entered ? "opacity-100" : "opacity-0",
            ].join(" ")}
          />

          {/* Panel — right-anchored (RTL start side), slides in from the
              right. Any click that lands inside an <a> closes the drawer. */}
          <div
            role="dialog"
            aria-modal="true"
            aria-label="תפריט ניווט"
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("a")) closeDrawer();
            }}
            className={[
              "fixed inset-y-0 right-0 z-[71] w-fit max-w-[85vw] transition-transform duration-200 ease-out",
              entered ? "translate-x-0" : "translate-x-full",
            ].join(" ")}
          >
            <button
              type="button"
              onClick={closeDrawer}
              aria-label="סגור תפריט"
              className="absolute left-3 top-3 z-40 grid h-10 w-10 place-items-center rounded-full text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              <XIcon size={18} />
            </button>
            {sidebar}
          </div>
        </div>
      )}
    </>
  );
}
