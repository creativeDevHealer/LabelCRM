"use client";

import * as React from "react";

/**
 * Marks its subtree as "on screen" the first time it scrolls into view, by
 * adding `.scene-in`.
 *
 * Unlike <Reveal> it applies no styling of its own — the illustration is
 * already visible, and it is the individual `.la-*` layers inside the inline
 * SVG that animate off this class (see globals.css). If IntersectionObserver is
 * unavailable the layers are shown immediately.
 */
export function Scene({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [shown, setShown] = React.useState(false);

  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.18, rootMargin: "0px 0px -8% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={ref} className={`${shown ? "scene-in" : ""} ${className}`.trim()}>
      {children}
    </div>
  );
}
