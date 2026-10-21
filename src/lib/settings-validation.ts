/**
 * Field validation for System Settings → General ("פרטי העסק בסיסיים").
 *
 * Shared by the form (inline errors, deciding what to send) and the server
 * action (the authority — the client can't be trusted to have validated).
 * Pure and dependency-free so it runs on both sides and in tests.
 */
import type { SystemSettingsInput } from "@/lib/db/settings-types";

export const INVALID_EMAIL_MESSAGE = "כתובת מייל לא תקינה";
export const FIX_FIELDS_MESSAGE = "נא לתקן את השדות המסומנים";

/** The General-tab fields that carry a validation rule. */
export type GeneralFieldKey =
  | "companyName"
  | "businessId"
  | "phone"
  | "email"
  | "postalCode";

export type GeneralFieldErrors = Partial<Record<GeneralFieldKey, string>>;

const LOCAL_PART = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/;
// Domain labels may be IDN (Unicode letters, e.g. Hebrew domains); the TLD
// must be at least two letters.
const DOMAIN_LABEL = /^[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?$/u;
const TLD = /^\p{L}{2,63}$/u;

/**
 * Practical email check — stricter than the old `x@y.z` regex, which let
 * through addresses like `a@b..com`, `.a@b.com` or `a@b.c`.
 */
export function isValidEmail(raw: string): boolean {
  const v = raw.trim();
  if (!v || v.length > 254) return false;
  const at = v.lastIndexOf("@");
  if (at <= 0 || at !== v.indexOf("@")) return false; // exactly one "@"
  const local = v.slice(0, at);
  const domain = v.slice(at + 1);
  if (local.length > 64 || !LOCAL_PART.test(local)) return false;
  if (local.startsWith(".") || local.endsWith(".") || local.includes(".."))
    return false;
  const labels = domain.split(".");
  if (labels.length < 2) return false;
  if (!labels.every((l) => DOMAIN_LABEL.test(l))) return false;
  return TLD.test(labels[labels.length - 1]);
}

/**
 * Errors for the fields PRESENT in `s` (undefined = not part of this save,
 * so not validated). Empty optional fields are valid; company name is
 * required.
 */
export function validateGeneralSettings(
  s: SystemSettingsInput,
): GeneralFieldErrors {
  const out: GeneralFieldErrors = {};

  if (s.companyName !== undefined) {
    const name = s.companyName.trim();
    if (!name) out.companyName = "שדה חובה";
    else if (name.length < 2) out.companyName = "שם קצר מדי";
  }

  // Israeli ח.פ / ע.מ — exactly 9 digits when present.
  if (s.businessId !== undefined) {
    const bid = s.businessId.trim();
    if (bid && !/^\d{9}$/.test(bid)) {
      out.businessId = "מספר ח.פ / ע.מ חייב להיות 9 ספרות";
    }
  }

  // Israeli phone — 9-10 digits with optional dashes / spaces, or +9725….
  if (s.phone !== undefined) {
    const digits = s.phone.replace(/[\s\-()]/g, "");
    if (digits && !/^0\d{8,9}$/.test(digits) && !/^\+9725\d{8}$/.test(digits)) {
      out.phone = "מספר טלפון לא תקין";
    }
  }

  if (s.email !== undefined) {
    const em = s.email.trim();
    if (em && !isValidEmail(em)) out.email = INVALID_EMAIL_MESSAGE;
  }

  // Israeli postal code — 5 or 7 digits when present.
  if (s.postalCode !== undefined) {
    const pc = s.postalCode.replace(/\s/g, "");
    if (pc && !/^\d{5}(\d{2})?$/.test(pc)) {
      out.postalCode = "מיקוד חייב להיות 5 או 7 ספרות";
    }
  }

  return out;
}

/**
 * Splits a draft into the part that can be saved and the per-field errors
 * for the rest. The form sends only `valid`, so one bad field (say, a typo
 * in the email) no longer throws away every other change the user made.
 */
export function splitValidSettings(s: SystemSettingsInput): {
  valid: SystemSettingsInput;
  fieldErrors: GeneralFieldErrors;
} {
  const fieldErrors = validateGeneralSettings(s);
  const valid: SystemSettingsInput = { ...s };
  for (const k of Object.keys(fieldErrors) as GeneralFieldKey[]) {
    delete valid[k];
  }
  return { valid, fieldErrors };
}
