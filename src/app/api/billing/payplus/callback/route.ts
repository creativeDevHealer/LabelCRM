/**
 * PayPlus callback webhook.
 *
 * PayPlus POSTs here (server-to-server) after a checkout attempt. We verify
 * authenticity, resolve the checkout session, persist the captured card token,
 * and upsert the user's subscription (shared logic in
 * lib/billing/payplus-provision). Always returns 200 for handled cases so
 * PayPlus doesn't retry indefinitely.
 *
 * Unlike the Tranzila notify route, the session id is NOT the capability here:
 * PayPlus signs the body with HMAC-SHA256 keyed by the API secret. A request
 * carrying a valid signature is trusted; one carrying no signature is checked
 * against PayPlus directly before anything is granted; one carrying a WRONG
 * signature is rejected outright.
 */

import { reportError } from "@/lib/observability/report";
import {
  parseCallbackPayload,
  resolveCheckoutSessionId,
  verifyCallbackSignature,
  verifyTransactionBySessionId,
} from "@/lib/payplus/client";
import { applyPayplusCheckoutResult } from "@/lib/billing/payplus-provision";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function ok() {
  return new Response("OK", { status: 200 });
}
function fail() {
  return new Response("ERROR", { status: 500 });
}
function unauthorized() {
  return new Response("UNAUTHORIZED", { status: 401 });
}

async function handle(request: Request) {
  try {
    // Read the raw bytes: the HMAC must be computed over exactly what was sent,
    // not over a re-serialized object.
    const rawBody = request.method === "POST" ? await request.text() : "";
    const hashHeader = request.headers.get("hash");
    const payload = await parseCallbackPayload(rawBody, request);

    const signatureValid =
      rawBody && hashHeader ? verifyCallbackSignature(rawBody, hashHeader) : false;

    console.info("payplus-callback: received", {
      method: request.method,
      hasHashHeader: Boolean(hashHeader),
      signatureValid,
      keys: Object.keys(payload).slice(0, 40),
    });

    if (hashHeader && !signatureValid) {
      // A signature was supplied and did not match — forgery or a key
      // mismatch, never something to fall back from.
      console.error("payplus-callback: REJECTED, hash header present but invalid");
      return unauthorized();
    }

    const sessionId = resolveCheckoutSessionId(request, payload);
    if (!sessionId) {
      console.warn("payplus-callback: missing session", rawBody.slice(0, 500));
      return ok();
    }

    // No signature means the body proves nothing — anyone who learned a session
    // id could otherwise POST a fake approval. Ask PayPlus what really
    // happened before granting anything.
    if (!signatureValid) {
      const verified = await verifyTransactionBySessionId(sessionId);
      if (!verified.ok || !verified.approved) {
        console.error("payplus-callback: REJECTED, unsigned and unverifiable", {
          sessionId,
          detail: verified.detail,
        });
        return unauthorized();
      }
      console.info("payplus-callback: unsigned callback confirmed via Transactions/View", {
        sessionId,
      });
    }

    const result = await applyPayplusCheckoutResult(sessionId, payload, "callback");

    // 500 only for transient faults worth a PayPlus retry; everything a retry
    // can't fix (unknown session, declined payment) settles with 200.
    if (result.outcome === "admin_unavailable" || result.outcome === "db_error") {
      return fail();
    }
    return ok();
  } catch (error) {
    await reportError(error, { where: "payplus-callback" });
    return fail();
  }
}

export async function POST(request: Request) {
  return handle(request);
}
export async function GET(request: Request) {
  return handle(request);
}
