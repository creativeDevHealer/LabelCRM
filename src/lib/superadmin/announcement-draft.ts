/**
 * §27–§29 — the announcement editor's form shape and the two ways it gets
 * filled: from scratch, from an existing row (edit), or from an existing row
 * as a new one (duplicate).
 *
 * Pure and client-safe, and deliberately separate from `AnnouncementsView`:
 * the duplicate rules below decide whether a banner reaches customers, which
 * makes them worth testing directly rather than through a dialog.
 */

import type {
  Announcement,
  AnnouncementAudience,
  AnnouncementStatus,
} from "@/lib/superadmin/types";

export type Draft = {
  internalName: string;
  message: string;
  ctaText: string;
  ctaUrl: string;
  /** Local `YYYY-MM-DDTHH:mm` for `<input type="datetime-local">`, or "". */
  startsAt: string;
  endsAt: string;
  allowDismiss: boolean;
  audience: AnnouncementAudience;
  audiencePlans: string[];
  audienceTeamIds: string[];
  status: AnnouncementStatus;
};

export const EMPTY_DRAFT: Draft = {
  internalName: "",
  message: "",
  ctaText: "",
  ctaUrl: "",
  startsAt: "",
  endsAt: "",
  allowDismiss: true,
  audience: "everyone",
  audiencePlans: [],
  audienceTeamIds: [],
  status: "draft",
};

/** `<input type="datetime-local">` wants `YYYY-MM-DDTHH:mm` in LOCAL time,
 *  while the database stores UTC instants. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** An existing announcement as an editable draft — a faithful copy, because
 *  editing must not quietly change anything the admin did not touch. */
export function draftFrom(a: Announcement): Draft {
  return {
    internalName: a.internalName,
    message: a.message,
    ctaText: a.ctaText,
    ctaUrl: a.ctaUrl,
    startsAt: toLocalInput(a.startsAt),
    endsAt: toLocalInput(a.endsAt),
    allowDismiss: a.allowDismiss,
    audience: a.audience,
    audiencePlans: a.audiencePlans,
    audienceTeamIds: a.audienceTeamIds,
    status: a.status,
  };
}

/**
 * The draft a "duplicate" starts from.
 *
 * Three deliberate departures from a straight copy:
 *
 *   · **status → draft.** Copying `published` would put a second banner on
 *     every customer's dashboard the instant Save is pressed, before anyone had
 *     a chance to change the message. A duplicate is a starting point, so it
 *     always begins unpublished.
 *   · **schedule cleared.** Dates copied from a finished announcement are
 *     already in the past, so the copy would publish to nobody and give no hint
 *     why. Blank means "show immediately"; the admin sets a new window.
 *   · **name suffixed.** Two identical internal names in the table is exactly
 *     the confusion this feature would otherwise create.
 *
 * Everything the admin actually wanted to reuse — message, button, link,
 * audience, dismissibility — carries over untouched.
 */
export function duplicateDraft(a: Announcement): Draft {
  return {
    ...draftFrom(a),
    internalName: `${a.internalName} (עותק)`,
    startsAt: "",
    endsAt: "",
    status: "draft",
  };
}
