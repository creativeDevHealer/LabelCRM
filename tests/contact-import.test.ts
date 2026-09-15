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
      ["שם מלא", "שם העסק", "טלפון", "מייל"],
      CONTACT_COLUMNS,
    );
    expect(mapping).toMatchObject({
      fullName: "שם מלא",
      company: "שם העסק",
      phone: "טלפון",
      email: "מייל",
    });
  });

  it("maps the company label that older exports used", () => {
    // Spec 8 §11 renamed "שם העסק/החברה/ארגון" to "שם העסק"; files exported
    // before the rename must keep landing on the same field.
    for (const header of [
      "שם העסק/החברה/ארגון",
      "שם העסק / החברה",
      "שם העסק / חברה",
    ]) {
      expect(autoMapColumns([header], CONTACT_COLUMNS).company).toBe(header);
    }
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

  it("passes the written status through for the server to settle", () => {
    // Statuses are per-team (Spec 8 §10), so only the server can tell whether
    // "Customer" is one of them. createContacts matches it (ignoring case and
    // spacing) or swaps it for the new-lead status and counts it — dropping it
    // here would make that count impossible and the rewrite silent.
    expect(
      importedRowToContactInput({ fullName: "A", status: "  Customer " })
        ?.status,
    ).toBe("Customer");
    expect(
      importedRowToContactInput({ fullName: "A", status: "   " })?.status,
    ).toBeUndefined();
  });

  it("skips rows with nothing identifying in them", () => {
    expect(importedRowToContactInput({ status: "Lead" })).toBeNull();
    expect(importedRowToContactInput({ email: "a@b.com" })).not.toBeNull();
  });
});

describe("marketing (UTM) labels — Spec 8 §8", () => {
  it("are Hebrew only", () => {
    for (const c of CONTACT_UTM_COLUMNS) {
      expect(c.label).not.toMatch(/[A-Za-z()]/);
    }
  });

  it("still maps a file exported with the old English + Hebrew labels", () => {
    const oldHeaders = {
      utm_platform: "Platform (פלטפורמה)",
      utm_source: "Source (מקור)",
      utm_medium: "Medium (מדיום)",
      utm_adset: "Adset",
      utm_ad: "Ad (קריאייטיב/פרסומת)",
      utm_creative: "Creative",
      utm_leadId: "Lead ID",
      utm_landingUrl: "כתובת דף נחיתה / URL",
    };
    const mapping = autoMapColumns(Object.values(oldHeaders), CONTACT_COLUMNS);
    expect(mapping).toMatchObject(oldHeaders);
  });

  it("maps the current Hebrew labels onto their own fields", () => {
    const mapping = autoMapColumns(
      CONTACT_UTM_COLUMNS.map((c) => c.label),
      CONTACT_COLUMNS,
    );
    for (const c of CONTACT_UTM_COLUMNS) {
      expect(mapping[c.key]).toBe(c.label);
    }
  });

  it("never files the old Ad header under the new creative field", () => {
    // "Ad (קריאייטיב/פרסומת)" contains the new creative label "קריאייטיב".
    // With the Ad column already claimed by another header, the fuzzy pass
    // must leave it unmapped rather than write ad names into creative.
    const mapping = autoMapColumns(
      ["Ad", "Ad (קריאייטיב/פרסומת)"],
      CONTACT_COLUMNS,
    );
    expect(mapping.utm_ad).toBe("Ad");
    expect(mapping.utm_creative).toBeUndefined();
  });

  it("does not let a short generic header be swallowed by a longer label", () => {
    // "מזהה ליד" contains "מזהה" and "ליד"; neither means the lead id.
    for (const header of ["מזהה", "ID", "ליד"]) {
      expect(autoMapColumns([header], CONTACT_COLUMNS).utm_leadId).toBeUndefined();
    }
  });
});
