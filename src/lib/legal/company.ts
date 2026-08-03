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

  /** TODO: registered legal entity, e.g. "לייבל טכנולוגיות בע\"מ". */
  legalName: "Label",

  /** TODO: ח.פ / עוסק מורשה number. */
  registrationNumber: "—",

  /** TODO: registered business address. */
  address: "—",

  /** General contact + the address privacy requests should go to. */
  contactEmail: "support@uselabel.io",

  /**
   * Israeli law requires a named accessibility coordinator (רכז נגישות).
   * This is the address registered on the Negishot widget account
   * (`officer_email` in its config), so it is the one real value we have.
   * TODO: confirm with the client — a @uselabel.io address would read better
   * than a gmail one on a statutory accessibility statement.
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
