/**
 * Stripe webhook — Dev Corrections §1.
 *
 * The authoritative channel for subscription state. The success redirect
 * reconciles optimistically so the customer is not left staring at a paywall
 * they just paid to remove, but everything that happens AFTER checkout —
 * renewals, failed cards, cancellations taking effect, seat prorations, the
 * §15 free month ending — only ever reaches us here.
 *
 * Verification is mandatory. Without the signing secret this route refuses
 * every request rather than trusting the body: the payloads it processes
 * grant and revoke paid access, so an unsigned one is an access-control hole,
 * not a configuration inconvenience.
 */

import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe/client";
import {
  isStripeConfigured,
  isStripeWebhookConfigured,
  stripeWebhookSecret,
} from "@/lib/stripe/config";
import {
  persistSubscription,
  readSubscription,
} from "@/lib/stripe/subscription";
import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { reportError } from "@/lib/observability/report";
import { emitStripeLifecycleEvents } from "@/lib/stripe/lifecycle-events";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Events that change what a team is allowed to do. Anything else is ignored
 *  with a 200 so Stripe stops retrying it. */
const HANDLED = new Set<string>([
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
]);

function ok() {
  return new Response(JSON.stringify({ received: true }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

export async function POST(request: Request) {
  if (!isStripeConfigured() || !isStripeWebhookConfigured()) {
    // 503 rather than 200: this is a deploy that cannot process events, and
    // Stripe should keep retrying until the secret is configured rather than
    // treating them as delivered.
    return new Response("stripe not configured", { status: 503 });
  }

  const signature = request.headers.get("stripe-signature");
  if (!signature) return new Response("missing signature", { status: 400 });

  // The RAW body is what the signature covers — parsing first and
  // re-serialising would change the bytes and fail verification.
  const raw = await request.text();

  let event: Stripe.Event;
  try {
    event = await getStripe().webhooks.constructEventAsync(
      raw,
      signature,
      stripeWebhookSecret(),
    );
  } catch (err) {
    console.error(
      "stripe webhook signature verification failed",
      err instanceof Error ? err.message : String(err),
    );
    return new Response("invalid signature", { status: 400 });
  }

  if (!HANDLED.has(event.type)) return ok();

  const admin = tryCreateAdminClient();
  if (!admin) {
    // Service role is required to write billing rows (RLS blocks the anon
    // key). 500 so Stripe retries once the env is fixed.
    console.error("stripe webhook: no service-role client");
    return new Response("no admin client", { status: 500 });
  }

  try {
    const subscriptionId = subscriptionIdFor(event);
    if (!subscriptionId) return ok();

    // Always re-fetch rather than trusting the event's embedded copy. Stripe
    // delivers events out of order under retry, and an older payload would
    // otherwise overwrite newer state — a delayed `subscription.updated` could
    // resurrect a cancelled subscription. The live object is never stale.
    const stripe = getStripe();
    const sub = await stripe.subscriptions.retrieve(subscriptionId, {
      expand: ["default_payment_method"],
    });

    const state = readSubscription(sub);
    const meta = sub.metadata ?? {};
    const teamId = (meta.team_id as string) || "";
    const userId = (meta.user_id as string) || "";

    if (!teamId || !userId) {
      // A subscription with no team metadata cannot be attributed to a
      // workspace. Logged loudly rather than guessed at — writing it to the
      // wrong team would hand paid access to someone who did not pay.
      console.error(
        "stripe webhook: subscription missing team metadata",
        subscriptionId,
      );
      return ok();
    }

    // A subscription that has ENDED must not overwrite the team's current one.
    // Cancelling a duplicate (or an old subscription replaced by a new
    // checkout) fires `customer.subscription.deleted` for it; persisting that
    // would mark a paying team inactive.
    if (!state.isActive) {
      const { data: row } = await admin
        .from("billing_subscriptions")
        .select("stripe_subscription_id")
        .eq("team_id", teamId)
        .maybeSingle<{ stripe_subscription_id: string | null }>();
      if (
        row?.stripe_subscription_id &&
        row.stripe_subscription_id !== subscriptionId
      ) {
        return ok();
      }
    }

    const { error } = await persistSubscription(admin, teamId, userId, state);
    if (error) {
      console.error("stripe webhook: persist failed", subscriptionId, error);
      return new Response("persist failed", { status: 500 });
    }

    // Meta + Make.com lifecycle events (trial started, paid, stopped).
    // Marketing must never fail a billing webhook, so this is contained here
    // rather than left to the outer catch, whose 500 would make Stripe
    // redeliver.
    try {
      await emitStripeLifecycleEvents(event, sub);
    } catch (err) {
      console.warn(
        "stripe webhook: lifecycle events failed (non-fatal)",
        err instanceof Error ? err.message : String(err),
      );
    }

    return ok();
  } catch (err) {
    reportError(err, {
      where: "stripe-webhook",
      tags: { eventType: event.type },
    });
    // 500 so Stripe retries. These events are idempotent (see
    // persistSubscription), so a redelivery is always safe.
    return new Response("handler error", { status: 500 });
  }
}

/** Pull the subscription id out of whichever event shape arrived. */
function subscriptionIdFor(event: Stripe.Event): string | null {
  // The union of every Stripe object type is too wide to index directly;
  // this route only ever reads two well-known keys off it.
  const obj = event.data.object as unknown as Record<string, unknown>;

  if (event.type.startsWith("customer.subscription.")) {
    return typeof obj.id === "string" ? obj.id : null;
  }

  // checkout.session.completed and the invoice events both carry a reference
  // rather than being the subscription themselves.
  const sub = obj.subscription;
  if (typeof sub === "string") return sub;
  if (sub && typeof sub === "object" && "id" in sub) {
    return String((sub as { id: unknown }).id);
  }

  // Newer invoice payloads nest the subscription under `parent`.
  const parent = obj.parent as
    | { subscription_details?: { subscription?: string | { id?: string } } }
    | undefined;
  const nested = parent?.subscription_details?.subscription;
  if (typeof nested === "string") return nested;
  if (nested && typeof nested === "object" && nested.id) return String(nested.id);

  return null;
}
