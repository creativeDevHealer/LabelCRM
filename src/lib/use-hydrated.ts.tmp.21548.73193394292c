"use client";

import * as React from "react";

/**
 * Returns `false` during SSR + the first client render, then `true` once the
 * tree has hydrated. Use this to gate text / `aria-label`s that would
 * otherwise hydration-mismatch when a browser translation extension
 * (Chrome's "Translate this page", Edge's Microsoft Translator, etc.)
 * rewrites the SSR HTML before React hydrates.
 *
 * Pattern:
 *
 *   const hydrated = useHydrated();
 *   return <span>{hydrated ? "תפריט ראשי" : ""}</span>;
 *
 * The server renders the empty string, the first client render matches,
 * the effect fires, the component re-renders with the real label, and
 * Chrome translate sees the post-React DOM and rewrites it without any
 * SSR/client diff.
 */
export function useHydrated(): boolean {
  const [hydrated, setHydrated] = React.useState(false);
  React.useEffect(() => {
    setHydrated(true);
  }, []);
  return hydrated;
}
