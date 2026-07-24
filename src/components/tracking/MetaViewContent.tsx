"use client";

/**
 * Fires the brief's ViewContent event once per session when the registration
 * page is fully opened. The once-per-session guard uses sessionStorage so a
 * re-mount / client navigation back to signup doesn't refire it.
 */

import * as React from "react";
import { trackMeta } from "@/lib/tracking/meta/client";
import { ContentType } from "@/lib/tracking/meta/constants";

const SESSION_KEY = "meta_vc_registration";

export function MetaViewContent() {
  React.useEffect(() => {
    try {
      if (sessionStorage.getItem(SESSION_KEY)) return;
      sessionStorage.setItem(SESSION_KEY, "1");
    } catch {
      // sessionStorage can throw (private mode / disabled) — still fire once
      // per mount rather than not at all.
    }
    trackMeta(
      "ViewContent",
      { content_type: ContentType.registration },
      // Per-open id; SDK-only event, so this only guards pixel double-fires.
      `vc_${Date.now()}`,
    );
  }, []);
  return null;
}
