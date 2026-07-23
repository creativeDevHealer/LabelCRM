import { Scene } from "./Scene";
import {
  AFTER_MARKUP,
  AFTER_VIEWBOX,
  BEFORE_MARKUP,
  BEFORE_VIEWBOX,
} from "./landing-art.generated";

/**
 * The two "why" illustrations, inlined so their individual parts can animate.
 *
 * These ship as flat SVG exports from Figma; scripts/build-landing-art.mjs
 * splits each one into layered groups and lifts the embedded photos out into
 * .webp files. Inlining is what makes the per-layer motion possible at all — an
 * <img src="…svg"> is a closed document that page CSS cannot reach into, so the
 * layers could never be triggered on scroll.
 *
 * The markup is static, generated, and never contains user input, so
 * dangerouslySetInnerHTML is safe here. Building it on the server also keeps
 * ~98KB of path data out of the JS bundle.
 */
function Art({
  viewBox,
  markup,
  label,
  className = "",
}: {
  viewBox: string;
  markup: string;
  label: string;
  className?: string;
}) {
  return (
    <Scene className={className}>
      {/* `fill="none"` is load-bearing: it comes from the Figma export's root
          element, and without it every stroke-only path (the dashed arcs, the
          chip outlines) falls back to filling solid black. */}
      <svg
        viewBox={viewBox}
        fill="none"
        role="img"
        aria-label={label}
        className="h-auto w-full overflow-visible"
        dangerouslySetInnerHTML={{ __html: markup }}
      />
    </Scene>
  );
}

export function WhyBefore({ className }: { className?: string }) {
  return (
    <Art
      viewBox={BEFORE_VIEWBOX}
      markup={BEFORE_MARKUP}
      label="בעל עסק מוצף במשימות"
      className={className}
    />
  );
}

export function WhyAfter({ className }: { className?: string }) {
  return (
    <Art
      viewBox={AFTER_VIEWBOX}
      markup={AFTER_MARKUP}
      label="עבודה מול העוזר החכם של Label"
      className={className}
    />
  );
}
