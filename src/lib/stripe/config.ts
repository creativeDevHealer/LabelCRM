/**
 * Stripe configuration — Dev Corrections §1.
 *
 * Stripe replaces Tranzila as the payment provider. The account is being set
 * up under the US company, so this module is written to be inert until the
 * keys arrive: `isStripeConfigured()` is false without them and every entry
 * point falls back to the existing provider, which is what keeps the app
 * shippable in the meantime rather than half-migrated.
 *
 * Price resolution supports two modes, because §1 says access is coming later
 * and we should not be blocked on someone building a price book first:
 *
 *   1. Env price ids (STRIPE_PRICE_*). The production setup — real Price
 *      objects, so the Stripe dashboard's revenue reporting groups properly.
 *   2. Inline `price_data`, derived from BILLING_PLANS. Needs nothing but an
 *      API key, so the integration can be exercised end-to-end the day the
 *      account opens and swapped to (1) afterwards without a code change.
 *
 * Client-safe: no SDK import, no secret is read at module scope.
 */

import {
  BILLING_PLANS,
  type BillingPlanId,
} from "@/lib/db/settings-types";
import { SEAT_PRICE_MONTHLY } from "@/lib/entitlements/plans";

export type Cadence = "monthly" | "yearly";

/** ILS. Stripe holds amounts in the currency's minor unit — agorot here. */
export const STRIPE_CURRENCY = "ils";

export function toMinorUnits(amount: number): number {
  return Math.round(amount * 100);
}

export function fromMinorUnits(minor: number): number {
  return Math.round(minor) / 100;
}

function env(name: string): string {
  return process.env[name]?.trim() ?? "";
}

/** Whether Stripe is wired up on this deploy. */
export function isStripeConfigured(): boolean {
  return env("STRIPE_SECRET_KEY").length > 0;
}

/** Whether the webhook can verify signatures. Checked separately: a missing
 *  signing secret must fail the webhook closed rather than silently accepting
 *  unsigned requests that mutate subscriptions. */
export function isStripeWebhookConfigured(): boolean {
  return env("STRIPE_WEBHOOK_SECRET").length > 0;
}

export function stripeSecretKey(): string {
  return env("STRIPE_SECRET_KEY");
}

export function stripeWebhookSecret(): string {
  return env("STRIPE_WEBHOOK_SECRET");
}

/**
 * Which provider takes new checkouts.
 *
 * §1.4: "All new subscriptions and payments should use Stripe." So Stripe wins
 * whenever it is configured, and the Tranzila/PayPlus paths stay reachable
 * only for deploys that have not been given keys yet — and for the existing
 * subscribers whose saved tokens still live there.
 *
 * `PAYMENT_PROVIDER` forces the choice, which is what makes a staged cutover
 * possible: point staging at Stripe while production still runs Tranzila.
 */
export type PaymentProvider = "stripe" | "payplus" | "tranzila";

export function activePaymentProvider(): PaymentProvider {
  const forced = env("PAYMENT_PROVIDER").toLowerCase();
  if (forced === "stripe" || forced === "payplus" || forced === "tranzila") {
    return forced;
  }
  if (isStripeConfigured()) return "stripe";
  return env("PAYPLUS_API_KEY") ? "payplus" : "tranzila";
}

/* ==========================================================================
 * Price resolution
 * ======================================================================== */

const PLAN_PRICE_ENV: Record<BillingPlanId, Record<Cadence, string>> = {
  basic: {
    monthly: "STRIPE_PRICE_BASIC_MONTHLY",
    yearly: "STRIPE_PRICE_BASIC_YEARLY",
  },
  growth: {
    monthly: "STRIPE_PRICE_GROWTH_MONTHLY",
    yearly: "STRIPE_PRICE_GROWTH_YEARLY",
  },
  advanced: {
    monthly: "STRIPE_PRICE_ADVANCED_MONTHLY",
    yearly: "STRIPE_PRICE_ADVANCED_YEARLY",
  },
};

const SEAT_PRICE_ENV: Record<Cadence, string> = {
  monthly: "STRIPE_PRICE_SEAT_MONTHLY",
  yearly: "STRIPE_PRICE_SEAT_YEARLY",
};

/** Configured Price id for a plan, or "" to build one inline. */
export function planPriceId(plan: BillingPlanId, cadence: Cadence): string {
  return env(PLAN_PRICE_ENV[plan][cadence]);
}

/** Configured Price id for the per-seat add-on, or "" to build one inline. */
export function seatPriceId(cadence: Cadence): string {
  return env(SEAT_PRICE_ENV[cadence]);
}

export function stripeInterval(cadence: Cadence): "month" | "year" {
  return cadence === "monthly" ? "month" : "year";
}

/** Plan list price in shekels, from the shared catalogue. */
export function planListAmount(plan: BillingPlanId, cadence: Cadence): number {
  const found = BILLING_PLANS.find((p) => p.id === plan);
  if (!found) return 0;
  const raw = cadence === "monthly" ? found.priceMonthly : found.priceYearly;
  return Math.round(raw * 100) / 100;
}

/** Per-seat list price in shekels. Mirrors `seatPrice()` in entitlements/seats,
 *  which is the module the rest of the app derives seat money from; duplicated
 *  here only so this file stays client-safe. */
export function seatListAmount(cadence: Cadence): number {
  const raw =
    cadence === "monthly" ? SEAT_PRICE_MONTHLY : SEAT_PRICE_MONTHLY * 12 * 0.6;
  return Math.round(raw * 100) / 100;
}

/** Hebrew plan name, for Stripe product names and invoice descriptors. */
export function planProductName(plan: BillingPlanId): string {
  const found = BILLING_PLANS.find((p) => p.id === plan);
  return found ? `Label — ${found.name}` : `Label — ${plan}`;
}

export const SEAT_PRODUCT_NAME = "Label — משתמש פעיל נוסף";

/**
 * Product the per-seat Price hangs off.
 *
 * Needed because `subscriptionItems.create` — unlike Checkout line items —
 * accepts only a product ID in its inline `price_data`, never an inline
 * product. A fixed, client-specified id lets us create it once on first use
 * and find it again forever after, without a price book being set up first.
 */
export const SEAT_PRODUCT_FALLBACK_ID = "label_extra_seat";

export function seatProductId(): string {
  return env("STRIPE_SEAT_PRODUCT_ID") || SEAT_PRODUCT_FALLBACK_ID;
}

/* ==========================================================================
 * Return URLs
 * ======================================================================== */

export function appBaseUrl(): string {
  return (
    env("NEXT_PUBLIC_APP_URL") ||
    env("NEXT_PUBLIC_SITE_URL") ||
    "http://localhost:3000"
  ).replace(/\/+$/, "");
}

export function checkoutSuccessUrl(): string {
  // `{CHECKOUT_SESSION_ID}` is substituted by Stripe on redirect, which lets
  // the landing page reconcile immediately instead of waiting for the webhook.
  return `${appBaseUrl()}/dashboard?stripe=success&session={CHECKOUT_SESSION_ID}`;
}

/**
 * Publishable key, for Embedded Checkout (the in-dialog payment form).
 *
 * Read as a LITERAL `process.env.NEXT_PUBLIC_...` rather than through `env()`.
 * Next.js inlines NEXT_PUBLIC_ variables into the client bundle by static
 * analysis of the source text, and the dynamic `process.env[name]` lookup that
 * `env()` performs is invisible to it — through `env()` this returns "" in the
 * browser, which is exactly where it is needed.
 */
export function stripePublishableKey(): string {
  return process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim() ?? "";
}

/**
 * Whether checkout can be rendered inside our own dialog.
 *
 * Embedded Checkout mounts Stripe.js in the browser, and Stripe.js cannot load
 * without a publishable key. When it is absent we fall back to the hosted
 * redirect rather than failing the purchase: a customer who cannot pay is a
 * worse outcome than one who pays on Stripe's own page.
 */
export function isEmbeddedCheckoutAvailable(): boolean {
  return stripePublishableKey().length > 0;
}

export function checkoutCancelUrl(): string {
  return `${appBaseUrl()}/dashboard?stripe=cancelled`;
}

export function billingPortalReturnUrl(): string {
  return `${appBaseUrl()}/dashboard/settings?tab=billing`;
}

/** §1.5 — trial length, when a checkout is started in trial mode. */
export function trialDays(): number {
  const raw = Number(env("STRIPE_TRIAL_DAYS"));
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 30;
}

export function trialEnabled(): boolean {
  return env("STRIPE_TRIAL_ENABLED") === "true";
}
