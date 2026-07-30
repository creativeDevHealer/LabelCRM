/**
 * Tranzila Hosted Fields notify (PUBLIC — no session cookie).
 *
 * Server-to-server backstop. Hosted Fields runs the charge in the browser, so
 * normally the only report is from the customer's tab. If they close it between
 * approval and our request landing, `notify_url` (passed to fields.charge())
 * lets Tranzila POST the result here so provisioning still happens.
 *
 * SECURITY: public + unsigned. We take only the transaction index; the token +
 * approval are re-read from the Reports API and vaulted from there, never the
 * body. Idempotent with the browser path via the session status.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { resolveHostedFieldsPayload } from "@/lib/tranzila/hosted";
import { applyTranzilaCheckoutResult } from "@/lib/billing/provision";
import {
  isCaptureOnlyMode,
  resolveChargeAmount,
  type Cadence,
  type CheckoutMode,
  type PaidPlanId,
} from "@/lib/tranzila/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const VERIFY_SUM_ILS = 1;
const INDEX_KEYS = ["index", "transaction_id", "TransactionID", "transaction_index"];

function findIndex(source: Record<string, unknown>): string | null {
  for (const key of INDEX_KEYS) {
    const v = source[key];
    if (v != null && String(v).length) return String(v);
  }
  const nested = source.transaction_response as Record<string, unknown> | undefined;
  if (nested) {
    for (const key of INDEX_KEYS) {
      const v = nested[key];
      if (v != null && String(v).length) return String(v);
    }
  }
  return null;
}

async function handle(request: Request) {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session")?.trim() ?? "";

  let payload: Record<string, unknown> = {};
  if (request.method === "POST") {
    const raw = await request.text();
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = Object.fromEntries(new URLSearchParams(raw));
    }
  } else {
    payload = Object.fromEntries(url.searchParams);
  }

  // Always 200 — a non-2xx makes Tranzila retry a callback we can't use.
  if (!sessionId) return new Response("OK", { status: 200 });

  const index = findIndex(payload);
  if (!index) return new Response("OK", { status: 200 });

  const admin = tryCreateAdminClient();
  if (!admin) return new Response("OK", { status: 200 });

  const { data: session } = await admin
    .from("tranzila_checkout_sessions")
    .select("plan_id, cadence, checkout_mode, status")
    .eq("id", sessionId)
    .maybeSingle();
  if (!session || session.status === "complete") return new Response("OK", { status: 200 });

  const captureOnly = isCaptureOnlyMode(session.checkout_mode as CheckoutMode);
  const planAmount = resolveChargeAmount(
    session.plan_id as PaidPlanId,
    (session.cadence as Cadence) ?? "monthly",
  );
  const expectedAmountAgorot = Math.round((captureOnly ? VERIFY_SUM_ILS : planAmount) * 100);

  const resolved = await resolveHostedFieldsPayload({ index: Number(index), expectedAmountAgorot });
  if (resolved?.approved) {
    await applyTranzilaCheckoutResult(sessionId, resolved.payload, "notify");
  }

  return new Response("OK", { status: 200 });
}

export async function POST(request: Request) {
  return handle(request);
}
export async function GET(request: Request) {
  return handle(request);
}
