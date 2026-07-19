"use client";

import * as React from "react";
import { ArrowLeftIcon } from "@/components/icons";

/**
 * Horizontally scrollable region with a swipe affordance.
 *
 * Shows an edge fade (mask, so it works over any background) plus a nudging
 * arrow while there's more content to reach — both disappear once the region
 * is scrolled to the end, or when it isn't scrollable at all.
 */
export function HScroll({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = React.useState(false);
  const [atEnd, setAtEnd] = React.useState(false);

  const update = React.useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setScrollable(max > 8);
    // RTL scrolls 0 → -max, LTR 0 → +max; abs covers both
    setAtEnd(Math.abs(el.scrollLeft) >= max - 8);
  }, []);

  React.useEffect(() => {
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [update]);

  const showCue = scrollable && !atEnd;

  return (
    <div className={`relative ${className}`}>
      <div
        ref={ref}
        onScroll={update}
        className={`-mx-5 overflow-x-auto px-5 pb-2 [scrollbar-width:thin] sm:mx-0 sm:px-0 ${
          showCue ? "scroll-fade-start" : ""
        }`}
      >
        {children}
      </div>

      {showCue && (
        <div
          aria-hidden
          className="pointer-events-none absolute left-1 top-1/2 z-10 -translate-y-1/2 lg:hidden"
        >
          <span className="swipe-nudge grid h-9 w-9 place-items-center rounded-full bg-white text-[var(--color-fg)] shadow-[0_6px_18px_-6px_rgba(20,20,40,0.5)]">
            <ArrowLeftIcon size={16} />
          </span>
        </div>
      )}
    </div>
  );
}
