/**
 * Meta Conversions API events for the Stripe flow. Server-only.
 *
 * The Tranzila/PayPlus provisioners emit Subscribe / InitialPayment / Purchase
 * themselves; Stripe provisions through its webhook, so the same three events
 * are emitted from there:
 *
 *   - checkout.session.completed → Subscribe (value = what was charged now,
 *     0 for a trial start). Event id from the checkout session, matching the
 *     browser's `trackStripeSubscribe`.
 *   - invoice.paid (non-zero, create/cycle) → InitialPayment for the
 *     subscription's first real charge (immediate purchase, or the trial
 *     converting), Purchase for every renewal after it. Keyed by invoice id.
 *
 * Attribution comes from the `meta_*` metadata written at checkout (see
 * `trackingMetadata`). Best-effort: callers must not fail the webhook on it,
 * and Meta collapses webhook redeliveries by event id.
 */

import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe/client";
import { fromMinorUnits } from "@/lib/stripe/config";
import { trackingFromMetadata } from "@/lib/stripe/checkout";
import {
  isCadence,
  isPaidPlan,
  resolveProductIdentifier,
} from "@/lib/tranzila/config";
import { isMetaCapiEnabled } from "@/lib/tracking/meta/config";
import {
  emitInitialPayment,
  emitPurchase,
  emitSubscribe,
  metaUser,
} from "@/lib/tracking/meta/events";
import { fetchUserContact } from "@/lib/tracking/meta/server";
import type { MetaUserData } from "@/lib/tracking/meta/attribution";

function productFor(metadata: Record<string, string> | null | undefined): string {
  const plan = metadata?.plan_id ?? "";
  const cadence = metadata?.cadence ?? "";
  return isPaidPlan(plan) && isCadence(cadence)
    ? resolveProductIdentifier(plan, cadence)
    : "label.subscription";
}

async function userFor(
  metadata: Record<string, string> | null | undefined,
  fallbackEmail: string | null,
) {
  const tracking = trackingFromMetadata(metadata);
  const userId = metadata?.user_id ?? "";
  const contact = userId
    ? await fetchUserContact(userId)
    : { email: null, phone: null };
  const user: MetaUserData = {
    ...metaUser(
      userId,
      { email: contact.email ?? fallbackEmail, phone: contact.phone },
      tracking.attribution,
    ),
    clientIpAddress: tracking.clientIpAddress,
    clientUserAgent: tracking.clientUserAgent,
  };
  return { user, attribution: tracking.attribution };
}

export async function emitStripeMetaEvents(
  event: Stripe.Event,
  sub: Stripe.Subscription,
): Promise<void> {
  if (!isMetaCapiEnabled()) return;

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.mode !== "subscription") return;
    const { user, attribution } = await userFor(
      session.metadata,
      session.customer_details?.email ?? null,
    );
    await emitSubscribe({
      sessionId: session.id,
      user,
      attribution,
      productIdentifier: productFor(session.metadata),
      value: fromMinorUnits(session.amount_total ?? 0),
    });
    return;
  }

  if (event.type === "invoice.paid") {
    const invoice = event.data.object as Stripe.Invoice;
    if (!invoice.id || invoice.amount_paid <= 0) return;
    // Proration and manual invoices are not a subscription payment in the
    // brief's sense; only the opening charge and the renewals are.
    if (
      invoice.billing_reason !== "subscription_create" &&
      invoice.billing_reason !== "subscription_cycle"
    ) {
      return;
    }

    // First non-zero paid invoice of this subscription = InitialPayment. A
    // trial's opening invoice is 0 and is skipped above, so the trial's
    // conversion charge correctly counts as the initial one.
    const paid = await getStripe().invoices.list({
      subscription: sub.id,
      status: "paid",
      limit: 100,
    });
    const isFirst = !paid.data.some(
      (i) =>
        i.id !== invoice.id &&
        i.amount_paid > 0 &&
        i.created < invoice.created,
    );

    const { user, attribution } = await userFor(
      sub.metadata,
      invoice.customer_email ?? null,
    );
    const value = fromMinorUnits(invoice.amount_paid);
    const productIdentifier = productFor(sub.metadata);

    if (isFirst) {
      await emitInitialPayment({
        transactionId: invoice.id,
        user,
        attribution,
        contentId: productIdentifier,
        value,
      });
    } else {
      await emitPurchase({
        transactionId: invoice.id,
        user,
        attribution,
        productIdentifier,
        value,
      });
    }
  }
}
