"use client";

import * as React from "react";

/**
 * Fades + slides its children in the first time they scroll into view.
 *
 * The visual states live in globals.css (`.reveal` / `.reveal-in`) so the
 * animation is pure CSS and honours `prefers-reduced-motion`. If
 * IntersectionObserver is unavailable the content is shown immediately.
 */
export type RevealVariant =
  | "up"
  | "down"
  | "start"
  | "end"
  | "scale"
  | "blur";

export function Reveal({
  children,
  className = "",
  delay = 0,
  variant = "up",
}: {
  children: React.ReactNode;
  className?: string;
  /** stagger offset in ms */
  delay?: number;
  /** entrance direction / character */
  variant?: RevealVariant;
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
    // already on screen (e.g. above the fold) — reveal without waiting
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -8% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={`reveal reveal-${variant} ${shown ? "reveal-in" : ""} ${className}`}
      style={delay ? { transitionDelay: `${delay}ms` } : undefined}
    >
      {children}
    </div>
  );
}
