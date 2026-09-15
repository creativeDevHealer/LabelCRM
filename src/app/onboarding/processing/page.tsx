"use client";

/* eslint-disable @next/next/no-img-element */
import * as React from "react";
import { useRouter } from "next/navigation";
import {
  clearOnboardingDraft,
  setOnboardingError,
  takePendingOnboarding,
} from "@/lib/onboarding/draft";
import { createClient } from "@/lib/supabase/client";
import {
  completeOnboarding,
  type OnboardingPayload,
} from "../migration/actions";

// Minimum time the "magic is happening" screen stays up even when the
// import finishes instantly — a sub-second flash of the spinner feels
// broken. The screen stays LONGER than this whenever the real work
// takes longer; it never navigates before the work is actually done.
const MIN_VISIBLE_MS = 1200;

export default function ProcessingPage() {
  const router = useRouter();
  const [subtitle, setSubtitle] = React.useState("מנתח את הנתונים שלך...");

  React.useEffect(() => {
    // Consume the handoff atomically so a StrictMode double-mount can't
    // run the import twice.
    const pending = takePendingOnboarding<OnboardingPayload>();
    if (!pending) {
      // Direct hit / refresh after completion — nothing to do, move on.
      router.replace("/onboarding/integrations");
      return;
    }

    const startedAt = Date.now();
    const run = async () => {
      const result = await completeOnboarding(pending.payload);

      if (result && "error" in result && result.error) {
        // Hand the error back to the migration step so the user can fix
        // their input and retry. The draft is left intact.
        setOnboardingError(result.error);
        router.replace("/onboarding/migration");
        return;
      }

      const imported =
        result && "importedContacts" in result
          ? (result.importedContacts ?? 0)
          : 0;
      if (imported > 0) {
        setSubtitle(`ייבאנו ${imported} אנשי קשר...`);
      }

      // The server action already refreshed the session cookies, but the
      // browser client still holds the pre-update JWT in memory. Refresh
      // it so the next navigation's middleware sees onboarding_completed.
      const supabase = createClient();
      await supabase.auth.refreshSession();
      clearOnboardingDraft(pending.userId);
      router.refresh();

      const elapsed = Date.now() - startedAt;
      const wait = Math.max(0, MIN_VISIBLE_MS - elapsed);
      window.setTimeout(() => router.replace("/onboarding/integrations"), wait);
    };

    void run();
  }, [router]);

  return (
    // Spec 8 §22 — block padding floored by the iOS safe-area insets.
    <div className="flex h-dvh gap-0 overflow-hidden bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:p-6 sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pt-[max(1.5rem,env(safe-area-inset-top))]">
      {/* Right form panel — centered loading content */}
      <main className="relative z-10 flex flex-1 flex-col overflow-hidden rounded-xl bg-white px-5 py-6 sm:px-10 sm:py-8 lg:px-16 lg:py-10">
        <header className="flex shrink-0 justify-start">
          <img src="/assets/logo.svg" alt="Label" width={100} height={35} />
        </header>

        <div className="scrollbar-modern flex min-h-0 flex-1 flex-col items-center justify-center gap-6 overflow-y-auto py-8 sm:gap-8">
          {/* Spinner with sparkles in the middle */}
          <div className="relative h-[140px] w-[140px] shrink-0 sm:h-[200px] sm:w-[200px]">
            <div className="absolute inset-0 animate-spin rounded-full border-[6px] border-[var(--color-border)] border-t-[var(--color-primary)]" />
            <div className="absolute inset-0 grid place-items-center">
              <img
                src="/assets/sparkle.svg"
                alt=""
                width={56}
                height={56}
                className="h-10 w-10 select-none sm:h-14 sm:w-14"
              />
            </div>
          </div>

          {/* Title + subtitle */}
          <div className="flex flex-col items-center gap-2 text-center">
            <h1 className="text-[30px] font-bold leading-[1.1] tracking-tight text-[var(--color-fg)] sm:text-[36px] lg:text-[44px] lg:leading-[1.05]">
              הקסם קורה...
            </h1>
            <p className="text-[15px] text-[var(--color-fg-muted)]">
              {subtitle}
            </p>
          </div>
        </div>

        <footer className="flex shrink-0 justify-start gap-6 text-[13px] text-[var(--color-fg-muted)]">
          <a href="/privacy" className="hover:text-[var(--color-fg)] transition-colors">
            מדיניות הפרטיות
          </a>
          <a href="/terms" className="hover:text-[var(--color-fg)] transition-colors">
            תנאי שימוש
          </a>
        </footer>
      </main>

      {/* Left preview panel — title + dashboard-with-AI-orb preview */}
      <aside
        aria-hidden="true"
        className="relative hidden flex-1 overflow-hidden rounded-xl bg-[#F8F9FC] lg:block"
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

        {/* Decorative gradient spheres */}
        <img
          src="/assets/onboarding-asset1.svg"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute z-[2] h-auto select-none"
          style={{ top: "0px", right: 0, width: "20%" }}
        />
        <img
          src="/assets/onboarding-asset3.svg"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute z-[2] select-none"
          style={{ top: "17%", right: "10%", width: 32, height: 32 }}
        />
        <img
          src="/assets/onboarding-asset2.svg"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute z-[15] select-none"
          style={{ bottom: "9%", left: "0px", width: "15%" }}
        />

        {/* Title block */}
        <div
          className="absolute z-20 flex flex-col gap-2"
          style={{ top: "22%", right: "56px" }}
        >
          <span className="text-[14px] font-medium text-[var(--color-primary-strong)]">
            לדבר עם נתוני העסק שלך
          </span>
          <h2 className="text-[36px] font-bold leading-[1.1] tracking-tight text-[var(--color-fg)]">
            ניהול עסק. עכשיו בגרסת הדיאלוג.
          </h2>
        </div>

        {/* Dashboard preview */}
        <div
          className="pointer-events-none absolute z-10"
          style={{ bottom: 0, left: 0, width: "70%" }}
        >
          <img
            src="/assets/onboarding-loading-layout.png"
            alt=""
            className="block h-auto w-full select-none"
          />
        </div>
      </aside>
    </div>
  );
}
