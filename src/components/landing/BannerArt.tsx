import { Scene } from "./Scene";
import {
  BANNER_MARKUP,
  BANNER_VIEWBOX,
  BELOWBANNER_MARKUP,
  BELOWBANNER_VIEWBOX,
} from "./landing-art.generated";

/**
 * The two CTA banner backdrops, inlined so their avatars, speech bubbles and
 * connector lines can animate individually — as an <Image src="…svg"> they were
 * a single flat picture that page CSS could not reach into.
 *
 * `preserveAspectRatio="xMidYMid slice"` reproduces what `object-cover` was
 * doing on the old <Image>: the panels are laid out with a fixed aspect ratio on
 * larger screens but get a taller min-height on small ones, so the artwork has
 * to fill and crop rather than letterbox.
 *
 * Both are decorative and sit behind the real copy, hence aria-hidden. The
 * markup is generated and static, so dangerouslySetInnerHTML is safe, and
 * building it on the server keeps the path data out of the JS bundle.
 */
function Backdrop({
  viewBox,
  markup,
}: {
  viewBox: string;
  markup: string;
}) {
  return (
    <Scene className="absolute inset-0">
      <svg
        viewBox={viewBox}
        fill="none"
        aria-hidden
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full"
        dangerouslySetInnerHTML={{ __html: markup }}
      />
    </Scene>
  );
}

export function BannerArt() {
  return <Backdrop viewBox={BANNER_VIEWBOX} markup={BANNER_MARKUP} />;
}

export function BelowBannerArt() {
  return <Backdrop viewBox={BELOWBANNER_VIEWBOX} markup={BELOWBANNER_MARKUP} />;
}
