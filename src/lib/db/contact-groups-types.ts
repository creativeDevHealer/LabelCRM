/** Client-safe contact-group types (no server imports). Shared by the
 *  server DAL (contact-groups.ts), the group server actions, and the
 *  Contacts / Broadcast client components. */

export type ContactGroupKind = "static" | "dynamic";

/** Dynamic-group rule. Empty arrays / undefined mean "no constraint". A
 *  contact matches when it satisfies every present dimension (AND across
 *  types/statuses; OR within each list). */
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

/** True when a contact matches a dynamic group's rule (pure logic). */
export function contactMatchesFilter(
  contact: { type: string; status: string },
  filter: ContactGroupFilter,
): boolean {
  if (filter.types?.length && !filter.types.includes(contact.type)) return false;
  if (filter.statuses?.length && !filter.statuses.includes(contact.status))
    return false;
  return true;
}

/** Normalize a raw filter (drop empty strings / non-arrays). */
export function normalizeGroupFilter(
  raw: ContactGroupFilter | null | undefined,
): ContactGroupFilter {
  if (!raw || typeof raw !== "object") return {};
  const types = Array.isArray(raw.types)
    ? raw.types.filter((v) => typeof v === "string" && v.trim() !== "")
    : undefined;
  const statuses = Array.isArray(raw.statuses)
    ? raw.statuses.filter((v) => typeof v === "string" && v.trim() !== "")
    : undefined;
  return {
    ...(types && types.length ? { types } : {}),
    ...(statuses && statuses.length ? { statuses } : {}),
  };
}
