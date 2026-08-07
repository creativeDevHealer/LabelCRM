import { describe, it, expect } from "vitest";
import {
  CONTACT_REQUIRED_KEYS,
  isContactRequiredKey,
  isRequiredFieldMissing,
  missingRequiredContactKeys,
  missingRequiredLabels,
} from "@/lib/db/contact-types";

describe("required-field completeness", () => {
  it("treats only the declared keys as required", () => {
    expect([...CONTACT_REQUIRED_KEYS]).toEqual(["fullName", "phone", "email"]);
    expect(isContactRequiredKey("phone")).toBe(true);
    // Company is deliberately optional — a freelancer has no employer.
    expect(isContactRequiredKey("company")).toBe(false);
    expect(isContactRequiredKey("birthday")).toBe(false);
  });

  it("never flags a column that isn't required, however empty", () => {
    expect(isRequiredFieldMissing({}, "company")).toBe(false);
    expect(isRequiredFieldMissing({}, "utm_source")).toBe(false);
  });

  it("counts whitespace-only values as missing", () => {
    // A cell holding a stray space must still read as outstanding, otherwise
    // the marker can be dismissed by typing nothing.
    expect(isRequiredFieldMissing({ phone: "   " }, "phone")).toBe(true);
    expect(isRequiredFieldMissing({ phone: "050-1234567" }, "phone")).toBe(
      false,
    );
  });

  it("handles the null/undefined a saved contact or draft row can carry", () => {
    expect(isRequiredFieldMissing({ email: null }, "email")).toBe(true);
    expect(isRequiredFieldMissing({}, "email")).toBe(true);
  });

  it("lists what is missing, in display order", () => {
    expect(
      missingRequiredContactKeys({ fullName: "אבי כהן", phone: "", email: "" }),
    ).toEqual(["phone", "email"]);
    expect(
      missingRequiredContactKeys({
        fullName: "אבי כהן",
        phone: "050-1234567",
        email: "avi@example.com",
      }),
    ).toEqual([]);
  });

  it("renders the missing list with the same Hebrew labels the table uses", () => {
    expect(missingRequiredLabels({ fullName: "אבי כהן" })).toEqual([
      "טלפון",
      "מייל",
    ]);
  });

  it("flags an imported contact that arrived without a phone", () => {
    // The common real case: a spreadsheet with names and emails only. Those
    // rows import successfully and then carry the marker until completed.
    const imported = { fullName: "שרה לוי", email: "sarah@example.com" };
    expect(missingRequiredContactKeys(imported)).toEqual(["phone"]);
  });
});
