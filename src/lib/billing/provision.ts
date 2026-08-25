/**
 * Shared Tranzila checkout provisioning.
 *
 * Applies a checkout result payload (card token, response code, card meta)
 * to the checkout session + the user's subscription. Called from two places
 * that receive the same Tranzila field set:
 *   - the notify webhook (server-to-server; authoritative in production), and
 *   - the browser return redirect (fallback — activates the subscription
 *     immediately on return, and is the only path that works when the
 *     deploy isn't publicly reachable, e.g. localhost dev).
 *
 * Idempotent: a session already marked complete is never re-applied, so
 * whichever of notify/return lands first wins and the other is a no-op.
 *
 * Server-only.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import {
  expiresAtFor,
  extractCardMeta,
  extractTranzilaExpdate,
  extractTranzilaToken,
  isTranzilaSuccessCode,
  isTranzilaTokenCaptureSuccess,
  periodTypeFor,
  resolveProductIdentifier,
} from "@/lib/tranzila/client";
import {
  resolveChargeAmount,
  trialEndsAtFromNow,
  type Cadence,
  type PaidPlanId,
} from "@/lib/tranzila/config";
import { issueTaxInvoiceForSession } from "@/lib/billing/tax-invoice";
import { trackEvent } from "@/lib/analytics/events";
import { claimTrialGrant, personalTeamId } from "@/lib/billing/team-scope";
import {
  seatAmount,
  teamActiveSeats,
  type Cadence as SeatCadence,
} from "@/lib/entitlements/seats";
import {
  notifySubscriptionPaid,
  notifyTrialStarted,
} from "@/lib/marketing/subscribe-webhook";
import { asAttribution } from "@/lib/tracking/meta/attribution";
import { fetchUserContact } from "@/lib/tracking/meta/server";
import { emitInitialPayment, emitSubscribe, metaUser } from "@/lib/tracking/meta/events";

export type TranzilaProvisionResult =
  | { outcome: "complete" }
  | { outcome: "already_complete" }
  | { outcome: "not_approved" }
  | { outcome: "unknown_session" }
  | { outcome: "admin_unavailable" }
  // Trial checkout by someone who has already had their one lifetime trial.
  // The UI blocks this before checkout starts; reaching it here means the
  // guard was bypassed, so we refuse. Nothing was charged — a trial only
  // tokenises the card — so refusing costs the customer nothing.
  | { outcome: "trial_unavailable" }
  | { outcome: "db_error"; message: string };

export async function applyTranzilaCheckoutResult(
  sessionId: string,
  payload: Record<string, string>,
  via: "notify" | "return",
): Promise<TranzilaProvisionResult> {
  const responseCode = payload.Response ?? payload.response ?? null;
  const transactionIndex =
    payload.index?.trim() || payload.ConfirmationCode?.trim() || null;

  const admin = tryCreateAdminClient();
  if (!admin) {
    console.error(`tranzila-${via}: admin client unavailable`);
    return { outcome: "admin_unavailable" };
  }

  const { data: session, error: sessionErr } = await admin
    .from("tranzila_checkout_sessions")
    .select(
      "id, user_id, team_id, plan_id, cadence, checkout_mode, status, attribution",
    )
    .eq("id", sessionId)
    .maybeSingle();

  if (sessionErr || !session) {
    console.warn(`tranzila-${via}: unknown session`, sessionId, sessionErr?.message);
    return { outcome: "unknown_session" };
  }
  if (session.status === "complete") {
    return { outcome: "already_complete" };
  }

  const plan = session.plan_id as PaidPlanId;
  const cadence = (session.cadence as Cadence) ?? "monthly";
  const userId = session.user_id as string;
  // Subscriptions are keyed by team. Sessions opened before team-scoped
  // billing shipped have no team_id, so fall back to the buyer's personal
  // team — the same team the migration attached their existing subscription
  // to, so a checkout started before the deploy still provisions correctly.
  const teamId =
    (session.team_id as string | null) ?? (await personalTeamId(admin, userId));
  if (!teamId) {
    console.error(`tranzila-${via}: no team for session`, { sessionId, userId });
    return { outcome: "db_error", message: "no owning team for checkout" };
  }
  const mode = session.checkout_mode as string;
  const isTrial = mode === "trial";
  const isUpdateCard = mode === "update_card";
  const isCapture = isTrial || isUpdateCard;
  const attribution = asAttribution(session.attribution);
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
    console.warn(`tranzila-${via}: payment not approved`, {
      sessionId,
      responseCode,
      mode,
      hasToken: Boolean(token),
    });
    return { outcome: "not_approved" };
  }

  // Card-update: swap the saved token / card metadata only. Never touch the
  // plan, access level, or renewal date. Clears any active dunning state
  // since a fresh, working card was just captured.
  if (isUpdateCard) {
    if (!token || !expdate) {
      console.warn(`tranzila-${via}: card update missing token/expdate`, { sessionId });
      return { outcome: "not_approved" };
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
          via,
          notify: payload,
        },
      })
      .eq("team_id", teamId);
    if (error) {
      console.error(`tranzila-${via}: card update failed`, error.message);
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
  const renewalTokenMissing = !token || !expdate;

  const baseRow = {
    team_id: teamId,
    purchased_by_user_id: userId,
    plan_id: plan,
    cadence,
    seats: activeSeats,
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
      console.warn(`tranzila-${via}: trial missing token/expdate`, { sessionId });
      return { outcome: "not_approved" };
    }
    // One trial per person, claimed atomically. A second team can be created
    // freely, but it starts unpaid rather than on another free month.
    if (!(await claimTrialGrant(admin, userId, teamId))) {
      console.warn(`tranzila-${via}: trial already used`, { sessionId, userId });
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
          provider: "tranzila",
          session_id: sessionId,
          checkout_mode: "trial",
          charge_amount: chargeAmount,
          charge_scheduled_at: trialEndsAt,
          via,
          notify: payload,
          // Carried forward so the renewal cron can attribute the Purchase.
          attribution,
        },
      },
      { onConflict: "team_id" },
    );
    if (error) {
      console.error(`tranzila-${via}: trial upsert failed`, error.message);
      return { outcome: "db_error", message: error.message };
    }
    // Marketing hook (Make.com) — best-effort, never blocks provisioning.
    // The idempotency guard above (session already complete → early return)
    // means this fires exactly once per checkout.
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
    // §41 trial_started — feeds the §10 trial-to-paid conversion denominator.
    await trackEvent({
      type: "trial_started",
      userId,
      teamId,
      plan,
      objectType: "subscription",
      metadata: { cadence, amount: chargeAmount, trialEndsAt },
    });
    // Meta Subscribe — first-time (trial start). Value 0: no money taken yet;
    // the first real charge fires InitialPayment from the trial-conversion cron.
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
        provider: "tranzila",
        session_id: sessionId,
        transaction_index: transactionIndex,
        charge_amount: chargeAmount,
        renewal_token_missing: renewalTokenMissing,
        via,
        notify: payload,
        // Carried forward so the renewal cron can attribute the Purchase.
        attribution,
      },
    },
    // Subscriptions are keyed by team since 20260806120000 — `user_id` no
    // longer exists on this table (it was renamed purchased_by_user_id), so
    // the old conflict target could never match. The trial branch above was
    // already migrated; this one was missed.
    { onConflict: "team_id" },
  );
  if (error) {
    console.error(`tranzila-${via}: billing upsert failed`, error.message);
    return { outcome: "db_error", message: error.message };
  }
  if (renewalTokenMissing) {
    console.warn(`tranzila-${via}: paid without renewal token`, {
      sessionId,
      userId,
      plan,
    });
  }
  try {
    await issueTaxInvoiceForSession(sessionId);
  } catch (err) {
    console.warn(`tranzila-${via}: tax invoice issue failed`, sessionId, err);
  }
  // Marketing hook (Make.com) — best-effort; fires once per checkout via
  // the session idempotency guard above.
  await notifySubscriptionPaid({
    userId,
    plan,
    cadence,
    amount: chargeAmount,
    currency: "ILS",
    paymentType: "initial",
    transactionId: transactionIndex,
    via,
    attribution,
  });
  // §41 subscription_started — the funnel's final "הפכו למשלמים" stage (§13).
  await trackEvent({
    type: "subscription_started",
    userId,
    teamId,
    plan,
    objectType: "subscription",
    metadata: { cadence, amount: chargeAmount, currency: "ILS" },
  });
  // Meta Subscribe (first-time milestone) + InitialPayment (the actual charge).
  // Both fire here because an immediate checkout takes the money now.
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
    if (transactionIndex) {
      await emitInitialPayment({
        transactionId: transactionIndex,
        user,
        attribution,
        contentId: productIdentifier,
        value: chargeAmount,
      });
    }
  }
  return { outcome: "complete" };
}
