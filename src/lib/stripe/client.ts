/**
 * Stripe SDK singleton — Dev Corrections §1.
 *
 * Server-only. `getStripe()` throws when the key is missing rather than
 * returning a half-working client: every call site already checks
 * `isStripeConfigured()` first, so reaching here without a key is a
 * programming error and should be loud.
 */

import Stripe from "stripe";
import { isStripeConfigured, stripeSecretKey } from "@/lib/stripe/config";

let cached: Stripe | null = null;

export function getStripe(): Stripe {
  if (!isStripeConfigured()) {
    throw new Error("Stripe is not configured (missing STRIPE_SECRET_KEY)");
  }
  if (!cached) {
    cached = new Stripe(stripeSecretKey(), {
      // Pinned to the version this SDK release was generated against
      // (stripe@22 / 2026-07-29.dahlia). Pinning keeps a Stripe-side upgrade
      // from changing the shape of the webhook payloads this code reads; bump
      // it deliberately after reading the changelog, never implicitly.
      apiVersion: "2026-07-29.dahlia",
      appInfo: { name: "Label CRM", url: "https://uselabel.co.il" },
      // Stripe's default is 80s, which is longer than a Vercel function will
      // live. Failing fast lets the caller show a real error instead of the
      // platform killing the request mid-charge.
      timeout: 20_000,
      maxNetworkRetries: 2,
    });
  }
  return cached;
}

/** Narrow a thrown value to a Stripe error message suitable for a user. */
export function stripeErrorMessage(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) {
    const raw = String((err as { message: unknown }).message ?? "");
    // Stripe's decline messages are customer-facing English. Ours is a Hebrew
    // RTL product, so a raw passthrough would be worse than a generic line;
    // the specific reason is in the logs and in the Stripe dashboard.
    if (raw) console.error("stripe error:", raw);
  }
  return "התשלום נכשל. נסו שוב או השתמשו בכרטיס אחר.";
}
