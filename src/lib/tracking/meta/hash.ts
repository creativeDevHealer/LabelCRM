/**
 * Advanced-matching hashing for the Conversions API. Server-only (node:crypto).
 *
 * Meta requires PII (email, phone, external id) to be normalized then SHA-256
 * hex hashed before it leaves our server. Normalization rules per Meta's spec:
 * lowercase + trim email; strip everything but digits from phone (keep country
 * code). External id is hashed as-is after trimming.
 */

import { createHash } from "node:crypto";

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function hashEmail(email: string | null | undefined): string | null {
  const normalized = email?.trim().toLowerCase();
  return normalized ? sha256(normalized) : null;
}

export function hashPhone(phone: string | null | undefined): string | null {
  // Digits only; drop a leading 0 is NOT done here — a national number without
  // country code still hashes consistently, which is what Meta matches on.
  const digits = phone?.replace(/[^0-9]/g, "");
  return digits && digits.length > 0 ? sha256(digits) : null;
}

export function hashExternalId(id: string | null | undefined): string | null {
  const normalized = id?.trim();
  return normalized ? sha256(normalized) : null;
}
