"use client";

import * as React from "react";

/**
 * Media-query hooks for the onboarding UI.
 *
 * `useSyncExternalStore` rather than state + effect: the answer is read at
 * render time, so the first paint of a tour card is already the phone layout
 * instead of a desktop card that snaps into a sheet one frame later. The
 * server snapshot is `false` for both — nothing here renders during SSR.
 */
function useMediaQuery(query: string): boolean {
  const subscribe = React.useCallback(
    (onChange: () => void) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    [query],
  );
  return React.useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Below Tailwind's `lg` — where the sidebar becomes a drawer (DashboardShell)
 *  and tour cards become docked sheets (Spec 8 §1.4). */
export function useIsBelowLg(): boolean {
  return useMediaQuery("(max-width: 1023.98px)");
}

export function usePrefersReducedMotion(): boolean {
  return useMediaQuery("(prefers-reduced-motion: reduce)");
}
