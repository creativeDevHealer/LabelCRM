import Link from "next/link";

import { Container, Logo } from "@/components/landing/primitives";
import { COMPANY } from "@/lib/legal/company";

/**
 * Shell for the public legal documents (/accessibility, /terms, /privacy,
 * /data-deletion).
 *
 * Deliberately plain: no animation, no reveal-on-scroll, no decorative art.
 * These pages exist to be read (and, for the accessibility statement, to be
 * read by someone using a screen reader), so the priority is a single readable
 * measure of text, real landmarks, and a visible skip target.
 *
 * `<html dir="rtl">` comes from the root layout, so the whole document is
 * already right-to-left.
 */
export default function LegalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-[#f8f9fc] text-[var(--color-fg)]">
      {/* Spec 8 §22 — clears the status bar when iOS reports a top inset. */}
      <header className="border-b border-[var(--color-border-soft)] bg-white/70 pt-[env(safe-area-inset-top)]">
        <Container className="flex h-[72px] items-center justify-between">
          <Link href="/" aria-label={`${COMPANY.brand} — לעמוד הבית`}>
            <Logo size={26} />
          </Link>
          <Link
            href="/"
            className="text-[14px] text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
          >
            חזרה לעמוד הבית
          </Link>
        </Container>
      </header>

      <main id="main" className="flex-1 py-12 sm:py-16">
        <Container>
          {/* max-w on the article, not the container: ~70 characters per line
              is the readable measure for long-form body copy. */}
          <article className="legal-prose mx-auto w-full max-w-[760px]">
            {children}
          </article>
        </Container>
      </main>

      {/* Spec 8 §22 — 32px is a floor; the links clear the home indicator. */}
      <footer className="border-t border-[var(--color-border-soft)] pb-[max(2rem,env(safe-area-inset-bottom))] pt-8">
        {/* fg-muted, not fg-subtle: #9ca3af is 2.54:1 on white and fails AA. */}
        <Container className="flex flex-col items-center justify-between gap-4 text-[13px] text-[var(--color-fg-muted)] sm:flex-row">
          <p>© 2026 {COMPANY.brand}. כל הזכויות שמורות.</p>
          <nav aria-label="מסמכים משפטיים" className="flex items-center gap-6">
            <Link href="/accessibility" className="transition-colors hover:text-[var(--color-fg)]">
              נגישות
            </Link>
            <Link href="/terms" className="transition-colors hover:text-[var(--color-fg)]">
              תנאי שימוש
            </Link>
            <Link href="/privacy" className="transition-colors hover:text-[var(--color-fg)]">
              פרטיות
            </Link>
            {/* Meta requires the deletion instructions to be publicly
                reachable; linking it here means the URL is discoverable rather
                than a page that only exists because a form field asked for one. */}
            <Link href="/data-deletion" className="transition-colors hover:text-[var(--color-fg)]">
              מחיקת נתונים
            </Link>
          </nav>
        </Container>
      </footer>
    </div>
  );
}
