/**
 * Contact status resolution — Spec 8 §10 "one concept: סטטוס".
 *
 * Contact statuses are per-team free text (see lib/db/contact-statuses). The
 * hidden category column (`system_type`) used to decide where a new lead
 * lands; nothing reads it any more. Every rule that needs "which status?"
 * now works off the statuses themselves — their names and their order — and
 * lives here so the Facebook processor, the landing-page webhook, the manual
 * add and the spreadsheet import can't drift apart.
 *
 * Client-safe and pure: callers load the team's statuses however suits them
 * (user client, service-role client, server action) and pass them in.
 */

/** A status literally named this is where new leads go, wherever it sits. */
export const NEW_LEAD_STATUS_NAME = "ליד חדש";

/**
 * Last resort when a team has no statuses configured at all. It is the
 * `contacts.status` column default and the first seeded status, so it is the
 * only name that is safe to write without a list to check against.
 */
export const FALLBACK_NEW_LEAD_STATUS = "חדש";

/** Structural on purpose — only the name and the order matter here. */
export type StatusLike = { name: string; position?: number };

/** Case / whitespace-insensitive comparison key for a status name. */
export function statusKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

/** Statuses in list order: by `position`, ties kept in the given order. */
function inListOrder<T extends StatusLike>(statuses: readonly T[]): T[] {
  return statuses
    .map((s, i) => ({ s, i }))
    .sort(
      (a, b) =>
        (a.s.position ?? a.i) - (b.s.position ?? b.i) || a.i - b.i,
    )
    .map(({ s }) => s);
}

/**
 * The status a new lead gets: the one named "ליד חדש" if the team has it,
 * otherwise the first status in the list. `null` when there are none.
 */
export function pickNewLeadStatus(
  statuses: readonly StatusLike[],
): string | null {
  const named = statuses.find(
    (s) => statusKey(s.name) === statusKey(NEW_LEAD_STATUS_NAME),
  );
  if (named) return named.name;
  const first = inListOrder(statuses.filter((s) => s.name.trim()))[0];
  return first?.name ?? null;
}

/** `pickNewLeadStatus`, falling back to the column default for an empty list. */
export function newLeadStatusOrFallback(
  statuses: readonly StatusLike[],
): string {
  return pickNewLeadStatus(statuses) ?? FALLBACK_NEW_LEAD_STATUS;
}

/**
 * The team's own spelling of `raw`, matched ignoring case and extra
 * whitespace ("  in progress " → "In Progress"). `null` when nothing matches.
 */
export function matchConfiguredStatus(
  raw: string | null | undefined,
  statuses: readonly StatusLike[],
): string | null {
  const key = statusKey(raw ?? "");
  if (!key) return null;
  return statuses.find((s) => statusKey(s.name) === key)?.name ?? null;
}

/**
 * Settle the status of every row in a bulk import against the team's list.
 *
 *   · a status matching a configured one (case/whitespace-insensitively) is
 *     stored in the team's spelling;
 *   · a blank status gets the new-lead default, like any new contact;
 *   · an unknown status ALSO gets the new-lead default — and is counted, so
 *     the import summary can say so instead of rewriting data silently.
 *
 * With no configured statuses at all there is nothing to validate against:
 * given statuses are kept as written (the kanban shows them as extra
 * columns) and blanks get the column default.
 */
export function resolveImportedStatuses<T extends { status?: string }>(
  inputs: readonly T[],
  statuses: readonly StatusLike[],
): { inputs: T[]; unknownCount: number; defaultStatus: string } {
  const defaultStatus = newLeadStatusOrFallback(statuses);
  if (statuses.length === 0) {
    return {
      inputs: inputs.map((i) =>
        i.status?.trim() ? i : { ...i, status: defaultStatus },
      ),
      unknownCount: 0,
      defaultStatus,
    };
  }
  let unknownCount = 0;
  const resolved = inputs.map((input) => {
    const raw = input.status?.trim() ?? "";
    if (!raw) return { ...input, status: defaultStatus };
    const match = matchConfiguredStatus(raw, statuses);
    if (match) return { ...input, status: match };
    unknownCount += 1;
    return { ...input, status: defaultStatus };
  });
  return { inputs: resolved, unknownCount, defaultStatus };
}
