"use client";

import { useEffect } from "react";

import { recordLandingUrl } from "@/lib/tracking/landing-attribution";

/**
 * Stores the landing URL (with its UTMs) in a first-party cookie on first
 * paint, so checkout can still attribute the visit several pages later.
 * See lib/tracking/landing-attribution.ts for why this is needed.
 *
 * Renders nothing. Runs once per mount — the root layout persists across
 * client-side navigation, so this is effectively once per full page load,
 * which is exactly when a campaign click arrives.
 */
export function LandingAttribution() {
  useEffect(() => {
    recordLandingUrl(window.location.href, window.location.search);
  }, []);

  return null;
}
