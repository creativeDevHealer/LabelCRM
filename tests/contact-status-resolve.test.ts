import { describe, expect, it } from "vitest";
import {
  FALLBACK_NEW_LEAD_STATUS,
  matchConfiguredStatus,
  newLeadStatusOrFallback,
  pickNewLeadStatus,
  resolveImportedStatuses,
} from "@/lib/contact-status-resolve";

/**
 * Spec 8 §10 — users work with one concept, the status. The hidden category
 * ("התחלה" / "בתהליך" / …) used to decide where a new lead landed; these
 * rules now go by the statuses' names and order only.
 */

const SEEDED = [
  { name: "חדש", position: 0 },
  { name: "בטיפול", position: 1 },
  { name: "פעיל", position: 2 },
];

describe("pickNewLeadStatus", () => {
  it("prefers a status named 'ליד חדש' wherever it sits in the list", () => {
    expect(
      pickNewLeadStatus([...SEEDED, { name: "ליד חדש", position: 7 }]),
    ).toBe("ליד חדש");
  });

  it("recognises 'ליד חדש' despite stray spacing, in the team's spelling", () => {
    expect(
      pickNewLeadStatus([...SEEDED, { name: " ליד  חדש ", position: 3 }]),
    ).toBe(" ליד  חדש ");
  });

  it("otherwise takes the FIRST status by position, not by array order", () => {
    // Renaming or reordering is how a team moves the new-lead column now —
    // there is no category to tag it with.
    expect(
      pickNewLeadStatus([
        { name: "בטיפול", position: 1 },
        { name: "פוטנציאלי", position: 0 },
      ]),
    ).toBe("פוטנציאלי");
  });

  it("keeps the given order when positions tie or are missing", () => {
    expect(pickNewLeadStatus([{ name: "א" }, { name: "ב" }])).toBe("א");
  });

  it("returns null for an empty list and falls back to the column default", () => {
    expect(pickNewLeadStatus([])).toBeNull();
    expect(newLeadStatusOrFallback([])).toBe(FALLBACK_NEW_LEAD_STATUS);
    expect(FALLBACK_NEW_LEAD_STATUS).toBe("חדש");
  });
});

describe("matchConfiguredStatus", () => {
  const statuses = [{ name: "In Progress" }, { name: "בטיפול" }];

  it("matches ignoring case and extra whitespace, returning the team's spelling", () => {
    expect(matchConfiguredStatus("  in   PROGRESS ", statuses)).toBe(
      "In Progress",
    );
    expect(matchConfiguredStatus("בטיפול ", statuses)).toBe("בטיפול");
  });

  it("returns null for unknown or blank input", () => {
    expect(matchConfiguredStatus("Customer", statuses)).toBeNull();
    expect(matchConfiguredStatus("   ", statuses)).toBeNull();
    expect(matchConfiguredStatus(undefined, statuses)).toBeNull();
  });
});

describe("resolveImportedStatuses", () => {
  it("normalises known statuses, defaults blanks and counts unknown ones", () => {
    const { inputs, unknownCount, defaultStatus } = resolveImportedStatuses(
      [
        { id: 1, status: " בטיפול" },
        { id: 2, status: undefined },
        { id: 3, status: "Customer" },
        { id: 4, status: "Lead" },
      ],
      SEEDED,
    );
    expect(defaultStatus).toBe("חדש");
    expect(inputs.map((i) => i.status)).toEqual([
      "בטיפול",
      "חדש",
      "חדש",
      "חדש",
    ]);
    // Only the two rows that carried a status we don't have are "unknown" —
    // a blank cell is just an ordinary new contact.
    expect(unknownCount).toBe(2);
  });

  it("sends unknown statuses to 'ליד חדש' when the team has it", () => {
    const { inputs, defaultStatus } = resolveImportedStatuses(
      [{ status: "Customer" }],
      [...SEEDED, { name: "ליד חדש", position: 9 }],
    );
    expect(defaultStatus).toBe("ליד חדש");
    expect(inputs[0].status).toBe("ליד חדש");
  });

  it("keeps written statuses when the team has no list to check against", () => {
    const { inputs, unknownCount } = resolveImportedStatuses(
      [{ status: "Customer" }, { status: "" }],
      [],
    );
    expect(inputs.map((i) => i.status)).toEqual(["Customer", "חדש"]);
    expect(unknownCount).toBe(0);
  });

  it("does not mutate the caller's rows", () => {
    const row = { status: "Customer" };
    resolveImportedStatuses([row], SEEDED);
    expect(row.status).toBe("Customer");
  });
});
