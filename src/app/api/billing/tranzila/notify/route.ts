/**
 * Tranzila notify webhook.
 *
 * Tranzila POSTs here (server-to-server) after a checkout attempt. We
 * resolve the checkout session from the `?session=` param, verify the
 * result, persist the captured card token, and upsert the user's
 * subscription. Always returns 200 "OK" for handled cases so Tranzila
 * doesn't retry indefinitely.
 *
 * Public (no auth) — the unguessable session UUID is the capability.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { reportError } from "@/lib/observability/report";
import {
  expiresAtFor,
  extractCardMeta,
  extractTranzilaExpdate,
  extractTranzilaToken,
  isTranzilaSuccessCode,
  isTranzilaTokenCaptureSuccess,
  parseNotifyPayload,
  periodTypeFor,
  resolveCheckoutSessionId,
  resolveProductIdentifier,
} from "@/lib/tranzila/client";
import {
  resolveChargeAmount,
  trialEndsAtFromNow,
  type Cadence,
  type PaidPlanId,
} from "@/lib/tranzila/config";
import { issueTaxInvoiceForSession } from "@/lib/billing/tax-invoice";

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
    const responseCode = payload.Response ?? payload.response ?? null;
    const sessionId = resolveCheckoutSessionId(request, payload);
    const transactionIndex =
      payload.index?.trim() || payload.ConfirmationCode?.trim() || null;

    if (!sessionId) {
      console.warn("tranzila-notify: missing session", payload);
      return ok();
    }

    const admin = tryCreateAdminClient();
    if (!admin) {
      console.error("tranzila-notify: admin client unavailable");
      return fail();
    }

    const { data: session, error: sessionErr } = await admin
      .from("tranzila_checkout_sessions")
      .select("id, user_id, plan_id, cadence, checkout_mode, status")
      .eq("id", sessionId)
      .maybeSingle();

    if (sessionErr || !session) {
      console.warn("tranzila-notify: unknown session", sessionId, sessionErr?.message);
      return ok();
    }

    const plan = session.plan_id as PaidPlanId;
    const cadence = (session.cadence as Cadence) ?? "monthly";
    const userId = session.user_id as string;
    const mode = session.checkout_mode as string;
    const isTrial = mode === "trial";
    const isUpdateCard = mode === "update_card";
    const isCapture = isTrial || isUpdateCard;
    const token = extractTranzilaToken(payload);
    const expdate = extractTranzilaExpdate(payload);
    const cardMeta = extractCardMeta(payload);
    const succeeded = isCapture
      ? isTranzilaTokenCaptureSuccess(payload, token)
      : isTranzilaSuccessCode(responseCode);
    const trialEndsAt = trialEndsAtFromNow();

    await admin
      .from("tranzila_checkout_sessions")
      .update({
        status: succeeded ? "complete" : "failed",
        tranzila_transaction_index: transactionIndex,
        tranzila_token: token,
        tranzila_expdate: expdate,
        charge_scheduled_at: succeeded && isTrial ? trialEndsAt : null,
        raw_payload: payload,
        completed_at: succeeded ? new Date().toISOString() : null,
      })
      .eq("id", sessionId);

    if (!succeeded) {
      console.warn("tranzila-notify: payment not approved", {
        sessionId,
        responseCode,
        mode,
        hasToken: Boolean(token),
      });
      return ok();
    }

    // Card-update: swap the saved token / card metadata only. Never touch the
    // plan, access level, or renewal date. Clears any active dunning state
    // since a fresh, working card was just captured.
    if (isUpdateCard) {
      if (!token || !expdate) {
        console.warn("tranzila-notify: card update missing token/expdate", { sessionId });
        return ok();
      }
      const { error } = await admin
        .from("billing_subscriptions")
        .update({
          tranzila_token: token,
          tranzila_expdate: expdate,
          card_last4: cardMeta.last4,
          card_brand: cardMeta.brand,
          charge_retry_count: 0,
          dunning_status: null,
          sync_source: "manual",
          sync_payload: {
            provider: "tranzila",
            session_id: sessionId,
            checkout_mode: "update_card",
            notify: payload,
          },
        })
        .eq("user_id", userId);
      if (error) {
        console.error("tranzila-notify: card update failed", error.message);
        return fail();
      }
      return ok();
    }

    const chargeAmount = resolveChargeAmount(plan, cadence);
    const renewalTokenMissing = !token || !expdate;

    const baseRow = {
      user_id: userId,
      plan_id: plan,
      cadence,
      product_identifier: resolveProductIdentifier(plan, cadence),
      store: "tranzila",
      currency: "ILS",
      tranzila_token: token,
      tranzila_expdate: expdate,
      card_last4: cardMeta.last4,
      card_brand: cardMeta.brand,
      last_transaction_index: transactionIndex,
      sync_source: "webhook" as const,
    };

    if (isTrial) {
      if (renewalTokenMissing) {
        console.warn("tranzila-notify: trial missing token/expdate", { sessionId });
        return ok();
      }
      const { error } = await admin.from("billing_subscriptions").upsert(
        {
          ...baseRow,
          access_level: "trial",
          is_active: true,
          trial_active: true,
          will_renew: true,
          period_type: periodTypeFor(cadence),
          amount: chargeAmount,
          expires_at: trialEndsAt,
          trial_ends_at: trialEndsAt,
          sync_payload: {
            provider: "tranzila",
            session_id: sessionId,
            checkout_mode: "trial",
            charge_amount: chargeAmount,
            charge_scheduled_at: trialEndsAt,
            notify: payload,
          },
        },
        { onConflict: "user_id" },
      );
      if (error) {
        console.error("tranzila-notify: trial upsert failed", error.message);
        return fail();
      }
      return ok();
    }

    const { error } = await admin.from("billing_subscriptions").upsert(
      {
        ...baseRow,
        access_level: "active",
        is_active: true,
        trial_active: false,
        will_renew: !renewalTokenMissing,
        period_type: periodTypeFor(cadence),
        amount: chargeAmount,
        expires_at: expiresAtFor(cadence),
        trial_ends_at: null,
        sync_payload: {
          provider: "tranzila",
          session_id: sessionId,
          transaction_index: transactionIndex,
          charge_amount: chargeAmount,
          renewal_token_missing: renewalTokenMissing,
          notify: payload,
        },
      },
      { onConflict: "user_id" },
    );
    if (error) {
      console.error("tranzila-notify: billing upsert failed", error.message);
      return fail();
    }
    if (renewalTokenMissing) {
      console.warn("tranzila-notify: paid without renewal token", {
        sessionId,
        userId,
        plan,
      });
    }
    try {
      await issueTaxInvoiceForSession(sessionId);
    } catch (err) {
      console.warn("tranzila-notify: tax invoice issue failed", sessionId, err);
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
