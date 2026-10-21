"use client";

/* eslint-disable @next/next/no-img-element */
import * as React from "react";
import Link from "next/link";
import {
  CalendarIcon,
  CheckIcon,
  CheckSquareIcon,
  UsersIcon,
} from "@/components/icons";
import {
  deleteNotificationAction,
  getNotificationPreferencesAction,
  listNotificationsAction,
  markAllNotificationsReadAction,
  markNotificationReadAction,
  markNotificationUnreadAction,
  setNotificationPreferenceAction,
} from "@/app/dashboard/notifications/actions";
import {
  filterByCategory,
  formatNotificationTime,
  isUnread,
  NOTIFICATION_CATEGORY_LABELS,
  NOTIFICATION_DOMAIN_DESCRIPTIONS,
  NOTIFICATION_DOMAIN_LABELS,
  NOTIFICATION_DOMAIN_ORDER,
  type Notification,
  type NotificationCategory,
  type NotificationDomain,
  type NotificationType,
} from "@/lib/db/notification-types";
import { useNotificationStream } from "@/lib/use-notification-stream";

/**
 * Spec 14 — Notification Center dropdown.
 *
 * Visual language mirrors the original sample-data mockup:
 *   - 360-wide dropdown anchored under the bell
 *   - Header: "התראות (N חדשות)" on the right, "סמן הכל כנקרא" on the left
 *   - Each row: colored circular icon disc + title/body/time + vertical
 *     unread pill on the visual-right (RTL start)
 *   - Empty state: `no-notification.svg` illustration
 *
 * The new features layered on top:
 *   - Tab bar (Unread / Read / All)
 *   - Settings page reachable via small gear in the header
 *   - Real DB-backed notifications + realtime updates
 */
export function NotificationCenter({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [items, setItems] = React.useState<Notification[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [category, setCategory] = React.useState<NotificationCategory>("unread");
  const [error, setError] = React.useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = React.useState(false);

  const reload = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await listNotificationsAction();
      setItems(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "טעינת התראות נכשלה");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;
    void reload();
  }, [open, reload]);

  // Realtime push while the dropdown is open.
  useNotificationStream(
    open,
    React.useCallback((evt) => {
      if (evt.kind === "insert") {
        setItems((prev) =>
          prev.some((n) => n.id === evt.notification.id)
            ? prev
            : [evt.notification, ...prev],
        );
      } else if (evt.kind === "update") {
        setItems((prev) =>
          prev.map((n) => (n.id === evt.notification.id ? evt.notification : n)),
        );
      } else if (evt.kind === "delete") {
        setItems((prev) => prev.filter((n) => n.id !== evt.id));
      }
    }, []),
  );

  // Outside-click + Escape close.
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const counts = React.useMemo(() => {
    const unread = items.filter(isUnread).length;
    return { unread, read: items.length - unread, all: items.length };
  }, [items]);

  const visible = React.useMemo(
    () => filterByCategory(items, category),
    [items, category],
  );

  const handleMarkRead = async (id: string) => {
    setItems((prev) =>
      prev.map((n) =>
        n.id === id ? { ...n, readAt: new Date().toISOString() } : n,
      ),
    );
    const res = await markNotificationReadAction(id);
    if (res.error) {
      setError(res.error);
      void reload();
    }
  };

  const handleMarkUnread = async (id: string) => {
    setItems((prev) =>
      prev.map((n) => (n.id === id ? { ...n, readAt: null } : n)),
    );
    const res = await markNotificationUnreadAction(id);
    if (res.error) {
      setError(res.error);
      void reload();
    }
  };

  const handleDelete = async (id: string) => {
    setItems((prev) => prev.filter((n) => n.id !== id));
    const res = await deleteNotificationAction(id);
    if (res.error) {
      setError(res.error);
      void reload();
    }
  };

  const handleMarkAllRead = async () => {
    const now = new Date().toISOString();
    setItems((prev) =>
      prev.map((n) => (n.readAt ? n : { ...n, readAt: now })),
    );
    const res = await markAllNotificationsReadAction();
    if (res.error) {
      setError(res.error);
      void reload();
    }
  };

  if (!open) return null;

  return (
    <aside
      ref={wrapperRef}
      role="dialog"
      aria-label="התראות"
      dir="rtl"
      // On phones the 380px panel can't anchor to the bell without spilling
      // off-screen — pin it across the viewport just under the 80px header;
      // ≥sm restores the anchored dropdown.
      className="dialog-anim-card fixed left-[max(0.75rem,env(safe-area-inset-left))] right-[max(0.75rem,env(safe-area-inset-right))] top-[calc(88px+env(safe-area-inset-top))] z-[60] flex max-h-[70dvh] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,17,21,0.12)] ring-1 ring-[var(--color-border-soft)] sm:absolute sm:inset-x-auto sm:left-0 sm:top-full sm:mt-3 sm:max-h-[640px] sm:w-[380px]"
    >
      {settingsOpen ? (
        <PreferencesView
          onBack={() => setSettingsOpen(false)}
          onErrorChange={setError}
        />
      ) : (
        <>
          {/* Header — "התראות (N חדשות)" on the right, action cluster
              on the left. Mirrors the original sample mockup. */}
          <div className="flex shrink-0 items-center justify-between px-5 py-4">
            <h3 className="text-[16px] font-bold text-[var(--color-fg)]">
              התראות
              {counts.unread > 0 && (
                <span className="text-[var(--color-primary-strong)]">
                  {" "}
                  ({counts.unread} חדשות)
                </span>
              )}
            </h3>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleMarkAllRead}
                disabled={counts.unread === 0}
                className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--color-primary-strong)] transition-opacity hover:underline disabled:cursor-not-allowed disabled:opacity-40 disabled:no-underline"
              >
                <span>סמן הכל כנקרא</span>
                <CheckIcon size={14} />
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                aria-label="הגדרות התראות"
                className="grid h-7 w-7 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
              >
                <GearGlyph />
              </button>
            </div>
          </div>

          {/* Tabs — Unread / Read / All. Subtle row directly under the
              header so they don't compete with the bigger title. */}
          <nav
            aria-label="קטגוריות"
            className="flex shrink-0 border-b border-[var(--color-border-soft)] px-2"
          >
            {(["unread", "read", "all"] as NotificationCategory[]).map((cat) => {
              const active = cat === category;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  aria-pressed={active}
                  className={[
                    "relative flex items-center gap-1.5 px-3 py-2 text-[12.5px] font-semibold transition-colors",
                    active
                      ? "text-[var(--color-fg)]"
                      : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
                  ].join(" ")}
                >
                  <span>{NOTIFICATION_CATEGORY_LABELS[cat]}</span>
                  <span
                    className={[
                      "inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold",
                      active
                        ? "bg-[var(--color-fg)] text-white"
                        : "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]",
                    ].join(" ")}
                  >
                    {counts[cat]}
                  </span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-[var(--color-primary)]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Body — list or empty state. */}
          {error && (
            <p className="border-b border-[#FFE0E2] bg-[#FFF5F6] px-5 py-2.5 text-[12.5px] text-[#FF2056]">
              {error}
            </p>
          )}
          {visible.length === 0 ? (
            <EmptyState loading={loading} category={category} />
          ) : (
            <ul className="scrollbar-modern max-h-[440px] overflow-y-auto">
              {visible.map((n, idx) => (
                <li
                  key={n.id}
                  className={
                    idx > 0
                      ? "border-t border-[var(--color-border-soft)]"
                      : ""
                  }
                >
                  <NotificationItem
                    notification={n}
                    onMarkRead={() => handleMarkRead(n.id)}
                    onMarkUnread={() => handleMarkUnread(n.id)}
                    onDelete={() => handleDelete(n.id)}
                    onNavigate={onClose}
                  />
                </li>
              ))}
            </ul>
          )}

          {/* Footer band — settings link, mirroring the original sample. */}
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="block w-full shrink-0 border-t border-[var(--color-border-soft)] px-5 py-3 text-center text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            הגדרות התראות
          </button>
        </>
      )}
    </aside>
  );
}

/* ===========================================================================
 * Empty state — uses the `no-notification.svg` illustration the
 * original mockup shipped with.
 * ========================================================================= */

function EmptyState({
  category,
  loading,
}: {
  category: NotificationCategory;
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className="flex min-h-[280px] flex-col items-center justify-center px-5 py-10">
        <span
          className="h-7 w-7 animate-spin rounded-full border-[3px] border-[var(--color-border)] border-t-[var(--color-primary)]"
          aria-label="טוען"
        />
      </div>
    );
  }
  const message =
    category === "unread"
      ? "אין לך התראות חדשות :)"
      : category === "read"
        ? "אין התראות שכבר נקראו."
        : "אין לך התראות עדיין :)";
  return (
    <div className="flex min-h-[320px] flex-col items-center justify-center px-5 py-10">
      <img
        src="/assets/header-icons/no-notification.svg"
        alt=""
        width={140}
        height={140}
        className="select-none"
        draggable={false}
      />
      <p className="mt-4 text-[14px] text-[var(--color-fg-muted)]">{message}</p>
    </div>
  );
}

/* ===========================================================================
 * NotificationItem — colored circular icon disc on the right,
 * body in the middle, vertical unread pill on the visual-right (RTL
 * start). Mirrors the original mockup. Hover-revealed mark-unread /
 * delete pills sit on the visual-left.
 * ========================================================================= */

function NotificationItem({
  notification,
  onMarkRead,
  onMarkUnread,
  onDelete,
  onNavigate,
}: {
  notification: Notification;
  onMarkRead: () => void;
  onMarkUnread: () => void;
  onDelete: () => void;
  onNavigate: () => void;
}) {
  const unread = isUnread(notification);
  const visual = visualForType(notification.type);
  const link = notification.linkUrl;
  const isInAppLink = link?.startsWith("/");

  const body = (
    <div className="relative flex w-full items-start gap-3 px-5 py-4 text-right transition-colors">
      {/* Colored icon disc — original mockup style. */}
      <span
        aria-hidden="true"
        className="grid h-10 w-10 shrink-0 place-items-center rounded-full"
        style={{ backgroundColor: visual.bg, color: visual.fg }}
      >
        {visual.icon}
      </span>

      {/* Title + body + time. */}
      <div className="min-w-0 flex-1">
        <h4
          className={[
            "text-[14px] leading-snug text-[var(--color-fg)]",
            unread ? "font-bold" : "font-semibold",
          ].join(" ")}
        >
          {notification.title}
        </h4>
        {notification.body && (
          <p className="mt-1 text-[13px] leading-snug text-[var(--color-fg-muted)]">
            {notification.body}
          </p>
        )}
        <p className="mt-1.5 text-[12px] text-[var(--color-fg-subtle)]">
          {formatNotificationTime(notification.createdAt)}
        </p>
      </div>

      {/* Vertical unread pill — original mockup style. Hidden once read. */}
      {unread && (
        <span
          aria-hidden="true"
          className="absolute right-2 top-1/2 h-[70%] w-1 -translate-y-1/2 rounded-full"
          style={{ backgroundColor: visual.fg }}
        />
      )}
    </div>
  );

  return (
    <div
      className={[
        "group relative transition-colors",
        unread
          ? "bg-[var(--color-primary-bg)]/20 hover:bg-[var(--color-primary-bg)]/40"
          : "bg-white hover:bg-[var(--color-bg-soft)]",
      ].join(" ")}
    >
      {isInAppLink ? (
        <Link
          href={link!}
          onClick={() => {
            if (unread) onMarkRead();
            onNavigate();
          }}
          className="block"
        >
          {body}
        </Link>
      ) : (
        <button
          type="button"
          onClick={() => {
            if (unread) onMarkRead();
          }}
          className="block w-full text-right"
        >
          {body}
        </button>
      )}
      {/* Hover-revealed inline actions — small, unobtrusive. */}
      <div className="pointer-events-none absolute inset-y-0 left-2 flex items-center gap-1 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100">
        {unread ? (
          <RowAction
            label="סמן כנקרא"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onMarkRead();
            }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </RowAction>
        ) : (
          <RowAction
            label="סמן כלא נקרא"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onMarkUnread();
            }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
            </svg>
          </RowAction>
        )}
        <RowAction
          label="מחק"
          tone="danger"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onDelete();
          }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
          </svg>
        </RowAction>
      </div>
    </div>
  );
}

function RowAction({
  label,
  onClick,
  children,
  tone = "neutral",
}: {
  label: string;
  onClick: (e: React.MouseEvent) => void;
  children: React.ReactNode;
  tone?: "neutral" | "danger";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={[
        "grid h-6 w-6 place-items-center rounded-full bg-white text-[var(--color-fg-muted)] shadow-[0_1px_3px_rgba(15,17,21,0.12)] ring-1 ring-[var(--color-border-soft)] transition-colors",
        tone === "danger"
          ? "hover:bg-[#FFE0E2] hover:text-[#FF2056]"
          : "hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

/* ===========================================================================
 * Type → chrome map. Mirrors the original sample-data palette.
 * Unknown domain types fall back to a neutral system tile.
 * ========================================================================= */

function visualForType(type: NotificationType): {
  bg: string;
  fg: string;
  icon: React.ReactNode;
} {
  const domain = String(type).split(".")[0];
  switch (domain) {
    case "task":
      return {
        bg: "#FFE9D6",
        fg: "#F97316",
        icon: <CheckSquareIcon size={18} />,
      };
    case "document":
      return {
        bg: "#E0E0FF",
        fg: "#6366F1",
        icon: <DocGlyph />,
      };
    case "pipeline":
      return {
        bg: "#DBE6FF",
        fg: "#3B82F6",
        icon: <UsersIcon size={18} />,
      };
    case "calendar":
      return {
        bg: "#E5F4D1",
        fg: "#7CB342",
        icon: <CalendarIcon size={18} />,
      };
    case "contact":
      return {
        bg: "#F0E0FF",
        fg: "#A855F7",
        icon: <UsersIcon size={18} />,
      };
    default:
      return {
        bg: "var(--color-bg-soft)",
        fg: "var(--color-fg-muted)",
        icon: <BellGlyph />,
      };
  }
}

/* ===========================================================================
 * Preferences view — opens in-place when the gear / footer is clicked.
 * Includes a back button to return to the notification list.
 * ========================================================================= */

function PreferencesView({
  onBack,
  onErrorChange,
}: {
  onBack: () => void;
  onErrorChange: (msg: string | null) => void;
}) {
  const [prefs, setPrefs] = React.useState<
    Record<NotificationDomain, boolean> | null
  >(null);
  const [savingKey, setSavingKey] = React.useState<NotificationDomain | null>(
    null,
  );

  React.useEffect(() => {
    let live = true;
    void getNotificationPreferencesAction().then((p) => {
      if (live) setPrefs(p);
    });
    return () => {
      live = false;
    };
  }, []);

  const toggle = async (domain: NotificationDomain) => {
    if (domain === "system" || !prefs) return;
    const next = !prefs[domain];
    setPrefs({ ...prefs, [domain]: next });
    setSavingKey(domain);
    onErrorChange(null);
    const res = await setNotificationPreferenceAction(domain, next);
    setSavingKey(null);
    if (res.error) {
      setPrefs({ ...prefs, [domain]: !next });
      onErrorChange(res.error);
    }
  };

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--color-border-soft)] px-3 py-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="חזור"
          className="grid h-7 w-7 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>
        <h3 className="flex-1 text-[15px] font-bold text-[var(--color-fg)]">
          הגדרות התראות
        </h3>
      </div>
      <div className="scrollbar-modern max-h-[520px] min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <p className="mb-4 text-[12px] leading-relaxed text-[var(--color-fg-muted)]">
          כיבוי קטגוריה ימנע התראות חדשות בקטגוריה זו. התראות קיימות נשארות.
        </p>
        <div className="space-y-2">
          {NOTIFICATION_DOMAIN_ORDER.map((domain) => {
            const enabled = prefs?.[domain] ?? true;
            const isSystem = domain === "system";
            const isSaving = savingKey === domain;
            return (
              <div
                key={domain}
                className={[
                  "flex items-start justify-between gap-3 rounded-2xl border border-[var(--color-border-soft)] bg-white px-3 py-2.5 transition-shadow",
                  isSaving ? "shadow-[0_0_0_2px_rgba(124,58,237,0.18)]" : "",
                ].join(" ")}
              >
                <div className="min-w-0 flex-1 text-right">
                  <p className="text-[13px] font-bold text-[var(--color-fg)]">
                    {NOTIFICATION_DOMAIN_LABELS[domain]}
                  </p>
                  <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--color-fg-muted)]">
                    {NOTIFICATION_DOMAIN_DESCRIPTIONS[domain]}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  // A switch's name stays put; aria-checked says on/off
                  // (QA BUG-012 — "כבה …, on" read as two contradicting facts).
                  aria-label={`התראות ${NOTIFICATION_DOMAIN_LABELS[domain]}`}
                  onClick={() => void toggle(domain)}
                  disabled={isSystem || isSaving || prefs === null}
                  className={[
                    "relative h-6 w-10 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                    enabled
                      ? "bg-[var(--color-primary)]"
                      : "bg-[var(--color-border)]",
                  ].join(" ")}
                >
                  <span
                    aria-hidden="true"
                    className={[
                      "absolute top-0.5 grid h-5 w-5 place-items-center rounded-full bg-white shadow-[0_1px_3px_rgba(15,17,21,0.18)] transition-all",
                      enabled ? "right-0.5" : "right-[19px]",
                    ].join(" ")}
                  />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

/* ===========================================================================
 * Inline glyphs
 * ========================================================================= */

function GearGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

function BellGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

function DocGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <path d="M9 13h6M9 17h4" />
    </svg>
  );
}
