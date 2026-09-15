"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AdminButton } from "@/components/admin/AdminUi";
import { AdminSearch } from "@/components/admin/AdminSearch";

/**
 * §7 — Super Admin navigation, in Hebrew.
 *
 * Mirrors the customer app's shell (fixed side rail on desktop, slide-over
 * drawer below `lg`) so the console reads as "Label – Admin Mode" rather than a
 * separate product, per §1.
 */

type NavItem = {
  label: string;
  href: string;
  icon: React.ReactNode;
  /** §7 — rendered disabled with a "בקרוב" badge. */
  comingSoon?: boolean;
};

const NAV: NavItem[] = [
  { label: "לוח בקרה", href: "/admin", icon: <GridGlyph /> },
  { label: "לקוחות", href: "/admin/customers", icon: <UsersGlyph /> },
  { label: "ניתוח שימוש", href: "/admin/analytics", icon: <ChartGlyph /> },
  { label: "הודעות מערכת", href: "/admin/announcements", icon: <MegaphoneGlyph /> },
  { label: "יומן פעילות", href: "/admin/audit", icon: <ListGlyph /> },
  { label: "תמיכה", href: "/admin/support", icon: <LifebuoyGlyph />, comingSoon: true },
  { label: "שותפים", href: "/admin/affiliates", icon: <HandshakeGlyph />, comingSoon: true },
  { label: "Feature Flags", href: "/admin/feature-flags", icon: <FlagGlyph />, comingSoon: true },
];

export function AdminShell({
  adminEmail,
  children,
}: {
  adminEmail: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = React.useState(false);

  // Any navigation closes the drawer — nav rows are links, so without this the
  // panel stays open over the page the user just asked for.
  React.useEffect(() => setDrawerOpen(false), [pathname]);

  const nav = <AdminNav pathname={pathname} adminEmail={adminEmail} />;

  return (
    <div dir="rtl" className="flex h-dvh overflow-hidden bg-[var(--color-bg-soft)]">
      <div className="hidden shrink-0 lg:flex">{nav}</div>

      {drawerOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          onClick={() => setDrawerOpen(false)}
          aria-hidden
        />
      )}
      <div
        className={`fixed inset-y-0 z-50 bg-white pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] transition-transform lg:hidden ltr:left-0 ltr:pl-[env(safe-area-inset-left)] rtl:right-0 rtl:pr-[env(safe-area-inset-right)] ${
          drawerOpen ? "translate-x-0" : "rtl:translate-x-full ltr:-translate-x-full"
        }`}
      >
        {drawerOpen && nav}
      </div>

      <div className="flex flex-1 flex-col overflow-hidden">
        <header className="flex shrink-0 items-center gap-3 border-b border-[var(--color-border-soft)] bg-white px-4 py-3">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="פתיחת תפריט"
            className="grid h-9 w-9 place-items-center rounded-lg text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)] lg:hidden"
          >
            <MenuGlyph />
          </button>

          {/* §35 — global search sits in the header so it is reachable from
              every page, not just the customers list. */}
          <div className="min-w-0 flex-1">
            <AdminSearch />
          </div>

          <div className="hidden items-center gap-2 sm:flex">
            <span
              className="max-w-[180px] truncate text-[12px] text-[var(--color-fg-muted)]"
              translate="no"
            >
              {adminEmail}
            </span>
            <form action="/admin/signout" method="post">
              <AdminButton variant="ghost" type="submit">
                יציאה
              </AdminButton>
            </form>
          </div>
        </header>

        <main className="scrollbar-modern flex-1 overflow-y-auto p-4 lg:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}

function AdminNav({
  pathname,
  adminEmail,
}: {
  pathname: string;
  adminEmail: string;
}) {
  return (
    <nav className="flex h-full w-[248px] flex-col border-s border-[var(--color-border-soft)] bg-white p-3">
      <div className="mb-4 px-2 pt-2">
        <p className="text-[15px] font-semibold text-[var(--color-fg)]">Label</p>
        <p className="text-[12px] font-medium text-[var(--color-primary-accessible)]">
          Admin Mode
        </p>
      </div>

      <ul className="flex-1 space-y-0.5">
        {NAV.map((item) => {
          // Exact match for the dashboard root; prefix match elsewhere so a
          // customer detail page keeps "לקוחות" highlighted.
          const active =
            item.href === "/admin"
              ? pathname === "/admin"
              : pathname.startsWith(item.href);

          if (item.comingSoon) {
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] text-[var(--color-fg-subtle)] transition-colors hover:bg-[var(--color-bg-soft)]"
                >
                  <span className="shrink-0 opacity-60">{item.icon}</span>
                  <span className="flex-1 truncate">{item.label}</span>
                  <span className="rounded-full bg-[var(--color-bg-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--color-fg-muted)]">
                    בקרוב
                  </span>
                </Link>
              </li>
            );
          }

          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-colors ${
                  active
                    ? "bg-[var(--color-primary-bg)] text-[var(--color-primary-accessible)]"
                    : "text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]"
                }`}
              >
                <span className="shrink-0">{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>

      <div className="border-t border-[var(--color-border-soft)] pt-3">
        <Link
          href="/dashboard"
          className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
        >
          <BackGlyph />
          חזרה ל-Label
        </Link>
        <p
          className="truncate px-3 pt-2 text-[11px] text-[var(--color-fg-subtle)] sm:hidden"
          translate="no"
        >
          {adminEmail}
        </p>
      </div>
    </nav>
  );
}

/* --------------------------------------------------------------------------
 * Glyphs. Inline rather than files under /public: the console's nav is the
 * only consumer, and inlining keeps them recolourable via currentColor.
 * ------------------------------------------------------------------------ */

const S = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

function GridGlyph() {
  return (
    <svg {...S}>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  );
}

function UsersGlyph() {
  return (
    <svg {...S}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
    </svg>
  );
}

function ChartGlyph() {
  return (
    <svg {...S}>
      <path d="M3 3v18h18" />
      <path d="M7 15l4-5 3 3 5-7" />
    </svg>
  );
}

function MegaphoneGlyph() {
  return (
    <svg {...S}>
      <path d="M3 11v2a1 1 0 0 0 1 1h3l6 4V6L7 10H4a1 1 0 0 0-1 1Z" />
      <path d="M17 9a3 3 0 0 1 0 6" />
    </svg>
  );
}

function ListGlyph() {
  return (
    <svg {...S}>
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </svg>
  );
}

function LifebuoyGlyph() {
  return (
    <svg {...S}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="3.5" />
      <path d="m5.6 5.6 3.9 3.9M14.5 14.5l3.9 3.9M18.4 5.6l-3.9 3.9M9.5 14.5l-3.9 3.9" />
    </svg>
  );
}

function HandshakeGlyph() {
  return (
    <svg {...S}>
      <path d="m11 17 2 2a1 1 0 0 0 3-3" />
      <path d="m14 14 2.5 2.5a1 1 0 0 0 3-3l-3.9-3.9a2 2 0 0 0-1.4-.6H10l-3 3" />
      <path d="M4 9h3l3-3 3 3" />
    </svg>
  );
}

function FlagGlyph() {
  return (
    <svg {...S}>
      <path d="M4 21V4M4 4h11l-1.5 3.5L15 11H4" />
    </svg>
  );
}

function MenuGlyph() {
  return (
    <svg {...S} strokeWidth={2}>
      <path d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}

function BackGlyph() {
  return (
    <svg {...S}>
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}
