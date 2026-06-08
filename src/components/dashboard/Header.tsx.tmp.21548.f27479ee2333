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

type NotificationType =
  | "lead"
  | "task-urgent"
  | "meeting"
  | "quote"
  | "task-complete";

type AppNotification = {
  id: string;
  type: NotificationType;
  title: string;
  description: string;
  timestamp: string;
  unread: boolean;
  /** Render timestamp in the urgent red color (overdue tasks, etc.). */
  timestampUrgent?: boolean;
};

const SAMPLE_NOTIFICATIONS: AppNotification[] = [
  {
    id: "1",
    type: "lead",
    title: "ליד חדש התקבל",
    description: 'התקבל ליד חדש "אורן זרוג" מקמפיין פייסבוק...',
    timestamp: "לפני 5 דקות",
    unread: true,
  },
  {
    id: "2",
    type: "task-urgent",
    title: "משימה פגת תוקף",
    description: "יש לך משימה דחופה לטיפול שלא בוצעה אתמול.",
    timestamp: "לפני שעה",
    unread: true,
    timestampUrgent: true,
  },
  {
    id: "3",
    type: "meeting",
    title: "פגישה בעוד חצי שעה",
    description: "פגישת זום עם חברת רוביקס מערכות תחל בקרוב.",
    timestamp: "היום, 14:00",
    unread: false,
  },
  {
    id: "4",
    type: "quote",
    title: "הצעת מחיר אושרה",
    description: 'הלקוח "כהן ובניו בע״מ" אישר את הצעת המחיר...',
    timestamp: "אתמול, 11:00",
    unread: false,
  },
  {
    id: "5",
    type: "task-complete",
    title: "משימה הושלמה",
    description: 'המשימה "איסוף" ...',
    timestamp: "אתמול, 09:30",
    unread: false,
  },
];

const TYPE_VISUAL: Record<
  NotificationType,
  { bg: string; fg: string; icon: React.ReactNode }
> = {
  lead: {
    bg: "#DBE6FF",
    fg: "#3B82F6",
    icon: <UsersIcon size={18} />,
  },
  "task-urgent": {
    bg: "#FFE9D6",
    fg: "#F97316",
    icon: (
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
        <circle cx="12" cy="12" r="10" />
        <line x1="12" y1="8" x2="12" y2="12" />
        <line x1="12" y1="16" x2="12.01" y2="16" />
      </svg>
    ),
  },
  meeting: {
    bg: "#E5F4D1",
    fg: "#7CB342",
    icon: <CalendarIcon size={18} />,
  },
  quote: {
    bg: "#E0E0FF",
    fg: "#6366F1",
    icon: (
      <span className="text-[15px] font-bold leading-none">₪</span>
    ),
  },
  "task-complete": {
    bg: "#F0E0FF",
    fg: "#A855F7",
    icon: <CheckSquareIcon size={18} />,
  },
};

type HeaderProps = {
  fullName: string;
  role?: string;
  avatarUrl?: string | null;
  hasNotification?: boolean;
};

export function Header({
  fullName,
  role = "מנהל מערכת",
  avatarUrl,
  hasNotification = true,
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

      {/* Notification bell — opens a dropdown panel on click. */}
      <NotificationMenu hasNotification={hasNotification} />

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

function NotificationMenu({ hasNotification }: { hasNotification: boolean }) {
  const [open, setOpen] = React.useState(false);
  const [notifications, setNotifications] =
    React.useState<AppNotification[]>(SAMPLE_NOTIFICATIONS);
  const wrapperRef = React.useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => n.unread).length;
  const hasItems = notifications.length > 0;

  const markAllAsRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })));
  };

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
        aria-label="התראות"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors hover:bg-[var(--color-bg-soft)]"
      >
        <img
          src="/assets/header-icons/notification.svg"
          alt=""
          width={22}
          height={22}
          className="select-none"
          draggable={false}
        />
        {hasNotification && unreadCount > 0 && (
          <span
            aria-hidden="true"
            className="absolute left-2 top-2 h-2 w-2 rounded-full bg-[var(--color-error)] ring-2 ring-white"
          />
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="התראות"
          className="dialog-anim-card absolute left-0 top-full z-50 mt-3 w-[360px] overflow-hidden rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,17,21,0.12)] ring-1 ring-[var(--color-border-soft)]"
        >
          {/* Header: title (with unread count when there are unreads) on the
              right; "mark all as read" on the left. */}
          <div className="flex items-center justify-between px-5 py-4">
            <h3 className="text-[16px] font-bold text-[var(--color-fg)]">
              התראות
              {unreadCount > 0 && (
                <span className="text-[var(--color-primary-strong)]">
                  {" "}
                  ({unreadCount} חדשות)
                </span>
              )}
            </h3>
            <button
              type="button"
              onClick={markAllAsRead}
              className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--color-primary-strong)] hover:underline"
            >
              <span>סמן הכל כנקרא</span>
              <CheckIcon size={14} />
            </button>
          </div>

          {hasItems ? (
            // Populated state: list of notifications + settings footer band.
            <>
              <div className="h-px bg-[var(--color-border-soft)]" />
              <ul className="scrollbar-modern max-h-[440px] overflow-y-auto">
                {notifications.map((n, idx) => (
                  <li
                    key={n.id}
                    className={
                      idx > 0 ? "border-t border-[var(--color-border-soft)]" : ""
                    }
                  >
                    <NotificationItem notification={n} />
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="block w-full border-t border-[var(--color-border-soft)] px-5 py-3 text-center text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                הצג את כל ההתראות בהגדרות
              </button>
            </>
          ) : (
            // Empty state: settings band above the bell illustration.
            <>
              <button
                type="button"
                className="block w-full border-y border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/40 px-5 py-3 text-center text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                הצג את כל ההתראות בהגדרות
              </button>
              <div className="flex min-h-[440px] flex-col items-center justify-center px-5 py-10">
                <img
                  src="/assets/header-icons/no-notification.svg"
                  alt=""
                  width={160}
                  height={160}
                  className="select-none"
                  draggable={false}
                />
                <p className="mt-4 text-[14px] text-[var(--color-fg-muted)]">
                  אין לך התראות עדיין :)
                </p>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function NotificationItem({ notification }: { notification: AppNotification }) {
  const visual = TYPE_VISUAL[notification.type];
  return (
    <div className="relative flex items-start gap-3 px-5 py-4">
      {/* Type icon — colored circular swatch on the right (RTL start). */}
      <span
        aria-hidden="true"
        className="grid h-10 w-10 shrink-0 place-items-center rounded-full"
        style={{ backgroundColor: visual.bg, color: visual.fg }}
      >
        {visual.icon}
      </span>

      {/* Body — title, description, timestamp. */}
      <div className="min-w-0 flex-1">
        <h4 className="text-[14px] font-bold text-[var(--color-fg)]">
          {notification.title}
        </h4>
        <p className="mt-1 text-[13px] leading-snug text-[var(--color-fg-muted)]">
          {notification.description}
        </p>
        <p
          className={[
            "mt-1.5 text-[12px]",
            notification.timestampUrgent
              ? "font-medium text-[#FF2056]"
              : "text-[var(--color-fg-subtle)]",
          ].join(" ")}
        >
          {notification.timestamp}
        </p>
      </div>

      {/* Unread indicator — small vertical pill on the FAR RIGHT (RTL start)
          of the row, sized to 80% of the row height. */}
      {notification.unread && (
        <span
          aria-hidden="true"
          className="absolute right-2 top-1/2 h-[70%] w-1 -translate-y-1/2 rounded-full"
          style={{ backgroundColor: visual.fg }}
        />
      )}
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
