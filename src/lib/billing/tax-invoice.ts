/**
 * Sequential tax-invoice numbering for paid checkout sessions.
 *
 * Issues a monotonically increasing document number (e.g. 2026-00042) when a
 * payment completes. The PDF uses this as the official document id. This is
 * still not a full Israel Tax Authority allocation-number integration — set
 * BILLING_ITA_ALLOCATION_NUMBER when you have one — but it satisfies the
 * sequential-numbering requirement for bookkeeping.
 *
 * Server-only.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";

export type TaxInvoiceRecord = {
  number: string;
  issuedAt: string;
};

function formatInvoiceNumber(seq: number, year = new Date().getFullYear()): string {
  return `${year}-${String(seq).padStart(5, "0")}`;
}

/** Atomically allocate the next sequence value (global per deploy). */
async function nextSequence(): Promise<number> {
  const admin = tryCreateAdminClient();
  if (!admin) throw new Error("admin client unavailable");

  const { data, error } = await admin.rpc("allocate_billing_invoice_number");
  if (!error && typeof data === "number") return data;

  // Fallback when the RPC isn't migrated yet: read-modify-write (best effort).
  const { data: row } = await admin
    .from("billing_invoice_sequence")
    .select("next_number")
    .eq("id", 1)
    .maybeSingle();
  const current = Number(row?.next_number ?? 1);
  const { error: upErr } = await admin
    .from("billing_invoice_sequence")
    .update({ next_number: current + 1 })
    .eq("id", 1);
  if (upErr) throw new Error(upErr.message);
  return current;
}

/**
 * Which provider's session table a checkout id belongs to. Both share the same
 * invoice sequence — numbering must stay monotonic across providers, so this
 * selects the table rather than duplicating the sequence logic.
 */
export type CheckoutSessionTable =
  | "tranzila_checkout_sessions"
  | "payplus_checkout_sessions";

/**
 * Assign a tax-invoice number to a completed checkout session (idempotent).
 * Returns the stored record, or null when the session isn't eligible.
 */
export async function issueTaxInvoiceForSession(
  sessionId: string,
  table: CheckoutSessionTable = "tranzila_checkout_sessions",
): Promise<TaxInvoiceRecord | null> {
  const admin = tryCreateAdminClient();
  if (!admin) return null;

  const { data: existing } = await admin
    .from(table)
    .select("tax_invoice_number, tax_invoice_issued_at, status, checkout_mode")
    .eq("id", sessionId)
    .maybeSingle();

  if (!existing || existing.status !== "complete") return null;
  if (existing.checkout_mode === "update_card") return null;
  if (existing.tax_invoice_number && existing.tax_invoice_issued_at) {
    return {
      number: existing.tax_invoice_number as string,
      issuedAt: existing.tax_invoice_issued_at as string,
    };
  }

  const seq = await nextSequence();
  const issuedAt = new Date().toISOString();
  const number = formatInvoiceNumber(seq);

  const { error } = await admin
    .from(table)
    .update({ tax_invoice_number: number, tax_invoice_issued_at: issuedAt })
    .eq("id", sessionId)
    .is("tax_invoice_number", null);

  if (error) {
    // Race: another worker won — re-read.
    const { data: reread } = await admin
      .from(table)
      .select("tax_invoice_number, tax_invoice_issued_at")
      .eq("id", sessionId)
      .maybeSingle();
    if (reread?.tax_invoice_number) {
      return {
        number: reread.tax_invoice_number as string,
        issuedAt: (reread.tax_invoice_issued_at as string) ?? issuedAt,
      };
    }
    throw new Error(error.message);
  }

  return { number, issuedAt };
}

export function itaAllocationNumber(): string | null {
  const raw = process.env.BILLING_ITA_ALLOCATION_NUMBER?.trim();
  return raw || null;
}

/** Registered business id (עוסק מורשה / ח.פ). */
export function businessTaxId(): string | null {
  const raw = process.env.BILLING_BUSINESS_TAX_ID?.trim();
  return raw || null;
}

/**
 * A legally-labelled חשבונית מס requires both a registered tax id AND an
 * Israel Tax Authority allocation number (הקצאה). Without both we issue a
 * numbered receipt (קבלה) only.
 */
export function taxInvoiceCompliant(): boolean {
  return Boolean(businessTaxId() && itaAllocationNumber());
}
