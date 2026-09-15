/** Client-safe contact types (no server imports). */

/** Canonical contact-type catalog — single source of truth for the whole app. */
export const CONTACT_TYPES = [
  { value: "ליד", label: "ליד", english: "Lead" },
  { value: "לקוח", label: "לקוח", english: "Client" },
  { value: "ספק", label: "ספק", english: "Supplier" },
  { value: "קולגה", label: "שיתוף פעולה", english: "Colleague" },
  { value: "צוות", label: "חבר צוות", english: "Team Member" },
] as const;

export type ContactType = (typeof CONTACT_TYPES)[number]["value"];

/** @deprecated Use CONTACT_TYPES */
export const CONTACT_TYPE_FILTERS = CONTACT_TYPES.map((o) => ({
  tabLabel: o.label,
  formLabel: o.label,
  value: o.value,
}));

export function contactTypeLabel(type: ContactType | string): string {
  const match = CONTACT_TYPES.find((o) => o.value === type);
  return match?.label ?? type;
}

export function isContactType(value: string): value is ContactType {
  return CONTACT_TYPES.some((o) => o.value === value);
}

export type ContactExtendedInfo = {
  city: string;
  street: string;
  zip: string;
  fax: string;
  bankName: string;
  bankBranch: string;
  bankAccount: string;
};

export const EMPTY_EXTENDED: ContactExtendedInfo = {
  city: "",
  street: "",
  zip: "",
  fax: "",
  bankName: "",
  bankBranch: "",
  bankAccount: "",
};

/**
 * A contact's status — the NAME of one of the team's configured statuses
 * (lib/db/contact-statuses). Spec 8 §10: statuses are dynamic, so this is a
 * plain string; there is no fixed list to offer or validate against on the
 * client. Load the team's list (useContactStatuses / listContactStatuses).
 */
export type ContactStatus = string;

export type CustomFieldValue = string | number | null;

export type ContactUtm = {
  platform: string;
  source: string;
  medium: string;
  adset: string;
  ad: string;
  creative: string;
  formName: string;
  leadId: string;
  landingUrl: string;
};

export const EMPTY_UTM: ContactUtm = {
  platform: "",
  source: "",
  medium: "",
  adset: "",
  ad: "",
  creative: "",
  formName: "",
  leadId: "",
  landingUrl: "",
};

/**
 * Where a contact entered the CRM.
 *
 * Client request (2026-08-11): "every contact created in our system should have
 * UTM automatically". Previously only Facebook leads carried any attribution
 * and even those were blank (see buildLeadUtm) — everything else stored `{}`,
 * so the UTM columns were empty for the majority of the database and could not
 * answer "where do our contacts actually come from?".
 */
export type ContactOrigin =
  | "manual"
  | "import"
  | "api"
  | "ai"
  | "facebook"
  | "webhook"
  /** QA 31/08 §24 — created from a WhatsApp conversation. */
  | "whatsapp";

/**
 * Baseline attribution per origin. Values are deliberately English and stable:
 * they sit alongside campaign names that Meta supplies in whatever language the
 * advertiser used, and they are filtered/grouped on, so they must not change
 * with the UI locale.
 */
const ORIGIN_UTM: Record<ContactOrigin, Partial<ContactUtm>> = {
  manual: { platform: "Manual", medium: "manual" },
  import: { platform: "Import", source: "Excel", medium: "import" },
  api: { platform: "API", medium: "api" },
  ai: { platform: "Label AI", medium: "assistant" },
  facebook: { platform: "Facebook" },
  webhook: { platform: "Landing Page", medium: "webhook" },
  whatsapp: { platform: "WhatsApp", source: "Inbox", medium: "whatsapp" },
};

/**
 * The UTM block to store for a newly created contact.
 *
 * Anything the caller actually supplied wins — an Excel sheet can carry real
 * UTM columns, and the Facebook processor builds a full block from the Graph
 * response. The origin defaults only fill what is left blank, so this can be
 * applied unconditionally on every create path without overwriting better data.
 *
 * Always returns every key. `contacts.utm` is a jsonb column the UI reads field
 * by field; a partial object (the lead webhook used to write just `{source}`)
 * leaves the rest `undefined` rather than empty.
 */
export function resolveContactUtm(
  origin: ContactOrigin,
  provided?: Partial<ContactUtm> | null,
): ContactUtm {
  const out: ContactUtm = { ...EMPTY_UTM, ...ORIGIN_UTM[origin] };
  if (provided) {
    for (const key of Object.keys(EMPTY_UTM) as (keyof ContactUtm)[]) {
      const value = provided[key];
      if (typeof value === "string" && value.trim()) out[key] = value.trim();
    }
  }
  return out;
}

/** Core spreadsheet columns (Create Contact — general + system fields). */
export const CONTACT_CORE_COLUMNS = [
  { key: "fullName", label: "שם מלא" },
  // Spec 8 §11 — was "שם העסק/החברה/ארגון"; the old spellings stay import
  // aliases (CONTACT_IMPORT_ALIASES.company) so earlier exports still map.
  { key: "company", label: "שם העסק" },
  { key: "phone", label: "טלפון" },
  { key: "email", label: "מייל" },
  { key: "type", label: "סוג איש קשר" },
  { key: "status", label: "סטטוס" },
  { key: "linkedProcesses", label: "פרויקטים מקושרים" },
  { key: "createdAt", label: "תאריך יצירה" },
] as const;

/** Address + bank fields from Create Contact. */
export const CONTACT_EXTENDED_COLUMNS = [
  { key: "city", label: "עיר / ישוב", field: "city" as const },
  { key: "street", label: "כתובת (רחוב ומספר)", field: "street" as const },
  { key: "zip", label: "מיקוד", field: "zip" as const },
  { key: "fax", label: "פקס", field: "fax" as const },
  { key: "bankName", label: "בנק", field: "bankName" as const },
  { key: "bankBranch", label: "סניף", field: "bankBranch" as const },
  { key: "bankAccount", label: "חשבון בנק", field: "bankAccount" as const },
] as const;

/** UTM / marketing fields from Create Contact.
 *  Spec 8 §8 — Hebrew only. The labels used to read "Platform (פלטפורמה)",
 *  "Adset", "Lead ID"…; those spellings live on as import aliases below. */
export const CONTACT_UTM_COLUMNS = [
  { key: "utm_platform", label: "פלטפורמה", field: "platform" as const },
  { key: "utm_source", label: "מקור", field: "source" as const },
  { key: "utm_medium", label: "מדיום", field: "medium" as const },
  { key: "utm_adset", label: "קבוצת מודעות", field: "adset" as const },
  { key: "utm_ad", label: "מודעה", field: "ad" as const },
  { key: "utm_creative", label: "קריאייטיב", field: "creative" as const },
  { key: "utm_formName", label: "שם הטופס", field: "formName" as const },
  { key: "utm_leadId", label: "מזהה ליד", field: "leadId" as const },
  { key: "utm_landingUrl", label: "כתובת דף נחיתה", field: "landingUrl" as const },
] as const;

export const CONTACT_FORM_FIELD_COLUMNS = [
  ...CONTACT_EXTENDED_COLUMNS,
  ...CONTACT_UTM_COLUMNS,
] as const;

export const CONTACT_BIRTHDAY_COLUMN = {
  key: "birthday",
  label: "תאריך יום הולדת",
} as const;

export const CONTACT_FORM_FIELD_KEYS = CONTACT_FORM_FIELD_COLUMNS.map(
  (c) => c.key,
);

export const CONTACT_DEFAULT_COLUMN_ORDER: string[] = [
  ...CONTACT_CORE_COLUMNS.map((c) => c.key),
  ...CONTACT_FORM_FIELD_COLUMNS.map((c) => c.key),
  CONTACT_BIRTHDAY_COLUMN.key,
];

export const CONTACT_TABLE_COLUMN_LABELS: Record<string, string> = {
  ...Object.fromEntries(CONTACT_CORE_COLUMNS.map((c) => [c.key, c.label])),
  ...Object.fromEntries(CONTACT_EXTENDED_COLUMNS.map((c) => [c.key, c.label])),
  ...Object.fromEntries(CONTACT_UTM_COLUMNS.map((c) => [c.key, c.label])),
  [CONTACT_BIRTHDAY_COLUMN.key]: CONTACT_BIRTHDAY_COLUMN.label,
};

/**
 * Header spellings the importer recognises per contact column.
 *
 * Auto-mapping previously compared only against the Hebrew label and the
 * internal key, so a CRM export with English headers matched on nothing but
 * the two columns whose English name happens to equal our key (`email`,
 * `status`) — every other field had to be mapped by hand, fifteen dropdowns
 * deep. These are matched exactly after normalisation (case, punctuation and
 * spacing are ignored), so `Phone Number`, `phone_number` and `PHONE NUMBER`
 * all land on `phone`.
 *
 * Deliberately NOT aliased, because a wrong guess writes bad data into a real
 * field and is worse than leaving the dropdown blank:
 *   - "website"        → the only URL field we own is the marketing landing
 *                        page, which is not a company's website.
 *   - "service type"   → resembles `type` (ליד/לקוח) but means the service the
 *                        customer wants, which this CRM has no field for.
 *   - "notes", "value" → no contact field exists; they need a custom field.
 */
export const CONTACT_IMPORT_ALIASES: Record<string, readonly string[]> = {
  fullName: [
    "name", "full name", "contact", "contact name", "contact person",
    "customer name", "client name", "first name",
    "שם", "שם איש קשר", "איש קשר", "שם הלקוח", "שם פרטי",
  ],
  company: [
    "company", "company name", "business", "business name", "organization",
    "organisation", "account", "account name",
    "חברה", "שם חברה", "עסק", "ארגון",
    // Earlier labels of this field (Spec 8 §11).
    "שם העסק/החברה/ארגון", "שם העסק/החברה", "שם העסק / חברה",
  ],
  phone: [
    "phone", "phone number", "telephone", "tel", "mobile", "mobile number",
    "cell", "cellphone", "contact number", "whatsapp",
    "טלפון", "מספר טלפון", "נייד", "טלפון נייד", "פלאפון",
  ],
  email: [
    "email", "e mail", "mail", "email address", "contact email",
    "אימייל", "דואר אלקטרוני", "דוא ל", "כתובת מייל",
  ],
  type: [
    "type", "contact type", "record type", "category",
    "סוג", "סוג לקוח", "קטגוריה",
  ],
  status: [
    "status", "stage", "lead status", "contact status", "pipeline stage",
    "מצב", "שלב", "סטטוס ליד",
  ],
  createdAt: [
    "date added", "date created", "created", "created at", "created date",
    "signup date", "registration date", "added on", "date",
    "תאריך", "תאריך הוספה", "תאריך רישום", "נוצר ב",
  ],
  birthday: [
    "birthday", "birth date", "date of birth", "dob",
    "יום הולדת", "תאריך לידה",
  ],
  city: ["city", "town", "עיר", "ישוב", "יישוב"],
  street: ["street", "address", "street address", "address line", "כתובת", "רחוב"],
  zip: ["zip", "zip code", "postal code", "postcode", "מיקוד"],
  fax: ["fax", "fax number", "פקס"],
  // Marketing fields. The "English (עברית)" spellings are the labels these
  // fields carried before Spec 8 §8 made them Hebrew-only; keeping them here
  // lets a file exported before the rename map itself. "Ad (קריאייטיב/פרסומת)"
  // in particular must land on `utm_ad`, not on the new "קריאייטיב" label.
  utm_source: ["source", "lead source", "utm source", "מקור ליד", "Source (מקור)"],
  utm_medium: ["medium", "utm medium", "Medium (מדיום)"],
  utm_platform: ["platform", "utm platform", "Platform (פלטפורמה)"],
  utm_adset: ["adset", "ad set", "adset name", "ad set name"],
  utm_ad: ["ad", "ad name", "Ad (קריאייטיב/פרסומת)"],
  utm_creative: ["creative", "creative name"],
  utm_landingUrl: [
    "landing page", "landing url", "landing page url", "utm url",
    "כתובת דף נחיתה / URL",
  ],
  utm_leadId: ["lead id", "external id"],
  utm_formName: ["form", "form name"],
};

/** Attach the alias list to a column so `autoMapColumns` can use it. */
export function withContactImportAliases<T extends { key: string }>(
  column: T,
): T & { aliases?: readonly string[] } {
  const aliases = CONTACT_IMPORT_ALIASES[column.key];
  return aliases ? { ...column, aliases } : column;
}

/**
 * Parse a spreadsheet date cell into an ISO date string, or null.
 *
 * Spreadsheets hand us whatever the author's locale produced. Day-first is
 * assumed for ambiguous slash/dot formats because this is an Israeli product —
 * 03/07/2026 is the 3rd of July, not the 7th of March. Anything unrecognisable
 * returns null rather than throwing, so one bad cell cannot fail a 50-row
 * import.
 */
export function parseImportedDate(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;

  // Already ISO (possibly with a time component) — take the date part.
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  // Day-first with any common separator, 2- or 4-digit year.
  const dmy = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})$/.exec(value);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    let year = Number(dmy[3]);
    if (year < 100) year += year < 70 ? 2000 : 1900;
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      const pad = (n: number) => String(n).padStart(2, "0");
      return `${year}-${pad(month)}-${pad(day)}`;
    }
  }

  // Last resort — textual forms like "12 March 2026".
  const parsed = Date.parse(value);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return null;
}

const TOP_LEVEL_COLUMN_KEYS = new Set([
  "fullName",
  "company",
  "phone",
  "email",
  "status",
  "linkedProcesses",
]);

/** Columns included in the contacts table search box (text only). */
export const CONTACT_TEXT_SEARCH_COLUMN_KEYS = [
  "fullName",
  "company",
  "phone",
  "email",
  ...CONTACT_EXTENDED_COLUMNS.map((c) => c.key),
  ...CONTACT_UTM_COLUMNS.map((c) => c.key),
] as const;

/** Every contact field the free-search box scans (case-insensitive). */
const CONTACT_SEARCH_COLUMN_KEYS = [
  "fullName",
  "company",
  "phone",
  "email",
  "type",
  "status",
  "linkedProcesses",
  "createdAt",
  "birthday",
  ...CONTACT_EXTENDED_COLUMNS.map((c) => c.key),
  ...CONTACT_UTM_COLUMNS.map((c) => c.key),
] as const;

export function contactMatchesTextSearch(
  contact: Contact,
  query: string,
  customFields: { id: string; type: string }[] = [],
  formatDate?: (iso: string | null) => string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  for (const key of CONTACT_SEARCH_COLUMN_KEYS) {
    if (contactColumnValue(contact, key, formatDate).toLowerCase().includes(q))
      return true;
  }
  for (const cf of customFields) {
    const v = contact.customFields?.[cf.id];
    if (v != null && String(v).toLowerCase().includes(q)) return true;
  }
  return false;
}

/**
 * Map a spreadsheet row (keyed by contact column `key`, as produced by the
 * import dialog's column mapping) into a `ContactInput`. Returns null for
 * rows that carry no identifying value (empty name + phone + email + company)
 * so importers can silently skip blank lines.
 *
 * Client-safe (pure) — reused by both the Excel import dialog and the
 * onboarding migration step.
 */
export function importedRowToContactInput(
  row: Record<string, string>,
  customFields: { id: string }[] = [],
): ContactInput | null {
  const get = (k: string) => (row[k] ?? "").trim();

  const fullName = get("fullName");
  const company = get("company");
  const phone = get("phone");
  const email = get("email");
  if (!fullName && !phone && !email && !company) return null;

  const rawType = get("type");
  const typeMatch = CONTACT_TYPES.find(
    (t) =>
      t.value === rawType ||
      t.label === rawType ||
      t.english.toLowerCase() === rawType.toLowerCase(),
  );
  const type: ContactType = typeMatch?.value ?? "ליד";

  // Kept as written (trimmed). Only the server knows the team's statuses, so
  // `createContacts` settles it there: a case/spacing-insensitive match is
  // stored in the team's spelling, anything unknown gets the new-lead status
  // and is counted in the import summary (Spec 8 §10). Blank → undefined.
  const status: ContactStatus | undefined = get("status") || undefined;

  const extendedInfo: ContactExtendedInfo = { ...EMPTY_EXTENDED };
  for (const col of CONTACT_EXTENDED_COLUMNS) {
    const v = get(col.key);
    if (v) extendedInfo[col.field] = v;
  }

  const utm: ContactUtm = { ...EMPTY_UTM };
  for (const col of CONTACT_UTM_COLUMNS) {
    const v = get(col.key);
    if (v) utm[col.field] = v;
  }

  const customFieldValues: Record<string, CustomFieldValue> = {};
  for (const cf of customFields) {
    const v = get(cf.id);
    if (v) customFieldValues[cf.id] = v;
  }

  return {
    fullName,
    company,
    type,
    email,
    phone,
    status,
    linkedProcesses: get("linkedProcesses") || undefined,
    // Both dates go through the tolerant parser. The raw cell used to be
    // forwarded verbatim, so any non-ISO spelling reached Postgres as a bad
    // `date` literal and failed the whole batch insert.
    birthday: parseImportedDate(get("birthday")),
    // Honoured on import so "date added" from the previous CRM survives the
    // migration; the column was offered in the mapping UI and then discarded.
    createdAt: parseImportedDate(get("createdAt")),
    extendedInfo,
    utm,
    customFields: customFieldValues,
  };
}

export function contactColumnValue(
  contact: Contact,
  key: string,
  formatDate?: (iso: string | null) => string,
): string {
  if (key === "type") return contactTypeLabel(contact.type);
  if (key === "createdAt" && formatDate) return formatDate(contact.createdAt);
  if (key === "birthday" && formatDate) return formatDate(contact.birthday);
  if (TOP_LEVEL_COLUMN_KEYS.has(key)) {
    return String(contact[key as keyof Contact] ?? "");
  }
  const ext = CONTACT_EXTENDED_COLUMNS.find((c) => c.key === key);
  if (ext) return contact.extendedInfo[ext.field] ?? "";
  const utmCol = CONTACT_UTM_COLUMNS.find((c) => c.key === key);
  if (utmCol) return contact.utm[utmCol.field] ?? "";
  const cv = contact.customFields?.[key];
  return cv === null || cv === undefined ? "" : String(cv);
}

export type Contact = {
  id: string;
  fullName: string;
  company: string;
  type: ContactType;
  email: string;
  phone: string;
  status: ContactStatus;
  linkedProcesses: string;
  hasWhatsapp: boolean;
  birthday: string | null;
  customFields: Record<string, CustomFieldValue>;
  extendedInfo: ContactExtendedInfo;
  utm: ContactUtm;
  createdAt: string;
};

export type ContactInput = {
  fullName: string;
  company: string;
  type: ContactType;
  email: string;
  phone: string;
  status?: ContactStatus;
  linkedProcesses?: string;
  hasWhatsapp?: boolean;
  birthday?: string | null;
  /** Import-only: preserves the original creation date when migrating from
   *  another CRM. Omitted/null on normal creation, where the database clock
   *  is the right answer. Not editable afterwards — see ContactEditPatch. */
  createdAt?: string | null;
  customFields?: Record<string, CustomFieldValue>;
  extendedInfo?: ContactExtendedInfo;
  utm?: ContactUtm;
};

/**
 * Fields an edit may change. `createdAt` is excluded because it is only ever
 * set at import time — a patch carrying it would also let a null widen
 * `Contact.createdAt` when the UI merges the patch optimistically.
 */
export type ContactEditPatch = Partial<Omit<ContactInput, "createdAt">>;

/**
 * Fields a complete contact is expected to carry.
 *
 * These were previously spelled out only inside the create dialog's markup, so
 * nothing else in the app could agree with it. Now the dialog, the table's
 * per-cell warning and the contact card all read this list, and a contact that
 * arrived incomplete — from an import, a lead webhook, or fast inline typing —
 * is flagged the same way wherever it is shown.
 *
 * Deliberately advisory rather than enforced: the CRM's job is to capture a
 * lead the moment it exists, and refusing a record because a phone number is
 * missing loses more than it protects. The indication is what closes the gap.
 */
export const CONTACT_REQUIRED_KEYS = ["fullName", "phone", "email"] as const;

export type ContactRequiredKey = (typeof CONTACT_REQUIRED_KEYS)[number];

/** Narrow shape so this works for a saved Contact, a ContactInput, or the
 *  half-typed draft row in the table. */
export type ContactCompletenessSource = Partial<
  Record<ContactRequiredKey, string | null | undefined>
>;

export function isContactRequiredKey(key: string): key is ContactRequiredKey {
  return (CONTACT_REQUIRED_KEYS as readonly string[]).includes(key);
}

/** True when `key` is required and this contact has not filled it in. */
export function isRequiredFieldMissing(
  source: ContactCompletenessSource,
  key: string,
): boolean {
  if (!isContactRequiredKey(key)) return false;
  return (source[key] ?? "").trim() === "";
}

/** Every required field this contact is still missing, in display order. */
export function missingRequiredContactKeys(
  source: ContactCompletenessSource,
): ContactRequiredKey[] {
  return CONTACT_REQUIRED_KEYS.filter((k) => isRequiredFieldMissing(source, k));
}

/** Hebrew "מייל, טלפון" list for a summary message. */
export function missingRequiredLabels(
  source: ContactCompletenessSource,
): string[] {
  return missingRequiredContactKeys(source).map(
    (k) => CONTACT_TABLE_COLUMN_LABELS[k] ?? k,
  );
}
