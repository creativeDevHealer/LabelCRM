"use client";

/* eslint-disable @next/next/no-img-element */
import * as React from "react";
import Link from "next/link";
import {
  CalendarIcon,
  CheckIcon,
  CheckSquareIcon,
  SearchIcon,
  UsersIcon,
  XIcon,
} from "@/components/icons";
import { NotificationCenter } from "@/components/dashboard/NotificationCenter";
import {
  countUnreadNotificationsAction,
} from "@/app/dashboard/notifications/actions";
import { useNotificationStream } from "@/lib/use-notification-stream";
import { TeamSwitcher } from "@/components/dashboard/TeamSwitcher";

type HeaderProps = {
  fullName: string;
  role?: string;
  avatarUrl?: string | null;
  /** Name of the team the user is currently scoped into (cookie-driven).
   *  Renders in the TeamSwitcher chip alongside the bell + profile. */
  currentTeamName?: string;
};

export function Header({
  fullName,
  role = "מנהל מערכת",
  avatarUrl,
  currentTeamName = "",
}: HeaderProps) {
  // ⌘ on macOS, Ctrl on everything else. Rendered client-side so it stays in
  // sync with the user's device.
  const [shortcutKey, setShortcutKey] = React.useState("⌘");
  React.useEffect(() => {
    const isMac =
      typeof navigator !== "undefined" &&
      /Mac|iPod|iPhone|iPad/.test(navigator.platform);
    setShortcutKey(isMac ? "⌘" : "Ctrl");
  }, []);

  return (
    // Same reasoning as the Sidebar's `translate="no"`: keep the nav
    // chrome out of browser auto-translation so the search placeholder,
    // user-name caption, and aria-labels can't mismatch between SSR HTML
    // and post-translation DOM. Main-content translation still works.
    <header
      translate="no"
      className="relative flex h-[80px] shrink-0 items-center justify-end gap-5 border-b border-[var(--color-border-soft)] bg-white px-6 lg:px-8"
    >
      {/* Search bar — absolutely centered in the header so it stays in the
          middle regardless of how much room the profile cluster takes. */}
      <label className="absolute left-1/2 top-1/2 flex h-11 w-full max-w-[520px] -translate-x-1/2 -translate-y-1/2 items-center gap-3 rounded-full bg-[var(--color-bg-soft)] px-4">
        <SearchIcon
          size={18}
          className="shrink-0 text-[var(--color-fg-muted)]"
        />
        <input
          type="search"
          placeholder="חיפוש מהיר בדשבורד..."
          className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-muted)]"
        />
        <div className="flex shrink-0 items-center gap-1">
          <Kbd>{shortcutKey}</Kbd>
          <Kbd>K</Kbd>
        </div>
      </label>

      {/* Team switcher chip — sits between the search bar and the
          notification cluster on the RTL end. Lists every team the
          user can switch into (their owned team + any team they
          accepted an invitation to). Clicking sets a cookie and
          full-reloads the page. */}
      {currentTeamName && <TeamSwitcher initialTeamName={currentTeamName} />}

      {/* Spec 14 — bell now opens the full Notification Center
          slide-in panel (Unread / Read / All tabs). The dropdown
          chrome is gone; the bell is just a launcher with a live
          unread-count badge. */}
      <NotificationLauncher />

      {/* Divider between notification and profile. */}
      <span
        aria-hidden="true"
        className="h-8 w-px shrink-0 bg-[var(--color-border-soft)]"
      />

      {/* Profile cluster — RTL end (left). Click opens the user dropdown. */}
      <ProfileMenu
        fullName={fullName}
        role={role}
        avatarUrl={avatarUrl ?? null}
      />
    </header>
  );
}

/**
 * Spec 14 — bell launcher. Renders the bell icon with a live
 * unread-count badge fetched from the DB (not the old hard-coded
 * sample data) and opens the full NotificationCenter slide-in panel
 * on click. The center handles its own list, tabs, and actions.
 *
 * Badge refresh: we re-fetch the count on mount, on `window.focus`
 * (so opening the tab after working elsewhere updates the badge),
 * and every time the center closes (so dismissals reflect on the
 * bell immediately).
 */
function NotificationLauncher() {
  const [open, setOpen] = React.useState(false);
  const [unreadCount, setUnreadCount] = React.useState(0);

  const refresh = React.useCallback(async () => {
    try {
      const c = await countUnreadNotificationsAction();
      setUnreadCount(c);
    } catch {
      /* leave stale count rather than crashing the header */
    }
  }, []);

  React.useEffect(() => {
    void refresh();
    const onFocus = () => {
      void refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  // Spec 14 follow-up — Supabase Realtime push. Always subscribed
  // while the launcher is mounted (i.e. user is signed in) so the
  // badge bumps the moment an event source fires `createNotification`.
  // We optimistically nudge the count instead of re-querying so the
  // user sees the change with zero latency.
  useNotificationStream(
    true,
    React.useCallback((evt) => {
      if (evt.kind === "insert") {
        if (!evt.notification.readAt) setUnreadCount((c) => c + 1);
      } else if (evt.kind === "update") {
        // A row flipped read/unread; safer to re-query than to
        // diff old vs new state we don't have here.
        void refresh();
      } else if (evt.kind === "delete") {
        // Could have been read or unread; safest to re-query.
        void refresh();
      }
    }, [refresh]),
  );

  const handleClose = () => {
    setOpen(false);
    // Re-sync the badge once the center has potentially marked
    // things read / cleared the inbox.
    void refresh();
  };

  return (
    // The wrapper is `relative` so the dropdown inside
    // `NotificationCenter` can anchor itself via `absolute top-full`.
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="התראות"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors hover:bg-[var(--color-bg-soft)]"
      >
        <img
          src="/assets/header-icons/notification.svg"
          alt=""
          width={22}
          height={22}
          className="select-none"
          draggable={false}
        />
        {unreadCount > 0 && (
          <span
            aria-label={`${unreadCount} התראות חדשות`}
            className="pointer-events-none absolute left-1 top-1 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--color-error)] px-1 text-[10px] font-bold text-white ring-2 ring-white"
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>
      <NotificationCenter open={open} onClose={handleClose} />
    </div>
  );
}

function ProfileMenu({
  fullName,
  role,
  avatarUrl,
}: {
  fullName: string;
  role: string;
  avatarUrl: string | null;
}) {
  const [open, setOpen] = React.useState(false);
  const [confirmingSignout, setConfirmingSignout] = React.useState(false);
  const wrapperRef = React.useRef<HTMLDivElement>(null);

  // Close on outside click + Escape.
  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (
        wrapperRef.current &&
        !wrapperRef.current.contains(e.target as Node)
      ) {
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

  return (
    <div ref={wrapperRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="group flex shrink-0 items-center gap-3"
      >
        <div className="hidden flex-col items-end leading-tight md:flex">
          <span className="text-[15px] font-semibold text-[var(--color-fg)]">
            {fullName || "—"}
          </span>
          <span className="text-[12px] text-[var(--color-fg-muted)]">
            {role}
          </span>
        </div>
        <div className="relative">
          <Avatar src={avatarUrl} name={fullName} />
          <span
            aria-hidden="true"
            className={[
              "absolute -bottom-2 left-1/2 grid h-4 w-4 -translate-x-1/2 place-items-center rounded-full bg-white text-[var(--color-fg)] shadow-[0_1px_4px_rgba(15,17,21,0.18)] ring-2 ring-white",
              "opacity-0 transition-opacity duration-150 group-hover:opacity-100",
              // Keep the chevron visible while the menu is open so the
              // affordance stays consistent.
              open ? "opacity-100" : "",
            ].join(" ")}
          >
            <svg
              width="8"
              height="8"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </span>
        </div>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute left-0 top-full z-50 mt-3 w-[180px] overflow-hidden rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,17,21,0.12)] ring-1 ring-[var(--color-border-soft)]"
        >
          <Link
            href="/dashboard/profile"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="block px-5 py-3 text-right text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            עריכת פרופיל
          </Link>
          <div className="mx-5 h-px bg-[var(--color-border-soft)]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setConfirmingSignout(true);
            }}
            className="block w-full px-5 py-3 text-right text-[14px] font-medium text-[var(--color-error)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            יציאה מהמערכת
          </button>
        </div>
      )}

      {confirmingSignout && (
        <SignoutConfirmDialog
          onCancel={() => setConfirmingSignout(false)}
        />
      )}
    </div>
  );
}

function SignoutConfirmDialog({ onCancel }: { onCancel: () => void }) {
  // Close on Escape.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="signout-title"
      onClick={onCancel}
      className="dialog-anim-backdrop fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        {/* Header row: icon + title + subtitle on the right (RTL start);
            close button on the left (RTL end). */}
        <div className="flex items-start justify-between gap-4 p-5">
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#FEE2E5]"
            >
              <LogoutGlyph />
            </span>
            <div className="flex flex-col">
              <h2
                id="signout-title"
                className="text-[18px] font-bold leading-tight text-[var(--color-fg)]"
              >
                התנתקות מהמערכת?
              </h2>
              <p className="mt-0.5 text-[13px] text-[var(--color-fg-muted)]">
                כבר הולכים?
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="סגור"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            <XIcon size={16} />
          </button>
        </div>

        <div className="h-px bg-[var(--color-border-soft)]" />

        {/* Body */}
        <div className="px-5 py-6 text-right">
          <p className="text-[14px] text-[#666666]">
            האם אתה בטוח שברצונך לצאת?
          </p>
        </div>

        <div className="h-px bg-[var(--color-border-soft)]" />

        {/* Footer: Cancel on right (RTL start), Logout on left (RTL end). */}
        <div className="flex gap-3 bg-[var(--color-bg-soft)]/60 p-5">
          <button
            type="button"
            onClick={onCancel}
            className="h-12 flex-1 rounded-xl border border-[var(--color-border)] bg-white text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            ביטול
          </button>
          <form action="/auth/signout" method="post" className="flex-1">
            <button
              type="submit"
              className="h-12 w-full rounded-xl bg-[#FF2056] text-[14px] font-medium text-white transition-opacity hover:opacity-90"
            >
              התנתקות
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

function LogoutGlyph() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="#FF2056"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {/* Door on the LEFT, arrow exiting to the RIGHT — matches the design. */}
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}

function Avatar({ src, name }: { src: string | null; name: string }) {
  if (src) {
    return (
      <img
        src={src}
        alt={name}
        width={44}
        height={44}
        className="h-11 w-11 shrink-0 select-none rounded-full object-cover"
        draggable={false}
      />
    );
  }
  // Placeholder: first character of the user's name in a lavender circle.
  const initial = (name || "?").trim().charAt(0).toUpperCase();
  return (
    <span
      className="grid h-11 w-11 shrink-0 select-none place-items-center rounded-full bg-[var(--color-primary-bg)] text-[16px] font-semibold text-[var(--color-primary-strong)]"
      aria-hidden="true"
    >
      {initial}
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
