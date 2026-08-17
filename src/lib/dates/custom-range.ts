/**
 * Staging rules for a two-field custom date range.
 *
 * WHY THIS EXISTS
 * Both range pickers (Super Admin filter, CRM dashboard) wrote each date
 * straight through as it was picked, starting from fields pre-filled with the
 * outgoing preset's dates. Since a range is "complete" as soon as both ends are
 * non-empty, that meant the FIRST date the user touched applied immediately —
 * pairing their new start with the old preset's end, a window nobody chose. The
 * CRM one had no ordering guard either, so picking a start later than the
 * inherited end produced an inverted range that matched nothing and rendered an
 * empty dashboard with no explanation.
 *
 * The rule is small but it was wrong in two places independently, so it lives
 * here once: a range applies only when the user has supplied both ends, and the
 * two ends are ordered rather than trusted.
 *
 * Pure and client-safe.
 */

export type RangeDraft = { from: string; to: string };

export type StageResult = {
  /** What the two fields should now show. */
  draft: RangeDraft;
  /** The range to apply, or null while the pair is still incomplete. */
  apply: RangeDraft | null;
};

/** The empty draft a picker starts from when the user chooses "custom". */
export const EMPTY_DRAFT: RangeDraft = { from: "", to: "" };

/**
 * Fold one date pick into the draft and decide whether it completes a range.
 *
 * `patch` carries whichever end the user just touched. Nothing is applied until
 * both ends hold a value — which is only true once the user has chosen both,
 * because entering custom mode blanks the draft.
 */
export function stageCustomRange(
  draft: RangeDraft,
  patch: Partial<RangeDraft>,
): StageResult {
  const next: RangeDraft = { ...draft, ...patch };
  if (!next.from || !next.to) return { draft: next, apply: null };

  // Picking the later date first is a normal way to use two separate fields,
  // so swap instead of rejecting. Note the draft keeps what the user typed —
  // only the applied range is ordered, so the fields don't jump under them.
  const apply: RangeDraft =
    next.from > next.to
      ? { from: next.to, to: next.from }
      : { from: next.from, to: next.to };

  return { draft: next, apply };
}
