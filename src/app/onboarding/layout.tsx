import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { OnboardingStepBeacon } from "@/components/onboarding/OnboardingStepBeacon";

/**
 * Wraps every onboarding page. Adds no layout of its own (each page keeps its
 * shell), only:
 *   - the page-view beacon for the console's journey table;
 *   - Dev Corrections 13, Task 3 — "Already have an account? Log in" for
 *     signed-out visitors, who now reach the questionnaire before Sign Up.
 *     Someone who meant to log in can leave without answering anything.
 *     Pinned to the top corner on every step, small enough not to compete
 *     with the step's own content.
 */
export default async function OnboardingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);

  return (
    <>
      {!signedIn && (
        <div
          dir="rtl"
          className="pointer-events-none fixed inset-x-0 top-0 z-40 flex justify-end px-4 pt-3 sm:px-6 sm:pt-4"
          style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}
        >
          <p className="pointer-events-auto rounded-full bg-white/90 px-3 py-1.5 text-[13px] text-[var(--color-fg-muted)] shadow-sm backdrop-blur">
            כבר יש לך חשבון?{" "}
            <Link
              href="/login"
              className="font-semibold text-[var(--color-primary-accessible)] hover:underline"
            >
              התחברות
            </Link>
          </p>
        </div>
      )}
      {children}
      <OnboardingStepBeacon />
    </>
  );
}
