/**
 * Single source of truth for the legal/company details shown across the
 * accessibility statement, terms of use and privacy policy.
 *
 * ⚠️ The values marked TODO are placeholders. They MUST be replaced with the
 * registered company details before these pages go live — a privacy policy or
 * terms document naming the wrong legal entity is worse than none at all.
 * Everything else on the pages is written against what the product actually
 * does, so only this file should need editing.
 */

export const COMPANY = {
  /** Product/brand name as shown to users. */
  brand: "Label",

  /**
   * Registered legal entity (client-provided 2026-08-03).
   * TODO: ask for the Hebrew registered name — these documents are Hebrew, and
   * an Israeli company's registration is filed in Hebrew. The English name is
   * correct but reads oddly mid-sentence in a Hebrew legal notice.
   */
  legalName: "Blaze Holdings and Technological Development Ltd.",

  /** ח.פ (client-provided 2026-08-03). */
  registrationNumber: "517379939",

  /** TODO: still outstanding. Required on the accessibility statement. */
  address: "—",

  /** General contact + where privacy requests go (client-provided). */
  contactEmail: "uselabel.io@gmail.com",

  /**
   * Israeli law requires a named accessibility coordinator (רכז נגישות).
   * Client-confirmed 2026-08-03, and matches the address registered on the
   * Negishot widget account (`officer_email` in its config).
   */
  accessibilityEmail: "uselabel.io@gmail.com",

  /** TODO: accessibility coordinator name + phone. Both are required by the
   *  accessibility regulations — an email address alone is not sufficient. */
  accessibilityContactName: "—",
  accessibilityPhone: "—",

  site: "https://www.uselabel.io",
  siteLabel: "www.uselabel.io",

  /**
   * "Last updated" per document — kept separate on purpose. A shared date
   * would silently backdate or forward-date documents that did not change,
   * and on a legal notice that date is a claim in itself.
   */
  lastUpdated: {
    accessibility: "29 ביולי 2026",
    terms: "29 ביולי 2026",
    /** Google API Services section; English mirror added for Google review. */
    privacy: "3 באוגוסט 2026",
  },

  /** Courts with exclusive jurisdiction under the terms. */
  jurisdiction: "תל אביב-יפו",
} as const;
