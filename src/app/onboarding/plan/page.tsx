"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { SpinnerIcon } from "@/components/icons";
import { TrialPaywall } from "@/components/dashboard/TrialPaywall";
import {
  skipEligibilityAction,
  skipPaymentAction,
  type SkipEligibility,
} from "./actions";

/**
 * The last onboarding step — Dev Corrections (10) §1.
 *
 * No plan choice any more: the step is the trial paywall, which goes straight
 * to a 30-day trial of the Basic plan billed annually. Everything about the
 * offer and its checkout lives in `TrialPaywall`, which the dashboard's hard
 * paywall renders too.
 *
 * What stays here is what only onboarding has: the way back to the previous
 * step, and the "skip and pay later" option for a user who just imported
 * their CRM (see ./actions.ts for why that exists).
 */
export default function PlanPage() {
  const router = useRouter();
  // Null until the server answers. The skip control is deliberately absent
  // rather than disabled while we ask — offering it and then withdrawing it
  // would be worse than showing it a beat late.
  const [skip, setSkip] = React.useState<SkipEligibility | null>(null);
  const [skipping, setSkipping] = React.useState(false);
  const [skipError, setSkipError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let alive = true;
    void skipEligibilityAction().then((res) => {
      if (alive) setSkip(res);
    });
    return () => {
      alive = false;
    };
  }, []);

  const handleSkip = async () => {
    setSkipError(null);
    setSkipping(true);
    const res = await skipPaymentAction();
    if (!res.granted) {
      setSkipping(false);
      setSkipError(res.error ?? "לא ניתן לדלג על התשלום בשלב זה.");
      // The offer was withdrawn server-side (already subscribed, nothing
      // imported) — stop showing a button that cannot work.
      setSkip((s) => (s ? { ...s, eligible: false } : s));
      return;
    }
    // Full navigation, not router.push: the layout resolves billing on the
    // server, and it has to re-run now that the grant exists.
    window.location.assign("/dashboard");
  };

  return (
    <TrialPaywall
      onBack={() => router.push("/onboarding/integrations")}
      secondary={
        <>
          {/* "Pay later" — only for users who just imported their CRM. A text
              link under the fine print, so it reads as the quiet second option
              and never competes with the trial. */}
          {skip?.eligible && (
            <div className="mx-auto mt-6 flex max-w-[460px] flex-col items-center gap-1 border-t border-[#E7E8EC] pt-5 text-center">
              <button
                type="button"
                onClick={() => void handleSkip()}
                disabled={skipping}
                className="inline-flex items-center gap-2 text-[14px] font-medium text-[#4B5063] underline underline-offset-4 transition-colors hover:text-[#0E1015] disabled:cursor-wait disabled:opacity-70"
              >
                <span>דלג ושלם מאוחר יותר</span>
                {skipping && <SpinnerIcon size={15} />}
              </button>
              <p className="text-[12.5px] leading-relaxed text-[#6B7280]">
                ייבאנו {skip.importedContacts.toLocaleString("he-IL")} אנשי קשר
                לחשבון שלך. אפשר להיכנס עכשיו ולראות אותם — נבקש אמצעי תשלום
                בהמשך.
              </p>
            </div>
          )}
          {skipError && (
            <p
              role="alert"
              className="mt-3 text-center text-[13px] font-medium text-[#B3261E]"
            >
              {skipError}
            </p>
          )}
        </>
      }
    />
  );
}
