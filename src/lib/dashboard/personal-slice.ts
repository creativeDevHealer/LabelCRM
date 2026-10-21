/**
 * Personal AI insights — which rows of the team's dashboard data belong to
 * ONE user. Pure (no server imports) so it can be unit-tested directly.
 *
 * The CRM has no single "owner" column, so the mapping is per table, using
 * the columns that exist today:
 *
 *   pipeline_items   assigned to me: `assignee_id` is one of my roster rows
 *                    (team_members.id); or, for rows without an id, the
 *                    free-text `assignee` equals one of my names; or the row
 *                    has no assignee at all and I created it (`created_by`).
 *   tasks            `assignee` (free text — the picker stores the member's
 *                    name) equals one of my names; or no assignee and I
 *                    created it (`user_id`).
 *   calendar_events  I own the row (`user_id`: the creator, or the Google
 *                    account it synced from), or I'm listed as a
 *                    participant (by email or name).
 *   contacts         (lead-source mix) contacts I created (`user_id`).
 *                    Webhook / Facebook / import leads are stamped with the
 *                    team owner's id, so they land in the owner's slice.
 *
 * The creator id isn't part of the mapped Task / CalendarEvent types, so the
 * dashboard DAL tags each row it reads with it under a Symbol key — invisible
 * to JSON serialisation and to every other consumer of those objects.
 */

const OWNER = Symbol("labelcrm.rowOwnerUserId");

type Tagged = { [OWNER]?: string | null };

/** Attach the row's creator (`user_id`) to a mapped object. */
export function tagRowOwner<T extends object>(
  item: T,
  ownerUserId: string | null | undefined,
): T {
  (item as T & Tagged)[OWNER] = ownerUserId ?? null;
  return item;
}

/** The creator tagged by `tagRowOwner`; undefined when the row wasn't tagged
 *  (e.g. a fallback read path). */
export function rowOwnerOf(item: object): string | null | undefined {
  return (item as Tagged)[OWNER];
}

export type PersonalSlice = {
  /** auth.users id of the viewer. */
  userId: string;
  /** team_members (roster) ids that represent the viewer in this team. */
  memberIds: string[];
  /** Names the viewer is known by (profile + roster), any case. */
  names: string[];
  /** The viewer's email(s), any case. */
  emails: string[];
};

function norm(v: string | null | undefined): string {
  return (v ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/** Lower-cased, de-duplicated, empties dropped. */
export function normalizeSlice(slice: PersonalSlice): PersonalSlice {
  const uniq = (xs: string[]) => [...new Set(xs.map(norm).filter(Boolean))];
  return {
    userId: slice.userId,
    memberIds: [...new Set(slice.memberIds.filter(Boolean))],
    names: uniq(slice.names),
    emails: uniq(slice.emails),
  };
}

type ItemLike = {
  assigneeId: string | null;
  assignee: string;
  createdBy?: string | null;
};
type TaskLike = { assignee: string };
type EventLike = { participants?: string[] };

export function isMyPipelineItem(it: ItemLike, s: PersonalSlice): boolean {
  if (it.assigneeId) return s.memberIds.includes(it.assigneeId);
  const name = norm(it.assignee);
  if (name) return s.names.includes(name);
  return !!it.createdBy && it.createdBy === s.userId;
}

export function isMyTask(t: TaskLike, s: PersonalSlice): boolean {
  const name = norm(t.assignee);
  if (name) return s.names.includes(name);
  return rowOwnerOf(t) === s.userId;
}

export function isMyEvent(e: EventLike, s: PersonalSlice): boolean {
  if (rowOwnerOf(e) === s.userId) return true;
  return (e.participants ?? []).some((p) => {
    const v = norm(p);
    return !!v && (s.emails.includes(v) || s.names.includes(v));
  });
}

export function isMyContactRow(
  row: { user_id?: string | null },
  s: PersonalSlice,
): boolean {
  return !!row.user_id && row.user_id === s.userId;
}
