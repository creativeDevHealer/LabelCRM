import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { stripePublishableKey } from "@/lib/stripe/config";

/**
 * The one Stripe.js instance the browser uses, shared by every payment dialog.
 *
 * `loadStripe` must be called OUTSIDE a component: calling it during render
 * yields a new promise on every pass, and each one loads a fresh Stripe.
 *
 * The locale is fixed to `he` rather than `auto` because the app is
 * Hebrew-only; `auto` would hand an English-browser user in Israel an English
 * payment form inside an otherwise Hebrew screen. It is also why the dialogs
 * use `ui_mode: "elements"` at all — Checkout itself has no Hebrew locale.
 *
 * `developerTools.assistant` is off: in test mode Stripe.js otherwise floats
 * its own "stripe" debug pill over the page, which reads as part of our UI.
 *
 * Returns null when no publishable key is configured.
 */
let stripePromise: Promise<Stripe | null> | null = null;

export function getStripeJs(): Promise<Stripe | null> | null {
  const key = stripePublishableKey();
  if (!key) return null;
  stripePromise ??= loadStripe(key, {
    locale: "he",
    developerTools: { assistant: { enabled: false } },
  });
  return stripePromise;
}
