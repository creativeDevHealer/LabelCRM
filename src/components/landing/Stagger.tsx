"use client";

import * as React from "react";
import type { RevealVariant } from "./Reveal";

type Cloneable = React.ReactElement<{
  className?: string;
  style?: React.CSSProperties;
}>;

/**
 * Reveals each child on its own, one after the next, once the group scrolls
 * into view — so a heading, its subtitle and its button cascade individually
 * instead of the whole block sliding in as one lump.
 *
 * Children are cloned (not wrapped), so this adds no DOM and can't disturb
 * grid/flex layout. Any child must forward `className` and `style`; plain DOM
 * elements and the landing primitives all do.
 */
export function Stagger({
  children,
  className = "",
  style,
  variant = "up",
  /** ms between each child */
  step = 110,
  /** ms before the first child */
  start = 0,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  variant?: RevealVariant;
  step?: number;
  start?: number;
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
      { threshold: 0.1, rootMargin: "0px 0px -6% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  let i = 0;
  const items = React.Children.map(children, (child) => {
    if (!React.isValidElement(child)) return child;
    const el = child as Cloneable;
    const delay = start + i * step;
    i += 1;
    return React.cloneElement(el, {
      className:
        `${el.props.className ?? ""} reveal reveal-${variant} ${shown ? "reveal-in" : ""}`.trim(),
      style: { ...(el.props.style ?? {}), transitionDelay: `${delay}ms` },
    });
  });

  return (
    <div ref={ref} className={className} style={style}>
      {items}
    </div>
  );
}
