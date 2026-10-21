"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { ONBOARDING_FUNNEL } from "@/lib/onboarding/funnel";

/**
 * Records each onboarding page a person actually opens, once per tab, for the
 * console's journey table. Fired from the browser on mount (a <Link> prefetch
 * would otherwise count server renders of pages nobody opened).
 *
 * Goes through the public beacon, not a server action: since Dev Corrections
 * 13 the first steps run BEFORE Sign Up, so there may be no session. The
 * beacon records the anonymous visitor id, and once the same browser has an
 * account it moves that visitor's earlier steps onto the user — one person,
 * counted once per step, before and after registering.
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
    void fetch("/api/analytics/track", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event: "onboarding_step_viewed", step, path: pathname }),
      keepalive: true,
    }).catch(() => {});
  }, [pathname]);

  return null;
}
