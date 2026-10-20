/**
 * Subscription lifecycle events for the Stripe flow — Meta Conversions API and
 * the client's Make.com webhook. Server-only.
 *
 * The Tranzila/PayPlus provisioners and charge crons emit both themselves;
 * Stripe provisions and renews through its webhook, so the same events are
 * emitted from there. One classification, two destinations:
 *
 *   Stripe event                      Meta              Make `event`
 *   ────────────────────────────────  ────────────────  ─────────────────────────
 *   checkout.session.completed        Subscribe         trial_started (trial only)
 *   invoice.paid, subscription_create InitialPayment    subscription_paid / initial
 *   invoice.paid, first cycle charge  InitialPayment    subscription_paid / trial_conversion
 *   invoice.paid, later cycles        Purchase          subscription_paid / renewal
 *   subscription.deleted, dunning     —                 subscription_stopped / payment_failed
 *
 * Zero-value invoices (a trial's opening invoice) and proration / manual
 * invoices are not payments in this sense and emit nothing. A user-initiated
 * cancellation already notifies Make from the cancellation flow, so only
 * Stripe giving up on a failed card is reported here.
 *
 * Meta's Subscribe event id comes from the checkout session (matching the
 * browser's `trackStripeSubscribe`); payment ids from the invoice id, which is
 * also Make's `transaction_id`. Attribution comes from the `meta_*` metadata
 * written at checkout (see `trackingMetadata`). Best-effort: the caller must
 * not fail the webhook on any of this.
 */

import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe/client";
import { fromMinorUnits } from "@/lib/stripe/config";
import { trackingFromMetadata } from "@/lib/stripe/checkout";
import { readSubscription } from "@/lib/stripe/subscription";
import {
  isCadence,
  isPaidPlan,
  resolveProductIdentifier,
} from "@/lib/tranzila/config";
import {
  notifySubscriptionPaid,
  notifySubscriptionStopped,
  notifyTrialStarted,
  type PaymentType,
} from "@/lib/marketing/subscribe-webhook";
import {
  emitInitialPayment,
  emitPurchase,
  emitSubscribe,
  metaUser,
} from "@/lib/tracking/meta/events";
import { fetchUserContact } from "@/lib/tracking/meta/server";
import { trackEvent } from "@/lib/analytics/events";
import type { MetaUserData } from "@/lib/tracking/meta/attribution";

function productFor(metadata: Record<string, string> | null | undefined): string {
  const plan = metadata?.plan_id ?? "";
  const cadence = metadata?.cadence ?? "";
  return isPaidPlan(plan) && isCadence(cadence)
    ? resolveProductIdentifier(plan, cadence)
    : "label.subscription";
}

async function metaUserFor(
  metadata: Record<string, string> | null | undefined,
  fallbackEmail: string | null,
): Promise<MetaUserData> {
  const tracking = trackingFromMetadata(metadata);
  const userId = metadata?.user_id ?? "";
  const contact = userId
    ? await fetchUserContact(userId)
    : { email: null, phone: null };
  return {
    ...metaUser(
      userId,
      { email: contact.email ?? fallbackEmail, phone: contact.phone },
      tracking.attribution,
    ),
    clientIpAddress: tracking.clientIpAddress,
    clientUserAgent: tracking.clientUserAgent,
  };
}

/** Paid, non-zero invoices of a subscription, oldest first. */
async function paidInvoices(subscriptionId: string) {
  const list = await getStripe().invoices.list({
    subscription: subscriptionId,
    status: "paid",
    limit: 100,
  });
  return list.data
    .filter((i) => i.amount_paid > 0)
    .sort((a, b) => a.created - b.created);
}

export async function emitStripeLifecycleEvents(
  event: Stripe.Event,
  sub: Stripe.Subscription,
): Promise<void> {
  const state = readSubscription(sub);
  const tracking = trackingFromMetadata(sub.metadata);
  const userId = sub.metadata?.user_id ?? "";
  const teamId = sub.metadata?.team_id ?? "";
  // Fields every Make payload carries, from the subscription itself.
  const makeBase = {
    userId,
    plan: state.planId,
    cadence: state.cadence,
    currency: "ILS",
    attribution: tracking.attribution,
    clientIpAddress: tracking.clientIpAddress,
    clientUserAgent: tracking.clientUserAgent,
  };

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.mode !== "subscription") return;

    // An immediate purchase reports its money from `invoice.paid`
    // (subscription_create) instead, so only the trial is announced here.
    if (sub.status === "trialing") {
      await notifyTrialStarted({
        ...makeBase,
        // What will be charged when the trial ends, as the Tranzila path sends.
        amount: state.amount,
        trialEndsAt: state.trialEnd,
        via: "stripe",
      });
      // Console funnel / §10 trial-to-paid denominator.
      await trackEvent({
        type: "trial_started",
        userId: userId || null,
        teamId: teamId || null,
        plan: state.planId,
        objectType: "subscription",
        metadata: { cadence: state.cadence, amount: state.amount, provider: "stripe" },
      });
    }

    await emitSubscribe({
      sessionId: session.id,
      user: await metaUserFor(
        session.metadata,
        session.customer_details?.email ?? null,
      ),
      attribution: tracking.attribution,
      productIdentifier: productFor(session.metadata),
      value: fromMinorUnits(session.amount_total ?? 0),
    });
    return;
  }

  if (event.type === "invoice.paid") {
    const invoice = event.data.object as Stripe.Invoice;
    if (!invoice.id || invoice.amount_paid <= 0) return;
    if (
      invoice.billing_reason !== "subscription_create" &&
      invoice.billing_reason !== "subscription_cycle"
    ) {
      return;
    }

    // The first non-zero charge is the initial payment. Opened with a trial,
    // that charge is the trial converting (its opening invoice was 0 and is
    // excluded above); opened without one, it is the checkout charge itself.
    const earlier = (await paidInvoices(sub.id)).filter(
      (i) => i.id !== invoice.id && i.created < invoice.created,
    );
    const isFirst = earlier.length === 0;
    const paymentType: PaymentType = !isFirst
      ? "renewal"
      : invoice.billing_reason === "subscription_create"
        ? "initial"
        : "trial_conversion";

    const value = fromMinorUnits(invoice.amount_paid);
    const productIdentifier = productFor(sub.metadata);

    await notifySubscriptionPaid({
      ...makeBase,
      amount: value,
      paymentType,
      transactionId: invoice.id,
      ...(paymentType === "initial" ? { via: "stripe" as const } : {}),
    });

    // The console's "הפכו למשלמים": the first real charge, not the checkout.
    if (isFirst) {
      await trackEvent({
        type: "subscription_started",
        userId: userId || null,
        teamId: teamId || null,
        plan: state.planId,
        objectType: "subscription",
        metadata: {
          cadence: state.cadence,
          amount: value,
          payment_type: paymentType,
          provider: "stripe",
        },
      });
    }

    const user = await metaUserFor(sub.metadata, invoice.customer_email ?? null);
    if (isFirst) {
      await emitInitialPayment({
        transactionId: invoice.id,
        user,
        attribution: tracking.attribution,
        contentId: productIdentifier,
        value,
      });
    } else {
      await emitPurchase({
        transactionId: invoice.id,
        user,
        attribution: tracking.attribution,
        productIdentifier,
        value,
      });
    }
    return;
  }

  if (event.type === "customer.subscription.deleted") {
    // Stripe ran out of retries on a failed card. Every other reason is either
    // the user cancelling (already reported by the cancellation flow when they
    // asked) or us replacing the subscription during a plan change.
    if (sub.cancellation_details?.reason !== "payment_failed") return;
    const paid = await paidInvoices(sub.id);
    await notifySubscriptionStopped({
      ...makeBase,
      amount: state.amount,
      reason: "payment_failed",
      accessUntil: null,
      // Never charged successfully → the trial's conversion is what failed.
      wasTrial: sub.trial_end != null && paid.length === 0,
    });
  }
}
