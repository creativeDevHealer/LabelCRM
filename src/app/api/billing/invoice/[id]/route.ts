/**
 * Download a payment receipt PDF for one checkout session (invoice).
 *
 * Owner-authenticated: the select runs through RLS on
 * `tranzila_checkout_sessions`, so a user only ever gets their own rows;
 * anyone else's id 404s. Only completed (paid) sessions produce a receipt.
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { buildInvoicePdfBytes } from "@/lib/billing/invoice-pdf";
import { issueTaxInvoiceForSession, itaAllocationNumber } from "@/lib/billing/tax-invoice";
import { BILLING_PLANS } from "@/lib/db/settings-types";

export const dynamic = "force-dynamic";

type SessionRow = {
  id: string;
  plan_id: string;
  cadence: string;
  amount_total: number | string | null;
  currency: string;
  status: string;
  tranzila_transaction_index: string | null;
  completed_at: string | null;
  created_at: string;
};

function planLabel(planId: string): string {
  return BILLING_PLANS.find((p) => p.id === planId)?.name ?? planId;
}

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const supabase = await createClient();

  const { data: claims } = await supabase.auth.getClaims();
  const email = (claims?.claims?.email as string | undefined) ?? null;

  const { data, error } = await supabase
    .from("tranzila_checkout_sessions")
    .select(
      "id, plan_id, cadence, amount_total, currency, status, tranzila_transaction_index, completed_at, created_at, tax_invoice_number",
    )
    .eq("id", id)
    .maybeSingle();

  if (error || !data) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const row = data as SessionRow & { tax_invoice_number?: string | null };
  if (row.status !== "complete") {
    return NextResponse.json(
      { error: "אין חשבונית זמינה לחיוב שלא הושלם" },
      { status: 400 },
    );
  }

  let taxNumber = row.tax_invoice_number ?? null;
  if (!taxNumber) {
    const issued = await issueTaxInvoiceForSession(row.id);
    taxNumber = issued?.number ?? null;
  }

  const bytes = await buildInvoicePdfBytes({
    invoiceId: row.id,
    taxInvoiceNumber: taxNumber,
    itaAllocationNumber: itaAllocationNumber(),
    planLabel: planLabel(row.plan_id),
    cadence: row.cadence,
    amount: row.amount_total == null ? 0 : Number(row.amount_total),
    currency: row.currency ?? "ILS",
    status: row.status,
    dateIso: row.completed_at ?? row.created_at,
    transactionIndex: row.tranzila_transaction_index,
    customerEmail: email,
  });

  return new Response(bytes as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="receipt-${row.id.slice(0, 8)}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
