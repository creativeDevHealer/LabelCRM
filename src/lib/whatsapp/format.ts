/**
 * WhatsApp's inline text markup, for the broadcast composer's live preview.
 *
 * WHY THIS EXISTS
 * The preview answers "how will this look when it arrives". WhatsApp renders
 * `*text*` as bold, `_text_` as italic, `~text~` as strikethrough and
 * ```` ```text``` ```` as monospace — so a preview that printed the asterisks
 * literally would be showing something the recipient never sees, which is worse
 * than no preview at all.
 *
 * Deliberately conservative about what counts as a marker, because the common
 * failure mode is the opposite of missing formatting: a message full of prices
 * ("5*3") or emails or Hebrew text with underscores lighting up as bold and
 * italic in the preview, and the user "fixing" a message that was fine.
 *
 * Rules, matching WhatsApp:
 *   · a marker pair must wrap at least one non-space character;
 *   · the run may not start or end with whitespace (`* text *` is literal);
 *   · monospace uses a triple backtick and does not nest.
 *
 * Pure and client-safe.
 */

export type MarkupStyle = {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  mono?: boolean;
};

export type MarkupSegment = MarkupStyle & { text: string };

/** Marker → style, in the order they are tried. */
const INLINE: { marker: string; style: keyof MarkupStyle }[] = [
  { marker: "*", style: "bold" },
  { marker: "_", style: "italic" },
  { marker: "~", style: "strike" },
];

/**
 * A marker pair, requiring the wrapped run to be non-empty and to neither
 * begin nor end with whitespace. `[^]` rather than `.` so a run may span lines,
 * which WhatsApp allows.
 */
function pairPattern(marker: string): RegExp {
  const m = marker.replace(/[*~]/g, "\\$&");
  return new RegExp(`${m}(\\S|\\S[^]*?\\S)${m}`);
}

const MONO = /```([^]+?)```/;

/**
 * Split text into styled segments.
 *
 * Monospace is resolved first and never looks inside itself — inside a code run
 * an asterisk is just an asterisk.
 */
export function parseWhatsAppMarkup(
  text: string,
  inherited: MarkupStyle = {},
): MarkupSegment[] {
  if (!text) return [];

  if (!inherited.mono) {
    const mono = MONO.exec(text);
    if (mono) {
      return [
        ...parseWhatsAppMarkup(text.slice(0, mono.index), inherited),
        { text: mono[1], ...inherited, mono: true },
        ...parseWhatsAppMarkup(
          text.slice(mono.index + mono[0].length),
          inherited,
        ),
      ];
    }
  }

  for (const { marker, style } of INLINE) {
    // Already inside this style, so a further pair of the same marker is
    // literal — WhatsApp does not toggle back off.
    if (inherited[style]) continue;
    const hit = pairPattern(marker).exec(text);
    if (!hit) continue;
    return [
      ...parseWhatsAppMarkup(text.slice(0, hit.index), inherited),
      ...parseWhatsAppMarkup(hit[1], { ...inherited, [style]: true }),
      ...parseWhatsAppMarkup(text.slice(hit.index + hit[0].length), inherited),
    ];
  }

  return [{ text, ...inherited }];
}
