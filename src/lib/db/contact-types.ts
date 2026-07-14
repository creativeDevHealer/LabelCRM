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

export type ContactStatus =
  | "חדש"
  | "בטיפול"
  | "אבוד"
  | "פעיל"
  | "ללא הצלחה"
  | "חוסר רלוונטיות";

export const CONTACT_STATUSES: ContactStatus[] = [
  "חדש",
  "בטיפול",
  "אבוד",
  "פעיל",
  "ללא הצלחה",
  "חוסר רלוונטיות",
];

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

/** Core spreadsheet columns (Create Contact — general + system fields). */
export const CONTACT_CORE_COLUMNS = [
  { key: "fullName", label: "שם מלא" },
  { key: "company", label: "שם העסק/החברה/ארגון" },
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

/** UTM / marketing fields from Create Contact. */
export const CONTACT_UTM_COLUMNS = [
  { key: "utm_platform", label: "Platform (פלטפורמה)", field: "platform" as const },
  { key: "utm_source", label: "Source (מקור)", field: "source" as const },
  { key: "utm_medium", label: "Medium (מדיום)", field: "medium" as const },
  { key: "utm_adset", label: "Adset", field: "adset" as const },
  { key: "utm_ad", label: "Ad (קריאייטיב/פרסומת)", field: "ad" as const },
  { key: "utm_creative", label: "Creative", field: "creative" as const },
  { key: "utm_formName", label: "שם הטופס", field: "formName" as const },
  { key: "utm_leadId", label: "Lead ID", field: "leadId" as const },
  { key: "utm_landingUrl", label: "כתובת דף נחיתה / URL", field: "landingUrl" as const },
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

  const rawStatus = get("status");
  const status = CONTACT_STATUSES.includes(rawStatus as ContactStatus)
    ? (rawStatus as ContactStatus)
    : undefined;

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
    birthday: get("birthday") || null,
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
  customFields?: Record<string, CustomFieldValue>;
  extendedInfo?: ContactExtendedInfo;
  utm?: ContactUtm;
};
