/**
 * Stripe Checkout — Dev Corrections §1.4, §1.5.
 *
 * "All new subscriptions and payments should use Stripe" and "Support
 * recurring monthly subscriptions." Both are satisfied by a Checkout Session
 * in `subscription` mode.
 *
 * The session is created in one of two UI modes:
 *
 *   - **embedded** (default, whenever a publishable key is configured) — the
 *     payment form renders inside a Label dialog via Stripe.js, so the
 *     customer never leaves the app. Note this is NOT an iframe of the hosted
 *     page: Stripe serves `checkout.stripe.com` with `frame-ancestors 'none'`
 *     and framing it does not work. Embedded mode is the supported route.
 *   - **hosted** — a redirect to Stripe's own page. The fallback when no
 *     publishable key is set, since Stripe.js cannot load without one.
 *
 * Either way Stripe still owns 3-D Secure, wallets, card updates and SCA —
 * every one of those was a case the old Tranzila hosted-fields modal had to
 * special-case for itself.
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
  isEmbeddedCheckoutAvailable,
  trialDays,
  type Cadence,
} from "@/lib/stripe/config";
import {
  ensureStripeCustomer,
  subscriptionLineItems,
} from "@/lib/stripe/subscription";
import { teamActiveSeats } from "@/lib/entitlements/seats";
import { asAttribution, type Attribution } from "@/lib/tracking/meta/attribution";

/** Stripe caps metadata values at 500 characters. */
const META_VALUE_MAX = 500;

/**
 * Browser attribution + request signals, flattened into `meta_*` metadata
 * keys. The webhook has no browser, so this is the only way its Subscribe /
 * InitialPayment / Purchase events can carry _fbp/_fbc, UTMs and the buyer's
 * IP/UA for Meta matching. Read back by `trackingFromMetadata`.
 */
function trackingMetadata(t: CheckoutTracking | undefined): Record<string, string> {
  if (!t) return {};
  const out: Record<string, string> = {};
  const put = (k: string, v: string | null | undefined) => {
    if (v) out[`meta_${k}`] = v.slice(0, META_VALUE_MAX);
  };
  for (const [k, v] of Object.entries(t.attribution ?? {})) {
    if (typeof v === "string") put(k, v);
  }
  put("ip", t.clientIpAddress);
  put("ua", t.clientUserAgent);
  return out;
}

export type CheckoutTracking = {
  attribution?: Attribution | null;
  clientIpAddress?: string | null;
  clientUserAgent?: string | null;
};

/** Inverse of `trackingMetadata`, for the webhook. */
export function trackingFromMetadata(
  metadata: Record<string, string> | null | undefined,
): Required<CheckoutTracking> {
  const attribution: Record<string, string> = {};
  for (const [k, v] of Object.entries(metadata ?? {})) {
    if (k.startsWith("meta_") && k !== "meta_ip" && k !== "meta_ua" && v) {
      attribution[k.slice(5)] = v;
    }
  }
  return {
    attribution: asAttribution(attribution),
    clientIpAddress: metadata?.meta_ip || null,
    clientUserAgent: metadata?.meta_ua || null,
  };
}

type AdminClient = NonNullable<ReturnType<typeof tryCreateAdminClient>>;

export type CheckoutMode = "immediate" | "trial";

export type StripeCheckoutResult =
  /** Embedded — render `clientSecret` in our own dialog via Stripe.js. */
  | { ok: true; kind: "embedded"; clientSecret: string; sessionId: string }
  /** Hosted — send the browser to `url`. The fallback when no publishable
   *  key is configured, and still what the Billing Portal uses. */
  | { ok: true; kind: "hosted"; url: string; sessionId: string }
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
    phone?: string;
    tracking?: CheckoutTracking;
  },
): Promise<StripeCheckoutResult> {
  try {
    const stripe = getStripe();
    const activeSeats = await teamActiveSeats(admin, args.teamId);
    const customerId = await ensureStripeCustomer(admin, args.teamId, {
      email: args.email,
      name: args.name,
      phone: args.phone,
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
      ...trackingMetadata(args.tracking),
    };

    // Embedded renders inside our own dialog; hosted redirects to Stripe. The
    // two are mutually exclusive in the API — embedded mode takes `return_url`
    // and REJECTS `cancel_url` (there is no page to cancel back from; closing
    // the dialog is the cancel). Hence the spread rather than a merged object.
    const embedded = isEmbeddedCheckoutAvailable();

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      line_items: subscriptionLineItems(args.plan, args.cadence, activeSeats),
      ...(embedded
        ? {
            // `elements` rather than `embedded_page`, for ONE reason: language.
            // Checkout — hosted or embedded — has no Hebrew locale at all (`he`
            // is rejected by the API). Elements does support `he`, so rendering
            // the form ourselves is the only route to a Hebrew payment screen.
            //
            // Everything else about the session is unchanged: Stripe still owns
            // the prices, the trial, the totals and the metadata, and the
            // webhook still sees the same subscription. Only the UI moves.
            //
            // Note the enum values were renamed on API version 2026-07-29.dahlia
            // (`embedded` → `embedded_page`) and Stripe types them with an
            // `OtherString` escape hatch, so a wrong value type-checks fine and
            // fails only when the session is created.
            ui_mode: "elements" as const,
            // Used when a payment method takes the customer off-site to
            // authenticate (3-D Secure, bank apps). `{CHECKOUT_SESSION_ID}` is
            // substituted by Stripe, so the existing reconciliation on
            // /dashboard works untouched.
            return_url: checkoutSuccessUrl(),
          }
        : {
            success_url: checkoutSuccessUrl(),
            cancel_url: checkoutCancelUrl(),
          }),
      // Stripe Checkout has no Hebrew locale — `he` is rejected outright and
      // the whole session fails to create. "auto" follows the customer's own
      // browser language, which is the closest we can get for an Israeli
      // customer without pinning everyone to English.
      locale: "auto",
      allow_promotion_codes: true,
      metadata,
      subscription_data: {
        metadata,
        ...(args.mode === "trial"
          ? { trial_period_days: trialDays() }
          : {}),
      },
    });

    if (embedded) {
      return session.client_secret
        ? {
            ok: true,
            kind: "embedded",
            clientSecret: session.client_secret,
            sessionId: session.id,
          }
        : { ok: false, error: "לא התקבל טופס תשלום מ-Stripe" };
    }

    return session.url
      ? { ok: true, kind: "hosted", url: session.url, sessionId: session.id }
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
      // Same as Checkout: no Hebrew locale exists, so follow the browser.
      locale: "auto",
    });
    return { url: session.url };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("createBillingPortalSession failed", message);

    // The portal refuses every request until a configuration is saved in the
    // Stripe dashboard, and says so in a message no customer can act on. It is
    // a setup gap, not a transient failure, so "try again" is actively wrong —
    // it would have them clicking forever. Named explicitly so whoever sees it
    // knows where to go.
    if (/configuration/i.test(message)) {
      return {
        error:
          "אזור החיוב אינו מוגדר עדיין ב-Stripe. יש להגדיר את Customer portal בלוח הבקרה של Stripe.",
      };
    }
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
