/**
 * Shared PayPlus checkout provisioning.
 *
 * Applies a checkout result payload (card token, approval status, card meta)
 * to the checkout session + the user's subscription. Called from two places
 * that receive the same PayPlus field set:
 *   - the callback webhook (server-to-server; authoritative in production), and
 *   - the browser return redirect (fallback — activates the subscription
 *     immediately on return, and is the only path that works when the deploy
 *     isn't publicly reachable, e.g. localhost dev).
 *
 * Idempotent: a session already marked complete is never re-applied, so
 * whichever of callback/return lands first wins and the other is a no-op.
 *
 * Mirrors lib/billing/provision.ts (Tranzila), which stays in place to service
 * existing Tranzila subscribers.
 *
 * Server-only.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import {
  describeApproval,
  extractCardMeta,
  extractPayplusCustomerUid,
  extractPayplusToken,
  extractTransactionUid,
  isTokenCaptureSuccess,
  type CallbackPayload,
} from "@/lib/payplus/client";
import {
  expiresAtFor,
  periodTypeFor,
  resolveChargeAmount,
  resolveProductIdentifier,
  trialEndsAtFromNow,
  type Cadence,
  type PaidPlanId,
} from "@/lib/payplus/config";
import { issueTaxInvoiceForSession } from "@/lib/billing/tax-invoice";
import { claimTrialGrant, personalTeamId } from "@/lib/billing/team-scope";
import {
  seatAmount,
  teamActiveSeats,
  type Cadence as SeatCadence,
} from "@/lib/entitlements/seats";
import { trackEvent } from "@/lib/analytics/events";
import {
  notifySubscriptionPaid,
  notifyTrialStarted,
} from "@/lib/marketing/subscribe-webhook";
import { asAttribution } from "@/lib/tracking/meta/attribution";
import { fetchUserContact } from "@/lib/tracking/meta/server";
import { emitInitialPayment, emitSubscribe, metaUser } from "@/lib/tracking/meta/events";

export type PayplusProvisionResult =
  | { outcome: "complete" }
  | { outcome: "already_complete" }
  | { outcome: "not_approved" }
  | { outcome: "unknown_session" }
  | { outcome: "admin_unavailable" }
  // See TranzilaProvisionResult — one lifetime trial per person, refused here
  // if the pre-checkout guard was bypassed. Nothing was charged.
  | { outcome: "trial_unavailable" }
  | { outcome: "db_error"; message: string };

export async function applyPayplusCheckoutResult(
  sessionId: string,
  payload: CallbackPayload,
  via: "callback" | "return",
): Promise<PayplusProvisionResult> {
  const admin = tryCreateAdminClient();
  if (!admin) {
    console.error(`payplus-${via}: admin client unavailable`);
    return { outcome: "admin_unavailable" };
  }

  const { data: session, error: sessionErr } = await admin
    .from("payplus_checkout_sessions")
    .select(
      "id, user_id, team_id, plan_id, cadence, checkout_mode, status, amount_total, attribution",
    )
    .eq("id", sessionId)
    .maybeSingle();

  if (sessionErr || !session) {
    console.warn(`payplus-${via}: unknown session`, sessionId, sessionErr?.message);
    return { outcome: "unknown_session" };
  }
  if (session.status === "complete") {
    return { outcome: "already_complete" };
  }

  const plan = session.plan_id as PaidPlanId;
  const cadence = (session.cadence as Cadence) ?? "monthly";
  const userId = session.user_id as string;
  // Subscriptions are keyed by team; sessions opened before team-scoped
  // billing shipped carry no team_id, so fall back to the buyer's personal
  // team — where the migration put their existing subscription.
  const teamId =
    (session.team_id as string | null) ?? (await personalTeamId(admin, userId));
  if (!teamId) {
    console.error(`payplus-${via}: no team for session`, { sessionId, userId });
    return { outcome: "db_error", message: "no owning team for checkout" };
  }
  const mode = session.checkout_mode as string;
  const isTrial = mode === "trial";
  const isUpdateCard = mode === "update_card";
  const isCapture = isTrial || isUpdateCard;

  const attribution = asAttribution(session.attribution);
  const token = extractPayplusToken(payload);
  const customerUid = extractPayplusCustomerUid(payload);
  const transactionUid = extractTransactionUid(payload);
  const cardMeta = extractCardMeta(payload);
  const approval = describeApproval(payload);

  const succeeded = isCapture
    ? isTokenCaptureSuccess(payload, token)
    : approval.approved;

  const trialEndsAt = trialEndsAtFromNow();

  await admin
    .from("payplus_checkout_sessions")
    .update({
      status: succeeded ? "complete" : "failed",
      payplus_transaction_uid: transactionUid,
      payplus_token: token,
      payplus_customer_uid: customerUid,
      charge_scheduled_at: succeeded && isTrial ? trialEndsAt : null,
      raw_payload: payload as Record<string, unknown>,
      completed_at: succeeded ? new Date().toISOString() : null,
    })
    .eq("id", sessionId);

  if (!succeeded) {
    // Log what we actually saw, not just that we said no — a field-name or
    // type mismatch is otherwise indistinguishable from a genuine decline.
    console.warn(`payplus-${via}: payment not approved`, {
      sessionId,
      mode,
      statusCode: approval.statusCode,
      status: approval.status,
      hasToken: Boolean(token),
    });
    return { outcome: "not_approved" };
  }

  // Renewals charge the saved token, and PayPlus rejects use_token without a
  // customer_uid — so both must be present for the subscription to be
  // renewable at all.
  const renewalTokenMissing = !token || !customerUid;

  // Card-update: swap the saved token / card metadata only. Never touch the
  // plan, access level, or renewal date. Clears any active dunning state since
  // a fresh, working card was just captured.
  if (isUpdateCard) {
    if (renewalTokenMissing) {
      console.warn(`payplus-${via}: card update missing token/customer_uid`, {
        sessionId,
      });
      return { outcome: "not_approved" };
    }
    const { error } = await admin
      .from("billing_subscriptions")
      .update({
        store: "payplus",
        payplus_token: token,
        payplus_customer_uid: customerUid,
        card_last4: cardMeta.last4,
        card_brand: cardMeta.brand,
        charge_retry_count: 0,
        dunning_status: null,
        sync_source: "manual",
        sync_payload: {
          provider: "payplus",
          session_id: sessionId,
          checkout_mode: "update_card",
          via,
          callback: payload,
        },
      })
      .eq("team_id", teamId);
    if (error) {
      console.error(`payplus-${via}: card update failed`, error.message);
      return { outcome: "db_error", message: error.message };
    }
    return { outcome: "complete" };
  }

  // §12 — the seat count is fixed at checkout from the roster as it stands
  // right now, and stored on the subscription. Later roster changes move it
  // via syncSeatQuantity(), which is also what decides a proration is due.
  const activeSeats = await teamActiveSeats(admin, teamId);
  const chargeAmount =
    Math.round(
      (resolveChargeAmount(plan, cadence) +
        seatAmount(activeSeats, cadence as SeatCadence)) * 100,
    ) / 100;

  const baseRow = {
    team_id: teamId,
    purchased_by_user_id: userId,
    plan_id: plan,
    cadence,
    seats: activeSeats,
    product_identifier: resolveProductIdentifier(plan, cadence),
    store: "payplus",
    currency: "ILS",
    payplus_token: token,
    payplus_customer_uid: customerUid,
    card_last4: cardMeta.last4,
    card_brand: cardMeta.brand,
    last_transaction_index: transactionUid,
    sync_source: "webhook" as const,
  };

  if (isTrial) {
    if (renewalTokenMissing) {
      console.warn(`payplus-${via}: trial missing token/customer_uid`, { sessionId });
      return { outcome: "not_approved" };
    }
    // One trial per person, claimed atomically — a second team starts unpaid
    // rather than on another free month.
    if (!(await claimTrialGrant(admin, userId, teamId))) {
      console.warn(`payplus-${via}: trial already used`, { sessionId, userId });
      return { outcome: "trial_unavailable" };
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
          provider: "payplus",
          session_id: sessionId,
          checkout_mode: "trial",
          charge_amount: chargeAmount,
          charge_scheduled_at: trialEndsAt,
          via,
          callback: payload,
          attribution,
        },
      },
      // Team-keyed since 20260806120000 — see the note in provision.ts.
      { onConflict: "team_id" },
    );
    if (error) {
      console.error(`payplus-${via}: trial upsert failed`, error.message);
      return { outcome: "db_error", message: error.message };
    }
    await notifyTrialStarted({
      userId,
      plan,
      cadence,
      amount: chargeAmount,
      currency: "ILS",
      trialEndsAt,
      via,
      attribution,
    });
    await trackEvent({
      type: "trial_started",
      userId,
      teamId,
      plan,
      objectType: "subscription",
      metadata: { cadence, amount: chargeAmount, trialEndsAt },
    });
    // Meta Subscribe — first-time (trial start); value 0 (no charge yet).
    await emitSubscribe({
      sessionId,
      user: metaUser(userId, await fetchUserContact(userId), attribution),
      attribution,
      productIdentifier: resolveProductIdentifier(plan, cadence),
      value: 0,
    });
    return { outcome: "complete" };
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
        provider: "payplus",
        session_id: sessionId,
        transaction_uid: transactionUid,
        charge_amount: chargeAmount,
        renewal_token_missing: renewalTokenMissing,
        via,
        callback: payload,
        attribution,
      },
    },
    { onConflict: "team_id" },
  );
  if (error) {
    console.error(`payplus-${via}: billing upsert failed`, error.message);
    return { outcome: "db_error", message: error.message };
  }
  if (renewalTokenMissing) {
    console.warn(`payplus-${via}: paid without renewal token`, {
      sessionId,
      userId,
      plan,
    });
  }
  try {
    await issueTaxInvoiceForSession(sessionId, "payplus_checkout_sessions");
  } catch (err) {
    console.warn(`payplus-${via}: tax invoice issue failed`, sessionId, err);
  }
  await notifySubscriptionPaid({
    userId,
    plan,
    cadence,
    amount: chargeAmount,
    currency: "ILS",
    paymentType: "initial",
    transactionId: transactionUid,
    via,
    attribution,
  });
  await trackEvent({
    type: "subscription_started",
    userId,
    teamId,
    plan,
    objectType: "subscription",
    metadata: { cadence, amount: chargeAmount, currency: "ILS" },
  });
  // Meta Subscribe (first-time milestone) + InitialPayment (the actual charge).
  {
    const user = metaUser(userId, await fetchUserContact(userId), attribution);
    const productIdentifier = resolveProductIdentifier(plan, cadence);
    await emitSubscribe({
      sessionId,
      user,
      attribution,
      productIdentifier,
      value: chargeAmount,
    });
    if (transactionUid) {
      await emitInitialPayment({
        transactionId: transactionUid,
        user,
        attribution,
        contentId: productIdentifier,
        value: chargeAmount,
      });
    }
  }
  return { outcome: "complete" };
}
