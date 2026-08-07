import { describe, it, expect } from "vitest";
import { autoMapColumns, normalizeHeader } from "@/lib/import/parse-table";
import {
  CONTACT_BIRTHDAY_COLUMN,
  CONTACT_CORE_COLUMNS,
  CONTACT_EXTENDED_COLUMNS,
  CONTACT_UTM_COLUMNS,
  importedRowToContactInput,
  parseImportedDate,
  withContactImportAliases,
} from "@/lib/db/contact-types";

/** The contact columns as both importers build them. */
const CONTACT_COLUMNS = [
  ...CONTACT_CORE_COLUMNS.map((c) => ({ key: c.key, label: c.label })),
  ...CONTACT_EXTENDED_COLUMNS.map((c) => ({ key: c.key, label: c.label })),
  ...CONTACT_UTM_COLUMNS.map((c) => ({ key: c.key, label: c.label })),
  { key: CONTACT_BIRTHDAY_COLUMN.key, label: CONTACT_BIRTHDAY_COLUMN.label },
].map(withContactImportAliases);

/** Headers from the customer CRM export that prompted this work. */
const REAL_EXPORT_HEADERS = [
  "Company Name",
  "Contact Person",
  "Email",
  "Phone Number",
  "Status",
  "Service Type",
  "Website URL",
  "Notes",
  "Date Added",
  "Estimated Value (ILS)",
];

describe("autoMapColumns on an English CRM export", () => {
  const mapping = autoMapColumns(REAL_EXPORT_HEADERS, CONTACT_COLUMNS);

  it("maps every header that has a real contact field", () => {
    expect(mapping).toMatchObject({
      company: "Company Name",
      fullName: "Contact Person",
      email: "Email",
      phone: "Phone Number",
      status: "Status",
      createdAt: "Date Added",
    });
  });

  it("leaves headers with no contact field unmapped rather than guessing", () => {
    // Each of these has a tempting near-match that would write wrong data:
    // "Service Type" is not the contact type, and a company website is not the
    // marketing landing-page URL.
    const claimed = Object.values(mapping);
    expect(claimed).not.toContain("Service Type");
    expect(claimed).not.toContain("Website URL");
    expect(claimed).not.toContain("Notes");
    expect(claimed).not.toContain("Estimated Value (ILS)");
  });

  it("never assigns one header to two columns", () => {
    const claimed = Object.values(mapping);
    expect(new Set(claimed).size).toBe(claimed.length);
  });
});

describe("autoMapColumns header tolerance", () => {
  it("ignores case, punctuation and spacing", () => {
    for (const header of ["Phone Number", "phone_number", "PHONE-NUMBER"]) {
      const mapping = autoMapColumns([header], CONTACT_COLUMNS);
      expect(mapping.phone).toBe(header);
    }
  });

  it("still maps the Hebrew labels the app itself exports", () => {
    const mapping = autoMapColumns(
      ["שם מלא", "שם העסק/החברה/ארגון", "טלפון", "מייל"],
      CONTACT_COLUMNS,
    );
    expect(mapping).toMatchObject({
      fullName: "שם מלא",
      company: "שם העסק/החברה/ארגון",
      phone: "טלפון",
      email: "מייל",
    });
  });

  it("prefers an exact match on a later column over a fuzzy one on an earlier column", () => {
    // "עיר" (city) would fuzzily swallow a header that "מיקוד" (zip) names
    // exactly if fuzzy matching ran per-column instead of in a second pass.
    const mapping = autoMapColumns(["מיקוד", "עיר"], CONTACT_COLUMNS);
    expect(mapping.zip).toBe("מיקוד");
    expect(mapping.city).toBe("עיר");
  });

  it("normalizes headers predictably", () => {
    expect(normalizeHeader("  Estimated_Value (ILS) ")).toBe(
      "estimated value ils",
    );
  });
});

describe("parseImportedDate", () => {
  it("accepts ISO, with or without a time part", () => {
    expect(parseImportedDate("2026-07-01")).toBe("2026-07-01");
    expect(parseImportedDate("2026-07-01T09:30:00Z")).toBe("2026-07-01");
  });

  it("reads ambiguous slash dates day-first, as an Israeli user writes them", () => {
    expect(parseImportedDate("03/07/2026")).toBe("2026-07-03");
    expect(parseImportedDate("3.7.2026")).toBe("2026-07-03");
    expect(parseImportedDate("03-07-26")).toBe("2026-07-03");
  });

  it("returns null for junk instead of throwing", () => {
    // One unparseable cell must not take down a 50-row import.
    expect(parseImportedDate("")).toBeNull();
    expect(parseImportedDate("not a date")).toBeNull();
    expect(parseImportedDate("45/13/2026")).toBeNull();
  });
});

describe("importedRowToContactInput", () => {
  it("keeps the original creation date instead of discarding it", () => {
    const input = importedRowToContactInput({
      fullName: "אבי כהן",
      createdAt: "01/07/2026",
    });
    expect(input?.createdAt).toBe("2026-07-01");
  });

  it("normalizes a birthday rather than passing the raw cell to the database", () => {
    const input = importedRowToContactInput({
      fullName: "אבי כהן",
      birthday: "05/03/1990",
    });
    expect(input?.birthday).toBe("1990-03-05");
  });

  it("recognises English contact types", () => {
    expect(
      importedRowToContactInput({ fullName: "A", type: "Lead" })?.type,
    ).toBe("ליד");
    expect(
      importedRowToContactInput({ fullName: "B", type: "Client" })?.type,
    ).toBe("לקוח");
  });

  it("drops an unrecognised status so the default applies", () => {
    // The export's Status column holds "Lead"/"Customer", which are not this
    // CRM's statuses. Leaving it undefined is what lets createContacts fall
    // back to a valid one instead of writing an invalid value.
    expect(
      importedRowToContactInput({ fullName: "A", status: "Customer" })?.status,
    ).toBeUndefined();
  });

  it("skips rows with nothing identifying in them", () => {
    expect(importedRowToContactInput({ status: "Lead" })).toBeNull();
    expect(importedRowToContactInput({ email: "a@b.com" })).not.toBeNull();
  });
});
