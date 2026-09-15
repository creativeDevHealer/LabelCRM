/* eslint-disable @next/next/no-img-element */
export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen flex">
      {/* Form panel — RTL start (right side of the page).
          Width is ~45% of the viewport to match the design's panel ratio. */}
      {/* Spec 8 §22 — the 40px block padding is a floor under the iOS
          status bar / home indicator insets. */}
      <main className="relative z-10 flex w-full shrink-0 flex-col px-5 pb-[max(2.5rem,env(safe-area-inset-bottom))] pt-[max(2.5rem,env(safe-area-inset-top))] sm:px-14 lg:w-[45%] lg:min-w-[560px] lg:px-20">
        {/* One shared column for logo + form + footer.
            `max-w-[440px]` caps the field width (client feedback: "too wide
            fields"); `mx-auto` centres that column in the panel instead of
            pinning it to the RTL start, which left a wide empty gutter beside
            it. Keeping all three inside the SAME wrapper means they stay
            edge-aligned with each other while the group sits centred. */}
        <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col">
          <header className="flex items-center justify-start">
            <a href="/login" aria-label="Label">
              <img src="/assets/logo.svg" alt="Label" width={100} height={35} />
            </a>
          </header>

          <section className="flex flex-1 flex-col justify-center py-10">
            {children}
          </section>

          <footer className="flex justify-start gap-6 text-[13px] text-[var(--color-fg-muted)]">
            <a href="/privacy" className="hover:text-[var(--color-fg)] transition-colors">
              מדיניות הפרטיות
            </a>
            <a href="/terms" className="hover:text-[var(--color-fg)] transition-colors">
              תנאי שימוש
            </a>
          </footer>
        </div>
      </main>

      {/* Decorative preview panel — RTL end (left side of the page).
          Composition: solid base color + two ambient blur blobs at opposite
          corners + the dashboard mock centered on top. */}
      <aside
        aria-hidden="true"
        className="sticky top-0 hidden h-screen flex-1 overflow-hidden bg-[#F8F9FC] lg:block"
      >
        <img
          src="/assets/auth-blur-top-left.svg"
          alt=""
          className="pointer-events-none absolute left-0 top-0 select-none"
        />
        <img
          src="/assets/auth-blur-bottom-right.svg"
          alt=""
          className="pointer-events-none absolute bottom-0 right-0 select-none"
        />
        {/* Dashboard mock — SVG was cropped to its content rect (655×649)
            so it renders without the empty padding from the original
            720×788 canvas. */}
        <img
          src="/assets/auth-img.png"
          alt=""
          className="pointer-events-none absolute right-0 top-1/2 h-[80%] w-auto max-w-[92%] -translate-y-1/2 select-none drop-shadow-[0_24px_48px_rgba(15,17,21,0.18)]"
        />
      </aside>
    </div>
  );
}
