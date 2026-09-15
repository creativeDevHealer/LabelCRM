import { describe, expect, it } from "vitest";

import { activeSegmentCustomFields } from "@/lib/use-contact-custom-fields";
import {
  mergeCustomFieldDefs,
  type CustomFieldDef,
} from "@/lib/contacts-view-prefs";
import type { SegmentsPersisted } from "@/lib/segments-storage";

/**
 * Spec 8 §14 — WhatsApp, Documents and Projects open the contacts page's own
 * ContactDrawer, so its custom-field section has to be fed the definitions the
 * contacts page resolves. These pin the two halves of that: reading the ACTIVE
 * segment's list, and the merge precedence ContactsView uses.
 */

const field = (
  id: string,
  label = id,
  type: CustomFieldDef["type"] = "text",
): CustomFieldDef => ({ id, label, type });

function segments(
  active: number,
  lists: Record<string, unknown[] | undefined>,
): SegmentsPersisted {
  const names = Object.keys(lists);
  return {
    segments: names,
    activeSegment: active,
    saved: Object.fromEntries(
      names.map((name) => [
        name,
        {
          name,
          filters: null,
          hiddenCols: [],
          groupKey: null,
          sortKey: null,
          sortDir: "asc" as const,
          columnOrder: [],
          customFields: lists[name],
        },
      ]),
    ),
  };
}

describe("activeSegmentCustomFields", () => {
  it("reads the active segment's fields, not the first one's", () => {
    const stored = segments(1, {
      all: [field("a")],
      leads: [field("b"), field("c")],
    });
    expect(activeSegmentCustomFields(stored).map((f) => f.id)).toEqual([
      "b",
      "c",
    ]);
  });

  it("is empty with nothing stored, a stale index, or a segment without fields", () => {
    expect(activeSegmentCustomFields(null)).toEqual([]);
    expect(activeSegmentCustomFields(segments(5, { all: [field("a")] }))).toEqual(
      [],
    );
    expect(activeSegmentCustomFields(segments(0, { all: undefined }))).toEqual(
      [],
    );
  });

  it("survives a malformed payload from localStorage", () => {
    expect(activeSegmentCustomFields({} as SegmentsPersisted)).toEqual([]);
  });
});

describe("merge precedence", () => {
  it("segment, then cache, then server — the later source wins on a shared id", () => {
    const merged = mergeCustomFieldDefs(
      [field("a", "segment"), { id: 1 } as unknown as CustomFieldDef],
      [field("a", "cache"), field("b")],
      [field("a", "server", "date")],
    );
    // Malformed entries are dropped; first-seen order is kept.
    expect(merged).toEqual([field("a", "server", "date"), field("b")]);
  });
});
