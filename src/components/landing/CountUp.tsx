"use client";

import * as React from "react";

/**
 * Counts the first number in `value` up from zero the first time it scrolls
 * into view, preserving any prefix/suffix ("+7 שעות", "100%", "2x").
 * Reduced-motion users get the final value immediately.
 */
export function CountUp({
  value,
  duration = 1400,
  className = "",
}: {
  value: string;
  duration?: number;
  className?: string;
}) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const [display, setDisplay] = React.useState<string | null>(null);

  // split "+7 שעות" -> prefix "+", number 7, suffix " שעות"
  const parsed = React.useMemo(() => {
    const m = value.match(/^(\D*)(\d+(?:\.\d+)?)([\s\S]*)$/);
    if (!m) return null;
    return { prefix: m[1], target: parseFloat(m[2]), suffix: m[3] };
  }, [value]);

  React.useEffect(() => {
    const el = ref.current;
    if (!el || !parsed) return;

    const reduced = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (reduced || typeof IntersectionObserver === "undefined") return;

    const decimals = (parsed.target % 1 !== 0) ? 1 : 0;
    let raf = 0;

    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        const start = performance.now();
        const tick = (now: number) => {
          const t = Math.min(1, (now - start) / duration);
          // easeOutExpo — fast start, gentle settle
          const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
          const n = (parsed.target * eased).toFixed(decimals);
          setDisplay(`${parsed.prefix}${n}${parsed.suffix}`);
          if (t < 1) raf = requestAnimationFrame(tick);
          else setDisplay(null); // hand back to the exact source string
        };
        raf = requestAnimationFrame(tick);
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [parsed, duration]);

  return (
    <span ref={ref} className={className}>
      {display ?? value}
    </span>
  );
}
