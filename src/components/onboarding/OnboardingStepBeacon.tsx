"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { trackOnboardingStepAction } from "@/app/onboarding/step-actions";
import { ONBOARDING_FUNNEL } from "@/lib/onboarding/funnel";

/**
 * Records each onboarding page a person actually opens, once per tab, for the
 * console's drop-off-by-page view. Same once-per-tab guard as FunnelBeacon:
 * the console counts distinct people, so this only stops obvious repeats
 * (Strict Mode's double effect, a re-render) from writing rows.
 *
 * Renders nothing.
 */
export function OnboardingStepBeacon() {
  const pathname = usePathname() ?? "";

  React.useEffect(() => {
    if (!(ONBOARDING_FUNNEL as readonly string[]).includes(pathname)) return;
    const step = pathname.split("/").pop()!;
    const key = `lbl_onboarding_step_${step}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      // Storage blocked: record anyway; the console counts distinct people.
    }
    void trackOnboardingStepAction(step).catch(() => {});
  }, [pathname]);

  return null;
}
