/**
 * Tranzila notify webhook.
 *
 * Tranzila POSTs here (server-to-server) after a checkout attempt. We
 * resolve the checkout session from the `?session=` param, verify the
 * result, persist the captured card token, and upsert the user's
 * subscription (shared logic in lib/billing/provision). Always returns
 * 200 "OK" for handled cases so Tranzila doesn't retry indefinitely.
 *
 * Public (no auth) — the unguessable session UUID is the capability.
 */

import { reportError } from "@/lib/observability/report";
import {
  parseNotifyPayload,
  resolveCheckoutSessionId,
} from "@/lib/tranzila/client";
import { applyTranzilaCheckoutResult } from "@/lib/billing/provision";

export const dynamic = "force-dynamic";

function ok() {
  return new Response("OK", { status: 200 });
}
function fail() {
  return new Response("ERROR", { status: 500 });
}

async function handle(request: Request) {
  try {
    const payload = await parseNotifyPayload(request);
    const sessionId = resolveCheckoutSessionId(request, payload);

    if (!sessionId) {
      console.warn("tranzila-notify: missing session", payload);
      return ok();
    }

    const result = await applyTranzilaCheckoutResult(sessionId, payload, "notify");
    // 500 only for transient faults worth a Tranzila retry; everything the
    // retry can't fix (unknown session, declined payment) settles with 200.
    if (result.outcome === "admin_unavailable" || result.outcome === "db_error") {
      return fail();
    }
    return ok();
  } catch (error) {
    await reportError(error, { where: "tranzila-notify" });
    return fail();
  }
}

export async function POST(request: Request) {
  return handle(request);
}
export async function GET(request: Request) {
  return handle(request);
}
