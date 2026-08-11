"use client";

import * as React from "react";

/**
 * §12 — records a landing-page visit or a signup start.
 *
 * Fires at most once per tab per event: `sessionStorage` guards against React
 * Strict Mode's double-effect in development and against a re-render sending a
 * second beacon. Unique-visitor counting happens server-side off the `lbl_vid`
 * cookie, so the per-tab guard only needs to stop obvious duplicates.
 *
 * Renders nothing and never blocks paint.
 */
export function FunnelBeacon({
  event,
}: {
  event: "landing_page_viewed" | "signup_started";
}) {
  React.useEffect(() => {
    const key = `lbl_beacon_${event}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      // Private mode / storage disabled — send anyway rather than lose the
      // visit entirely. A duplicate is cheaper than a missing funnel stage.
    }
    void fetch("/api/analytics/track", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event, path: window.location.pathname }),
      keepalive: true,
    }).catch(() => {
      // Analytics is never worth a console error on a marketing page.
    });
  }, [event]);

  return null;
}
