"use client";

/**
 * Contact custom-field definitions for screens that mount the shared
 * `ContactDrawer` outside the contacts page — Spec 8 §14.
 *
 * The definitions are a per-user view preference, not contact data, and
 * ContactsView was the only screen that loaded them: it merges the active
 * saved segment (localStorage), the local prefs cache and
 * `profiles.contacts_view_prefs`. Every other screen that opened the same
 * drawer passed nothing, so its "שדות מותאמים אישית" section came up empty —
 * the same drawer, silently missing a section. This hook runs the same merge,
 * in the same order, so the section matches the contacts page field for field.
 *
 * `enabled` defers the work until a contact drawer is actually open: the
 * Documents and Projects drawers carry this hook on every open, and most of
 * those never open a contact.
 */

import * as React from "react";

import { loadSegments, type SegmentsPersisted } from "@/lib/segments-storage";
import {
  fetchContactsViewPreferences,
  mergeCustomFieldDefs,
  readCachedContactsViewPreferences,
  resolveContactsViewUserId,
  type CustomFieldDef,
} from "@/lib/contacts-view-prefs";

/** ContactsView's saved-segments key (`SEGMENTS_STORAGE_KEY` there). */
export const CONTACT_SEGMENTS_STORAGE_KEY = "labelcrm-contact-segments";

/**
 * The custom fields carried by the ACTIVE contacts segment — what
 * ContactsView's `segmentPrefsFromStorage` reads. Validation is left to
 * `mergeCustomFieldDefs`, which drops anything malformed.
 */
export function activeSegmentCustomFields(
  stored: SegmentsPersisted | null,
): CustomFieldDef[] {
  if (!stored || !Array.isArray(stored.segments) || !stored.saved) return [];
  const name = stored.segments[stored.activeSegment];
  const list = name ? stored.saved[name]?.customFields : undefined;
  return Array.isArray(list) ? (list as CustomFieldDef[]) : [];
}

export function useContactCustomFields(enabled = true): CustomFieldDef[] {
  const [fields, setFields] = React.useState<CustomFieldDef[]>([]);

  React.useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      const segment = activeSegmentCustomFields(
        loadSegments(CONTACT_SEGMENTS_STORAGE_KEY),
      );
      const userId = await resolveContactsViewUserId().catch(() => "");
      if (cancelled) return;
      // Same precedence as ContactsView: segment, then the local cache, then
      // the server copy — a later list wins on a shared id.
      const cached = readCachedContactsViewPreferences(userId || undefined);
      setFields(mergeCustomFieldDefs(segment, cached?.customFields));
      const remote = userId
        ? await fetchContactsViewPreferences(userId).catch(() => null)
        : null;
      if (cancelled || !remote) return;
      setFields(
        mergeCustomFieldDefs(segment, cached?.customFields, remote.customFields),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return fields;
}
