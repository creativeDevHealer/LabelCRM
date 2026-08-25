/**
 * Stripe Checkout — Dev Corrections §1.4, §1.5.
 *
 * "All new subscriptions and payments should use Stripe" and "Support
 * recurring monthly subscriptions." Both are satisfied by a hosted Checkout
 * Session in `subscription` mode, which is a redirect rather than the in-page
 * iframe the Tranzila integration uses.
 *
 * Redirecting is a deliberate simplification, not a downgrade. The Tranzila
 * flow needed a modal because its hosted fields had to be embedded; Stripe
 * Checkout handles 3-D Secure, wallets, card updates and SCA on its own pages,
 * and every one of those is a case the embedded flow had to special-case.
 *
 * Server-only.
 */

import { getStripe } from "@/lib/stripe/client";
import type { tryCreateAdminClient } from "@/lib/supabase/admin";
import type { BillingPlanId } from "@/lib/db/settings-types";
import {
  billingPortalReturnUrl,
  checkoutCancelUrl,
  checkoutSuccessUrl,
  trialDays,
  type Cadence,
} from "@/lib/stripe/config";
import {
  ensureStripeCustomer,
  subscriptionLineItems,
} from "@/lib/stripe/subscription";
import { teamActiveSeats } from "@/lib/entitlements/seats";

type AdminClient = NonNullable<ReturnType<typeof tryCreateAdminClient>>;

export type CheckoutMode = "immediate" | "trial";

export type StripeCheckoutResult =
  | { ok: true; url: string; sessionId: string }
  | { ok: false; error: string };

/**
 * Open a Checkout Session for a team.
 *
 * The seat quantity is resolved from the roster HERE rather than being passed
 * in from the client: the browser has no business telling us how many people
 * to bill for.
 */
export async function createStripeCheckoutSession(
  admin: AdminClient,
  args: {
    teamId: string;
    userId: string;
    plan: BillingPlanId;
    cadence: Cadence;
    mode: CheckoutMode;
    email?: string;
    name?: string;
  },
): Promise<StripeCheckoutResult> {
  try {
    const stripe = getStripe();
    const activeSeats = await teamActiveSeats(admin, args.teamId);
    const customerId = await ensureStripeCustomer(admin, args.teamId, {
      email: args.email,
      name: args.name,
      userId: args.userId,
    });

    // Carried on both the session and the subscription it creates. The webhook
    // reads it off the subscription (the session is gone by the time later
    // lifecycle events fire), and `readSubscription` needs plan/cadence there
    // because the inline-price mode gives price ids no meaning.
    const metadata = {
      team_id: args.teamId,
      user_id: args.userId,
      plan_id: args.plan,
      cadence: args.cadence,
    };

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      line_items: subscriptionLineItems(args.plan, args.cadence, activeSeats),
      success_url: checkoutSuccessUrl(),
      cancel_url: checkoutCancelUrl(),
      // Hebrew RTL product — Checkout has a Hebrew locale, so the payment page
      // should not be the one English screen in the flow.
      locale: "he",
      allow_promotion_codes: true,
      metadata,
      subscription_data: {
        metadata,
        ...(args.mode === "trial"
          ? { trial_period_days: trialDays() }
          : {}),
      },
    });

    return session.url
      ? { ok: true, url: session.url, sessionId: session.id }
      : { ok: false, error: "לא התקבלה כתובת תשלום מ-Stripe" };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("createStripeCheckoutSession failed", message);
    return { ok: false, error: "פתיחת התשלום נכשלה. נסו שוב." };
  }
}

/**
 * The Stripe Billing Portal — card updates, invoice history, payment methods.
 *
 * Replaces three bespoke screens the Tranzila integration needed (card update
 * modal, invoice list, receipt download). Cancellation deliberately does NOT
 * go through here: §13 requires our own survey and retention offer first, so
 * the portal is configured for payment methods and invoices only, and the
 * cancel button in Settings stays ours.
 */
export async function createBillingPortalSession(
  customerId: string,
): Promise<{ url?: string; error?: string }> {
  try {
    const session = await getStripe().billingPortal.sessions.create({
      customer: customerId,
      return_url: billingPortalReturnUrl(),
      locale: "he",
    });
    return { url: session.url };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("createBillingPortalSession failed", message);
    return { error: "פתיחת אזור החיוב נכשלה. נסו שוב." };
  }
}

/**
 * Resolve a completed Checkout Session back to its subscription.
 *
 * Used by the success redirect so the customer sees their new plan
 * immediately, rather than staring at a stale paywall until the webhook lands.
 * The webhook still runs and writes the same state — see `persistSubscription`
 * on why doing it twice is safe.
 */
export async function retrieveCheckoutSubscription(sessionId: string) {
  const stripe = getStripe();
  const session = await stripe.checkout.sessions.retrieve(sessionId, {
    expand: ["subscription", "subscription.default_payment_method"],
  });
  if (session.payment_status === "unpaid" && session.status !== "complete") {
    return null;
  }
  return typeof session.subscription === "object" ? session.subscription : null;
}
