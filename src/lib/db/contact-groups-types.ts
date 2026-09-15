/** Client-safe contact-group types (no server imports). Shared by the
 *  server DAL (contact-groups.ts), the group server actions, and the
 *  Contacts / Broadcast client components. */

export type ContactGroupKind = "static" | "dynamic";

/** Dynamic-group rule. Empty arrays / undefined mean "no constraint" on that
 *  dimension. A contact matches when it satisfies every present dimension
 *  (AND across types/statuses; OR within each list). A rule with NO
 *  dimension at all matches nobody — Spec 8 §9.2: an empty rule must never
 *  silently mean "all contacts". */
export type ContactGroupFilter = {
  types?: string[];
  statuses?: string[];
};

export type ContactGroup = {
  id: string;
  name: string;
  kind: ContactGroupKind;
  color: string;
  filter: ContactGroupFilter;
  position: number;
  /** Resolved membership size (static: rows; dynamic: matching contacts). */
  memberCount: number;
};

/** Broadcast recipient shape for a resolved group. */
export type GroupBroadcastContact = {
  id: string;
  name: string;
  phone: string;
  email: string;
};

/** Light contact row for pickers (group member picker, broadcast recipients)
 *  — only what the list renders and filters on, so a 5,000-contact team stays
 *  cheap to ship to the browser. */
export type PickerContact = {
  id: string;
  name: string;
  phone: string;
  email: string;
  type: string;
  status: string;
};

/** Spec 8 §9.2 — shown when a rule-based group has no rule. */
export const GROUP_RULE_REQUIRED_MSG =
  "יש לבחור לפחות כלל אחד — סוג איש קשר או סטטוס";

/** True when the rule constrains nothing (no types and no statuses). */
export function isGroupFilterEmpty(filter: ContactGroupFilter): boolean {
  return !filter.types?.length && !filter.statuses?.length;
}

/** Validation for a group's rule: rule-based groups need at least one rule.
 *  Returns the error message, or null when valid. */
export function groupFilterError(
  kind: ContactGroupKind,
  filter: ContactGroupFilter | null | undefined,
): string | null {
  if (kind !== "dynamic") return null;
  return isGroupFilterEmpty(normalizeGroupFilter(filter))
    ? GROUP_RULE_REQUIRED_MSG
    : null;
}

/** True when a contact matches a dynamic group's rule (pure logic). */
export function contactMatchesFilter(
  contact: { type: string; status: string },
  filter: ContactGroupFilter,
): boolean {
  // Spec 8 §9.2 — no rule, no members (was: everyone).
  if (isGroupFilterEmpty(filter)) return false;
  if (filter.types?.length && !filter.types.includes(contact.type)) return false;
  if (filter.statuses?.length && !filter.statuses.includes(contact.status))
    return false;
  return true;
}

/** Normalize a raw filter (drop empty strings / non-arrays / duplicates). */
export function normalizeGroupFilter(
  raw: ContactGroupFilter | null | undefined,
): ContactGroupFilter {
  if (!raw || typeof raw !== "object") return {};
  const clean = (list: unknown) =>
    Array.isArray(list)
      ? [
          ...new Set(
            list.filter(
              (v): v is string => typeof v === "string" && v.trim() !== "",
            ),
          ),
        ]
      : undefined;
  const types = clean(raw.types);
  const statuses = clean(raw.statuses);
  return {
    ...(types && types.length ? { types } : {}),
    ...(statuses && statuses.length ? { statuses } : {}),
  };
}

/** Spec 8 §9.2 — a status was renamed: rewrite it inside a rule. Returns the
 *  new filter, or null when the rule doesn't reference the old name. */
export function renameStatusInFilter(
  raw: ContactGroupFilter | null | undefined,
  oldName: string,
  newName: string,
): ContactGroupFilter | null {
  const filter = normalizeGroupFilter(raw);
  if (!filter.statuses?.includes(oldName) || oldName === newName) return null;
  return normalizeGroupFilter({
    ...filter,
    statuses: filter.statuses.map((s) => (s === oldName ? newName : s)),
  });
}

/** Spec 8 §9.2 — a status was deleted: drop it from a rule. Returns the new
 *  filter, or null when the rule doesn't reference it. May return an empty
 *  rule (the group then matches nobody until a rule is chosen again). */
export function removeStatusFromFilter(
  raw: ContactGroupFilter | null | undefined,
  name: string,
): ContactGroupFilter | null {
  const filter = normalizeGroupFilter(raw);
  if (!filter.statuses?.includes(name)) return null;
  return normalizeGroupFilter({
    ...filter,
    statuses: filter.statuses.filter((s) => s !== name),
  });
}

/** Statuses a rule still references that the team no longer has — shown in
 *  the rule editor as removable chips. */
export function staleFilterStatuses(
  filter: ContactGroupFilter,
  knownStatuses: readonly string[],
): string[] {
  const known = new Set(knownStatuses);
  return (filter.statuses ?? []).filter((s) => !known.has(s));
}

/**
 * Read every row of a range-paged query.
 *
 * PostgREST caps each response at the project's `max_rows` (1,000 on hosted
 * Supabase by default), so one unpaged select silently truncates a large team.
 * This keeps asking until a page comes back EMPTY and advances by the number
 * of rows actually received — so it stays correct even if `max_rows` is
 * smaller than `pageSize` (a short page is not taken to mean "last page").
 * Stops on the first error, returning it alongside what was read.
 */
export async function fetchAllPages<T>(
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  pageSize = 1000,
  maxPages = 200,
): Promise<{ rows: T[]; error: string | null }> {
  const rows: T[] = [];
  let from = 0;
  for (let page = 0; page < maxPages; page++) {
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) return { rows, error: error.message };
    if (!data || data.length === 0) break;
    rows.push(...data);
    from += data.length;
  }
  return { rows, error: null };
}

/**
 * Member ids per group, computed client-side from data the broadcast step
 * already holds: static groups from the membership map (contact → group ids),
 * dynamic groups by running the same matcher the server uses. Only contacts
 * present in `contacts` are counted, so the result is always a subset of what
 * can actually be selected.
 */
export function buildGroupMemberIndex(
  groups: readonly ContactGroup[],
  contacts: readonly { id: string; type: string; status: string }[],
  memberships: Record<string, string[]>,
): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const g of groups) index.set(g.id, []);
  const dynamic = groups.filter((g) => g.kind === "dynamic");
  for (const c of contacts) {
    for (const gid of memberships[c.id] ?? []) index.get(gid)?.push(c.id);
    for (const g of dynamic) {
      if (contactMatchesFilter(c, g.filter)) index.get(g.id)!.push(c.id);
    }
  }
  return index;
}

/** Search + type/status filter shared by the contact pickers. */
export function filterPickerContacts<
  C extends { name: string; phone: string; email: string; type: string; status: string },
>(
  contacts: readonly C[],
  opts: { query?: string; type?: string; status?: string },
): C[] {
  const q = (opts.query ?? "").trim().toLowerCase();
  return contacts.filter((c) => {
    if (opts.type && c.type !== opts.type) return false;
    if (opts.status && c.status !== opts.status) return false;
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      c.phone.toLowerCase().includes(q) ||
      c.email.toLowerCase().includes(q)
    );
  });
}
