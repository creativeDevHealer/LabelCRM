import * as React from "react";

/**
 * The assistant's mark — Spec 8 §4.1.
 *
 * The iridescent purple sphere that anchors the assistant's empty state, now
 * also the floating widget's button, so the thing you click and the thing it
 * opens are visibly the same product. §4.1 asks for exactly that, and for it
 * NOT to read as a generic chat/support bubble.
 *
 * Pure CSS: a radial gradient shell plus a soft white highlight, no glyph —
 * the orb is the whole brand mark. Every measurement is a fraction of the
 * 128px hero it was drawn at, so the hero renders pixel-identical to before
 * and a 56px button keeps the same proportions (a fixed-size highlight
 * swallowed the small orb).
 *
 * `pulse` adds a slow breathing halo for the floating button. It is gated by
 * `motion-safe:`, so reduced-motion users get the static glow only, and it
 * animates opacity alone, which stays on the compositor.
 */

const GRADIENT =
  "radial-gradient(circle at 30% 30%, #C7B8FF, #91A4FF 40%, #FFB6C1 75%, #B6E0FF 100%)";

export function AiOrb({
  size,
  pulse = false,
  className,
}: {
  size: number;
  pulse?: boolean;
  className?: string;
}) {
  const k = size / 128;
  return (
    <span
      aria-hidden="true"
      className={["relative inline-block shrink-0", className ?? ""].join(" ")}
      style={{ width: size, height: size }}
    >
      {pulse && (
        <span
          className="absolute -inset-1 rounded-full opacity-60 blur-md motion-safe:animate-pulse"
          style={{ background: "rgba(140, 120, 255, 0.55)" }}
        />
      )}
      <span
        className="absolute inset-0 rounded-full"
        style={{
          background: GRADIENT,
          boxShadow: `0 ${24 * k}px ${60 * k}px ${-10 * k}px rgba(140, 120, 255, 0.45), inset 0 ${-10 * k}px ${20 * k}px rgba(255,255,255,0.5)`,
        }}
      />
      <span
        className="absolute rounded-full bg-white/70"
        style={{
          left: 12 * k,
          top: 12 * k,
          width: 32 * k,
          height: 32 * k,
          filter: `blur(${12 * k}px)`,
        }}
      />
    </span>
  );
}
