import { Scene } from "./Scene";
import {
  FLOW1_MARKUP,
  FLOW1_VIEWBOX,
  FLOW2_MARKUP,
  FLOW2_VIEWBOX,
  FLOW3_MARKUP,
  FLOW3_VIEWBOX,
} from "./landing-art.generated";

/**
 * The three lead-source cards, inlined so their contents can animate.
 *
 * Card 1's channel marks and label chips arrive around the Label hub, card 2
 * deals its stack of records in back-to-front, and card 3's status badge lands
 * after the record. Each card's dot-grid backdrop is a baked .webp rather than
 * inline vector — Figma drew it as ~960 separately-gradient-filled dots, which
 * would otherwise put ~1.7MB of <defs> in the HTML for artwork that never moves.
 *
 * The markup is generated and static, so dangerouslySetInnerHTML is safe here;
 * rendering on the server keeps it out of the JS bundle. Decorative, so the
 * cards carry their meaning in the heading and copy beside them.
 */
const CARDS = [
  { viewBox: FLOW1_VIEWBOX, markup: FLOW1_MARKUP },
  { viewBox: FLOW2_VIEWBOX, markup: FLOW2_MARKUP },
  { viewBox: FLOW3_VIEWBOX, markup: FLOW3_MARKUP },
];

export function FlowArt({ index }: { index: number }) {
  const card = CARDS[index];
  if (!card) return null;
  return (
    <Scene>
      <svg
        viewBox={card.viewBox}
        fill="none"
        aria-hidden
        className="h-auto w-full"
        dangerouslySetInnerHTML={{ __html: card.markup }}
      />
    </Scene>
  );
}
