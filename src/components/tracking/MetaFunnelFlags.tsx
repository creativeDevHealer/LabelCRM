"use client";

/**
 * Fires deferred funnel events that are TRIGGERED on the server but must be sent
 * from the browser (SDK-only per brief guideline #1).
 *
 * CompleteRegistration: the OTP verify server action can't call the pixel, and
 * it redirects, so it drops a short-lived `meta_cr=<userId>` cookie on success
 * (see verify/actions.ts). This component — mounted app-wide in the root layout
 * — reads that cookie on every route change, fires CompleteRegistration once,
 * then clears it. It must re-check per pathname: the root layout never
 * remounts, and the verify action's redirect is a client-side navigation, so
 * a mount-only effect missed nearly every registration. The event id is derived from the user id so a repeat page load
 * can't double-count.
 */

import * as React from "react";
import { usePathname } from "next/navigation";
import { trackMeta } from "@/lib/tracking/meta/client";
import { eventId, REGISTRATION_METHOD } from "@/lib/tracking/meta/constants";

const CR_COOKIE = "meta_cr";

function readCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const match = document.cookie.match(
    new RegExp("(?:^|; )" + name + "=([^;]*)"),
  );
  return match ? decodeURIComponent(match[1]) : undefined;
}

function clearCookie(name: string): void {
  document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax`;
}

export function MetaFunnelFlags() {
  const pathname = usePathname();
  React.useEffect(() => {
    const userId = readCookie(CR_COOKIE);
    if (!userId) return;
    clearCookie(CR_COOKIE);
    trackMeta(
      "CompleteRegistration",
      { registration_method: REGISTRATION_METHOD, status: true },
      eventId.completeRegistration(userId),
    );
  }, [pathname]);
  return null;
}
