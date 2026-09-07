/**
 * Contact status colours — shared by the contacts grid/kanban and the WhatsApp
 * inbox.
 *
 * Statuses are per-team configurable free text (Dev Corrections §6, see
 * lib/db/contact-statuses), so a colour has to be RESOLVED rather than looked
 * up: an explicit hex on the status definition wins, then the palette the six
 * original hardcoded names have always used, then a slot in a rotating
 * palette, then a neutral for anything left over (legacy data whose status was
 * later deleted from the configured list).
 *
 * Every surface that paints a status has to agree on that order, or the same
 * status is lime on the contacts board and grey in the WhatsApp list. That is
 * what pulled this out of ContactsView, where it lived as private consts.
 *
 * Client-safe: no server imports, and the one type it needs is taken
 * structurally so this never drags the DAL into a client bundle.
 */

export type StatusColors = { bg: string; fg: string; dot: string };

/** The original six statuses, with the pill colours they have always had. */
export const LEGACY_STATUS_COLORS: Record<string, StatusColors> = {
  חדש: { bg: "#D4FF45", fg: "#3F6212", dot: "#D4FF45" },
  בטיפול: { bg: "#AEE1FF", fg: "#1B6FA8", dot: "#AEE1FF" },
  אבוד: { bg: "#ECA5FF", fg: "#8E24AA", dot: "#ECA5FF" },
  פעיל: { bg: "#8B9BFF", fg: "#3730A3", dot: "#8B9BFF" },
  "ללא הצלחה": { bg: "#FFB4B7", fg: "#B91C1C", dot: "#FFB4B7" },
  "חוסר רלוונטיות": { bg: "#D9D9D9", fg: "#525252", dot: "#D9D9D9" },
};

/** Cycled by configured order for statuses the team invented themselves. */
export const STATUS_PALETTE: { bg: string; fg: string }[] = [
  { bg: "#D4FF45", fg: "#3F6212" },
  { bg: "#AEE1FF", fg: "#1B6FA8" },
  { bg: "#ECA5FF", fg: "#8E24AA" },
  { bg: "#8B9BFF", fg: "#3730A3" },
  { bg: "#FFB4B7", fg: "#B91C1C" },
  { bg: "#FDE68A", fg: "#92400E" },
  { bg: "#A7F3D0", fg: "#065F46" },
  { bg: "#D9D9D9", fg: "#525252" },
];

/**
 * Statuses outside the configured list (legacy data) get a neutral treatment
 * so no card silently disappears from the kanban and no chip goes unpainted.
 */
export const FALLBACK_STATUS_COLORS: StatusColors = {
  bg: "#E4E4E7",
  fg: "#3F3F46",
  dot: "#E4E4E7",
};

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** Only `name` and `color` matter here — kept structural on purpose. */
type StatusDefLike = { name: string; color: string };

export function buildStatusColorMap(
  defs: StatusDefLike[],
): Record<string, StatusColors> {
  const map: Record<string, StatusColors> = {};
  defs.forEach((d, i) => {
    if (d.color && HEX_COLOR_RE.test(d.color)) {
      map[d.name] = { bg: d.color, fg: "#1F2937", dot: d.color };
    } else if (LEGACY_STATUS_COLORS[d.name]) {
      map[d.name] = LEGACY_STATUS_COLORS[d.name];
    } else {
      const p = STATUS_PALETTE[i % STATUS_PALETTE.length];
      map[d.name] = { bg: p.bg, fg: p.fg, dot: p.bg };
    }
  });
  return map;
}

/** The resolution order described at the top of the file, in one place. */
export function resolveStatusColors(
  map: Record<string, StatusColors>,
  status: string,
): StatusColors {
  return map[status] ?? LEGACY_STATUS_COLORS[status] ?? FALLBACK_STATUS_COLORS;
}

/* ---------------------------------------------------------------------------
 * Subtle variant, for chips that sit inside a dense list
 * ------------------------------------------------------------------------ */

export type SoftStatusColors = {
  bg: string;
  fg: string;
  border: string;
  /** Full-strength hue, for the one element that needs to read as selected. */
  accent: string;
};

function parseHex(hex: string): [number, number, number] | null {
  if (!HEX_COLOR_RE.test(hex)) return null;
  const h =
    hex.length === 4
      ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
      : hex;
  return [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
  ];
}

/** Blend towards white. `amount` is how much white, 0–1. */
function tint(hex: string, amount: number): string {
  const rgb = parseHex(hex);
  if (!rgb) return hex;
  const mixed = rgb.map((c) => Math.round(c + (255 - c) * amount));
  return `rgb(${mixed[0]} ${mixed[1]} ${mixed[2]})`;
}

/**
 * The saturated pill that reads well as the single accent on a contact card is
 * too loud repeated down a hundred conversation rows — the list stops being an
 * inbox and becomes a colour chart. The chip keeps each status's own hue as an
 * identity cue but washes it towards white, and carries the dark foreground
 * from the full-strength pair so the label stays legible against the wash.
 */
export function softStatusColors(colors: StatusColors): SoftStatusColors {
  return {
    bg: tint(colors.bg, 0.72),
    fg: colors.fg,
    border: tint(colors.bg, 0.42),
    accent: colors.bg,
  };
}
