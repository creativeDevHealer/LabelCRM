import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Label — ניהול מערכת",
  // The console must never be indexed. A crawler can't reach it anyway, but
  // this closes the case where an admin pastes a URL somewhere public.
  robots: { index: false, follow: false },
};

/**
 * Outer /admin layout — metadata only, deliberately unguarded.
 *
 * The §3 access check lives in `(console)/layout.tsx` instead, so that
 * /admin/verify — the §4 two-factor page, which by definition is reached
 * BEFORE access is granted — can sit under /admin without the guard
 * redirecting it to itself forever.
 *
 * Nothing under /admin is ever cached: a console showing a stale customer list
 * is worse than a slow one.
 */
export const dynamic = "force-dynamic";

export default function AdminRootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
