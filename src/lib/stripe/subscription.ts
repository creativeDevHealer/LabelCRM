/**
 * Stripe subscription lifecycle — Dev Corrections §1.6, §10, §12, §16.
 *
 * §1.6 requires the Stripe subscription to reflect the selected plan, the
 * number of active seats, and CHANGES to that number. That maps cleanly onto a
 * two-item Stripe subscription:
 *
 *   item[0]  plan price   quantity 1
 *   item[1]  seat price   quantity = extra active users (active - 1)
 *
 * Modelling seats as their own subscription item rather than folding them into
 * a custom amount is what makes §12's "Stripe quantity/proration should
 * preferably be used for billing changes during the month" true for free:
 * activating a fourth user becomes a quantity bump, and Stripe issues the
 * prorated invoice line itself.
 *
 * The seat item is omitted entirely when a team has exactly one active user,
 * so a solo customer's invoice does not carry a "0 × ₪29" line.
 *
 * Server-only.
 */

import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe/client";
import type { tryCreateAdminClient } from "@/lib/supabase/admin";
import type { BillingPlanId } from "@/lib/db/settings-types";
import {
  SEAT_PRODUCT_NAME,
  STRIPE_CURRENCY,
  planListAmount,
  planPriceId,
  planProductName,
  seatListAmount,
  seatPriceId,
  seatProductId,
  stripeInterval,
  toMinorUnits,
  type Cadence,
} from "@/lib/stripe/config";
import { extraSeats } from "@/lib/entitlements/seats";
import { claimTrialGrant } from "@/lib/billing/team-scope";

type AdminClient = NonNullable<ReturnType<typeof tryCreateAdminClient>>;

/* ==========================================================================
 * Line items
 * ======================================================================== */

type LineItem = {
  price?: string;
  price_data?: Stripe.Checkout.SessionCreateParams.LineItem.PriceData;
  quantity: number;
};

/**
 * The plan line. Uses a configured Price when one exists, otherwise builds the
 * equivalent inline from the shared catalogue — see the two-mode note in
 * config.ts for why both paths exist.
 */
function planLineItem(plan: BillingPlanId, cadence: Cadence): LineItem {
  const priceId = planPriceId(plan, cadence);
  if (priceId) return { price: priceId, quantity: 1 };
  return {
    price_data: {
      currency: STRIPE_CURRENCY,
      product_data: { name: planProductName(plan) },
      unit_amount: toMinorUnits(planListAmount(plan, cadence)),
      recurring: { interval: stripeInterval(cadence) },
    },
    quantity: 1,
  };
}

/** The seat line, or null when the team has only the included seat. */
function seatLineItem(cadence: Cadence, activeSeats: number): LineItem | null {
  const quantity = extraSeats(activeSeats);
  if (quantity <= 0) return null;
  const priceId = seatPriceId(cadence);
  if (priceId) return { price: priceId, quantity };
  return {
    price_data: {
      currency: STRIPE_CURRENCY,
      product_data: { name: SEAT_PRODUCT_NAME },
      unit_amount: toMinorUnits(seatListAmount(cadence)),
      recurring: { interval: stripeInterval(cadence) },
    },
    quantity,
  };
}

export function subscriptionLineItems(
  plan: BillingPlanId,
  cadence: Cadence,
  activeSeats: number,
): LineItem[] {
  const seat = seatLineItem(cadence, activeSeats);
  return seat ? [planLineItem(plan, cadence), seat] : [planLineItem(plan, cadence)];
}

/* ==========================================================================
 * Customers
 * ======================================================================== */

/**
 * The Stripe Customer for a team, created on first use.
 *
 * Keyed by TEAM rather than by user because that is how subscriptions are
 * scoped here (see 20260806120000_team_scoped_billing.sql): one person owning
 * two workspaces genuinely has two billing relationships with us, and sharing
 * a customer between them would put both workspaces' invoices on one bill.
 */
export async function ensureStripeCustomer(
  admin: AdminClient,
  teamId: string,
  opts: { email?: string; name?: string; phone?: string; userId?: string },
): Promise<string> {
  const { data: existing } = await admin
    .from("billing_subscriptions")
    .select("stripe_customer_id")
    .eq("team_id", teamId)
    .maybeSingle<{ stripe_customer_id: string | null }>();

  const stripe = getStripe();

  if (existing?.stripe_customer_id) {
    await backfillCustomerContact(existing.stripe_customer_id, opts);
    return existing.stripe_customer_id;
  }

  // Dev Corrections (10) §2 — the email and phone given at onboarding travel
  // on the Customer. That is what lets the payment dialog skip both fields
  // (a session with a Customer never asks for an email), and it is where
  // Stripe sends the receipt and every later payment email.
  const customer = await stripe.customers.create({
    email: opts.email,
    name: opts.name,
    phone: opts.phone,
    // The team id is the join key for every webhook that arrives later, so it
    // travels on the customer as well as on the subscription — a Customer
    // event that carries no subscription still resolves to a workspace.
    metadata: {
      team_id: teamId,
      ...(opts.userId ? { user_id: opts.userId } : {}),
    },
  });
  return customer.id;
}

/**
 * Fill in the contact details a reused Customer is missing.
 *
 * Only gaps are filled. A Customer that already holds an email may hold it
 * because the customer changed it in the billing portal, and silently
 * reverting that would send their receipts back to an inbox they left.
 *
 * Best effort: a failure here must not block the checkout it precedes.
 */
async function backfillCustomerContact(
  customerId: string,
  opts: { email?: string; name?: string; phone?: string },
): Promise<void> {
  try {
    const stripe = getStripe();
    const customer = await stripe.customers.retrieve(customerId);
    if (customer.deleted) return;
    const patch: { email?: string; name?: string; phone?: string } = {};
    if (!customer.email && opts.email) patch.email = opts.email;
    if (!customer.name && opts.name) patch.name = opts.name;
    if (!customer.phone && opts.phone) patch.phone = opts.phone;
    if (Object.keys(patch).length > 0) {
      await stripe.customers.update(customerId, patch);
    }
  } catch (err) {
    console.error(
      "backfillCustomerContact failed",
      err instanceof Error ? err.message : String(err),
    );
  }
}

/* ==========================================================================
 * Reading a Stripe subscription
 * ======================================================================== */

/** The subset of a Stripe subscription this app stores. */
export type StripeSubscriptionState = {
  subscriptionId: string;
  customerId: string;
  planId: string;
  cadence: Cadence;
  seats: number;
  amount: number;
  accessLevel: "inactive" | "trial" | "active";
  isActive: boolean;
  trialActive: boolean;
  willRenew: boolean;
  currentPeriodEnd: string | null;
  trialEnd: string | null;
  cardLast4: string | null;
  cardBrand: string | null;
};

function isoOrNull(unixSeconds: number | null | undefined): string | null {
  return unixSeconds ? new Date(unixSeconds * 1000).toISOString() : null;
}

/**
 * Stripe status → the three access levels this app already understands.
 *
 * `past_due` and `unpaid` deliberately keep access: Stripe is still retrying
 * the card, and cutting a customer off on the first failed attempt would undo
 * the dunning grace the existing Tranzila flow gives them
 * (20260704110000_billing_dunning.sql). Access ends when Stripe gives up and
 * moves the subscription to `canceled`.
 */
function accessLevelFor(
  status: Stripe.Subscription.Status,
): { accessLevel: "inactive" | "trial" | "active"; isActive: boolean } {
  switch (status) {
    case "trialing":
      return { accessLevel: "trial", isActive: true };
    case "active":
    case "past_due":
    case "unpaid":
      return { accessLevel: "active", isActive: true };
    default:
      // canceled | incomplete | incomplete_expired | paused
      return { accessLevel: "inactive", isActive: false };
  }
}

/**
 * Tell the plan item apart from the seat add-on.
 *
 * NOT by position. Stripe does not guarantee `items.data` order, and the
 * earlier version of this took `data[0]` as the plan -- which silently reports
 * the wrong seat count, and in `syncStripeSeats` would have updated the
 * quantity on the PLAN item, whenever Stripe returned them the other way
 * round.
 *
 * Two identifications, in order of reliability:
 *   1. The configured seat Price id, when a price book is in use.
 *   2. Otherwise the cheaper unit_amount. Sound for this catalogue by
 *      construction: a seat is 29 and the cheapest plan is 79, and the same
 *      ordering holds for the yearly prices since both carry the 40% discount.
 */
function splitItems(
  sub: Stripe.Subscription,
  cadence: Cadence,
): { planItem?: Stripe.SubscriptionItem; seatItem?: Stripe.SubscriptionItem } {
  const items = sub.items?.data ?? [];
  if (items.length === 0) return {};
  if (items.length === 1) return { planItem: items[0] };

  const configuredSeatPrice = seatPriceId(cadence);
  if (configuredSeatPrice) {
    const seatItem = items.find((i) => i.price?.id === configuredSeatPrice);
    if (seatItem) {
      return { planItem: items.find((i) => i.id !== seatItem.id), seatItem };
    }
  }

  const sorted = [...items].sort(
    (a, b) => (a.price?.unit_amount ?? 0) - (b.price?.unit_amount ?? 0),
  );
  return { seatItem: sorted[0], planItem: sorted[sorted.length - 1] };
}

/**
 * Project a Stripe subscription onto our columns.
 *
 * Plan and cadence come from the subscription's own metadata rather than being
 * reverse-engineered from price ids: the inline `price_data` mode creates an
 * anonymous price per checkout, so the id tells us nothing, and metadata is
 * the only channel that works identically in both pricing modes.
 */
export function readSubscription(
  sub: Stripe.Subscription,
): StripeSubscriptionState {
  const meta = sub.metadata ?? {};
  const planId = (meta.plan_id as string) || "growth";
  const cadence: Cadence = meta.cadence === "yearly" ? "yearly" : "monthly";

  const { seatItem } = splitItems(sub, cadence);
  const extra = seatItem?.quantity ?? 0;
  const seats = Math.max(1, extra + 1);

  const { accessLevel, isActive } = accessLevelFor(sub.status);

  // `current_period_end` moved onto the item in recent API versions; read
  // whichever the pinned version supplies rather than assuming one shape.
  const periodEnd =
    (sub as unknown as { current_period_end?: number }).current_period_end ??
    sub.items?.data?.[0]?.current_period_end ??
    null;

  const card =
    typeof sub.default_payment_method === "object" &&
    sub.default_payment_method !== null
      ? (sub.default_payment_method as Stripe.PaymentMethod).card ?? null
      : null;

  return {
    subscriptionId: sub.id,
    customerId:
      typeof sub.customer === "string" ? sub.customer : sub.customer.id,
    planId,
    cadence,
    seats,
    // Stripe reports the recurring total in minor units on the upcoming
    // invoice; summing the items is the figure that matches what the customer
    // sees on the card, including the seat line.
    amount:
      (sub.items?.data ?? []).reduce(
        (sum, i) => sum + (i.price?.unit_amount ?? 0) * (i.quantity ?? 0),
        0,
      ) / 100,
    accessLevel,
    isActive,
    trialActive: sub.status === "trialing",
    // §16 — a subscription set to cancel at period end still grants access
    // until then, it just will not renew.
    willRenew: !sub.cancel_at_period_end && isActive,
    currentPeriodEnd: isoOrNull(periodEnd),
    trialEnd: isoOrNull(sub.trial_end),
    cardLast4: card?.last4 ?? null,
    cardBrand: card?.brand ?? null,
  };
}

/* ==========================================================================
 * Writing it back
 * ======================================================================== */

/**
 * Upsert a Stripe subscription's state onto the team's billing row.
 *
 * Idempotent by construction — it writes the current truth rather than
 * applying a delta — which matters because Stripe redelivers webhooks and the
 * success redirect reconciles the same session the webhook already handled.
 */
export async function persistSubscription(
  admin: AdminClient,
  teamId: string,
  userId: string,
  state: StripeSubscriptionState,
): Promise<{ error?: string }> {
  const { error } = await admin.from("billing_subscriptions").upsert(
    {
      team_id: teamId,
      purchased_by_user_id: userId,
      plan_id: state.planId,
      cadence: state.cadence,
      seats: state.seats,
      store: "stripe",
      currency: "ILS",
      product_identifier: `label.${state.planId}.${state.cadence}`,
      period_type: state.cadence === "monthly" ? "month" : "year",
      access_level: state.accessLevel,
      is_active: state.isActive,
      trial_active: state.trialActive,
      will_renew: state.willRenew,
      amount: state.amount,
      expires_at: state.currentPeriodEnd,
      trial_ends_at: state.trialEnd,
      card_last4: state.cardLast4,
      card_brand: state.cardBrand,
      stripe_customer_id: state.customerId,
      stripe_subscription_id: state.subscriptionId,
      // Stripe runs its own retry schedule, so the local dunning counter that
      // drives the Tranzila cron has no meaning here and is cleared rather
      // than left to age.
      charge_retry_count: 0,
      dunning_status: null,
      sync_source: "webhook" as const,
      sync_payload: { provider: "stripe", subscription_id: state.subscriptionId },
    },
    { onConflict: "team_id" },
  );
  if (error) return { error: error.message };

  // The trial is one per person, lifetime (see `claimTrialGrant`). The
  // Tranzila and PayPlus provisioners record it; the Stripe path never did,
  // so a Stripe trial could be cancelled and started again for another free
  // month. Recorded here because both the webhook and the success-redirect
  // reconcile pass through, and the upsert ignores duplicates, so writing it
  // twice is as safe as the subscription row above.
  if (state.trialActive && userId) {
    await claimTrialGrant(admin, userId, teamId);
  }
  return {};
}

/**
 * The Stripe Product the per-seat Price belongs to, created on first use.
 *
 * Uses a fixed, client-specified id so the "create it if missing" path is
 * idempotent: a second call retrieves the product the first one made instead
 * of littering the account with duplicates. Skipped entirely when a real price
 * book is configured via STRIPE_PRICE_SEAT_*.
 */
async function ensureSeatProduct(): Promise<string> {
  const stripe = getStripe();
  const id = seatProductId();
  try {
    const existing = await stripe.products.retrieve(id);
    return existing.id;
  } catch {
    const created = await stripe.products.create({
      id,
      name: SEAT_PRODUCT_NAME,
    });
    return created.id;
  }
}

/* ==========================================================================
 * Live subscriptions and plan changes
 * ======================================================================== */

/** Stripe statuses in which a subscription still grants access (mirrors
 *  `accessLevelFor`) — i.e. the ones a second checkout would duplicate. */
const LIVE_STATUSES: ReadonlySet<Stripe.Subscription.Status> = new Set([
  "trialing",
  "active",
  "past_due",
  "unpaid",
]);

export function isLiveSubscription(sub: Stripe.Subscription): boolean {
  return LIVE_STATUSES.has(sub.status);
}

/**
 * The customer's live subscription, asked of Stripe rather than our row.
 *
 * Our row can lag (a missed webhook, a success redirect that never ran), and
 * deciding "does this team already pay us?" from a stale row is exactly how a
 * team ended up with a Basic trial AND a Growth subscription side by side:
 * the plan change opened a second Checkout instead of changing the first.
 *
 * Prefers `preferredId` (the one our row points at) when it is live, else the
 * newest live one.
 */
export async function findLiveSubscription(
  customerId: string,
  preferredId?: string | null,
): Promise<Stripe.Subscription | null> {
  const res = await getStripe().subscriptions.list({
    customer: customerId,
    status: "all",
    limit: 20,
    expand: ["data.default_payment_method"],
  });
  const live = res.data
    .filter(isLiveSubscription)
    .sort((a, b) => b.created - a.created);
  return live.find((s) => s.id === preferredId) ?? live[0] ?? null;
}

/**
 * The Stripe Product a plan's inline Price hangs off, created on first use.
 * Same reason as `ensureSeatProduct`: `subscriptions.update` only accepts a
 * product id in `price_data`, never an inline product.
 */
async function ensurePlanProduct(plan: BillingPlanId): Promise<string> {
  const stripe = getStripe();
  const id = `label_plan_${plan}`;
  try {
    return (await stripe.products.retrieve(id)).id;
  } catch {
    return (await stripe.products.create({ id, name: planProductName(plan) }))
      .id;
  }
}

/**
 * Move a live subscription to another plan and/or cadence IN PLACE.
 *
 *   trialing → the trial keeps running on the new plan; nothing is charged
 *              now, and the first invoice at trial end is the new plan's.
 *   active   → the change applies immediately and Stripe invoices the
 *              prorated difference right away (a downgrade becomes a credit).
 *              `error_if_incomplete` means a declined card rejects the change
 *              instead of leaving the customer on a plan they did not pay for.
 *
 * Every item on a subscription must share one billing interval, so a cadence
 * change re-prices the seat item too. A pending cancellation is cleared:
 * choosing a new plan is choosing to stay.
 */
export async function changeSubscriptionPlan(
  subscriptionId: string,
  plan: BillingPlanId,
  cadence: Cadence,
): Promise<{ subscription?: Stripe.Subscription; error?: string }> {
  try {
    const stripe = getStripe();
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    const current = readSubscription(sub);
    const { planItem, seatItem } = splitItems(sub, current.cadence);
    if (!planItem) return { error: "subscription has no plan item" };

    const interval = stripeInterval(cadence);
    const planPrice = planPriceId(plan, cadence);
    const items: Stripe.SubscriptionUpdateParams.Item[] = [
      {
        id: planItem.id,
        quantity: 1,
        ...(planPrice
          ? { price: planPrice }
          : {
              price_data: {
                currency: STRIPE_CURRENCY,
                product: await ensurePlanProduct(plan),
                unit_amount: toMinorUnits(planListAmount(plan, cadence)),
                recurring: { interval },
              },
            }),
      },
    ];
    if (seatItem && current.cadence !== cadence) {
      const seatPrice = seatPriceId(cadence);
      items.push({
        id: seatItem.id,
        quantity: seatItem.quantity ?? 0,
        ...(seatPrice
          ? { price: seatPrice }
          : {
              price_data: {
                currency: STRIPE_CURRENCY,
                product: await ensureSeatProduct(),
                unit_amount: toMinorUnits(seatListAmount(cadence)),
                recurring: { interval },
              },
            }),
      });
    }

    const trialing = sub.status === "trialing";
    const updated = await stripe.subscriptions.update(subscriptionId, {
      items,
      // `readSubscription` takes plan and cadence from here, not from prices.
      metadata: { ...sub.metadata, plan_id: plan, cadence },
      cancel_at_period_end: false,
      ...(trialing
        ? { proration_behavior: "none" as const }
        : {
            proration_behavior: "always_invoice" as const,
            payment_behavior: "error_if_incomplete" as const,
          }),
      expand: ["default_payment_method"],
    });
    return { subscription: updated };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("changeSubscriptionPlan failed", subscriptionId, message);
    return { error: message };
  }
}

/* ==========================================================================
 * Seat changes (§12)
 * ======================================================================== */

/**
 * Push a new active-user count onto the live Stripe subscription.
 *
 * Three cases, because the seat item may not exist yet:
 *   extra > 0, item exists  → update the quantity (Stripe prorates).
 *   extra > 0, no item      → add the seat item.
 *   extra = 0, item exists  → delete the item, so the invoice loses the line.
 *
 * Adding seats: `proration_behavior: "create_prorations"` is §12's "Stripe
 * quantity/proration should preferably be used for billing changes during the
 * month": the customer is charged for the part of the period the new user
 * actually exists for, rather than a full month for someone added on the 28th.
 *
 * Removing seats: `"none"` (client decision, 2026-10-22 §3). The lower
 * quantity is billed from the next renewal — monthly or yearly alike — and
 * no refund or credit is issued for the current period.
 */
/** Charge the rest of the period for added seats; never credit removed ones
 *  (they drop off at the next renewal). */
export function seatProrationBehavior(
  currentQuantity: number,
  nextQuantity: number,
): "create_prorations" | "none" {
  return nextQuantity > currentQuantity ? "create_prorations" : "none";
}

export async function syncStripeSeats(
  subscriptionId: string,
  cadence: Cadence,
  activeSeats: number,
): Promise<{ error?: string }> {
  try {
    const stripe = getStripe();
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    const { seatItem } = splitItems(sub, cadence);
    const quantity = extraSeats(activeSeats);

    if (quantity <= 0) {
      if (seatItem) {
        await stripe.subscriptionItems.del(seatItem.id, {
          proration_behavior: "none",
        });
      }
      return {};
    }

    if (seatItem) {
      if (seatItem.quantity === quantity) return {};
      await stripe.subscriptionItems.update(seatItem.id, {
        quantity,
        proration_behavior: seatProrationBehavior(seatItem.quantity ?? 0, quantity),
      });
      return {};
    }

    const priceId = seatPriceId(cadence);
    await stripe.subscriptionItems.create({
      subscription: subscriptionId,
      quantity,
      proration_behavior: "create_prorations",
      ...(priceId
        ? { price: priceId }
        : {
            price_data: {
              currency: STRIPE_CURRENCY,
              // A product ID, not an inline product: this endpoint's
              // `price_data` has no `product_data` field, unlike the Checkout
              // line items above.
              product: await ensureSeatProduct(),
              unit_amount: toMinorUnits(seatListAmount(cadence)),
              recurring: { interval: stripeInterval(cadence) },
            },
          }),
    });
    return {};
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("syncStripeSeats failed", subscriptionId, message);
    return { error: message };
  }
}

/* ==========================================================================
 * Cancellation and the §15 retention offer
 * ======================================================================== */

/**
 * §13 — cancel at period end, never immediately. The customer paid for the
 * period they are in; ending access the moment they click cancel would be
 * taking money for time they do not get.
 */
export async function cancelStripeSubscription(
  subscriptionId: string,
): Promise<{ error?: string }> {
  try {
    await getStripe().subscriptions.update(subscriptionId, {
      cancel_at_period_end: true,
    });
    return {};
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("cancelStripeSubscription failed", subscriptionId, message);
    return { error: message };
  }
}

/**
 * §15/§16 — give one month free and keep the subscription running.
 *
 * Implemented by pushing the trial end out by a month rather than by issuing a
 * coupon: extending `trial_end` suppresses exactly one billing cycle and then
 * "normal billing automatically resumes afterward" with no further state for
 * us to unwind, which is precisely what §16 asks for. It also clears any
 * pending cancellation, since accepting the offer means staying.
 */
export async function grantStripeFreeMonth(
  subscriptionId: string,
): Promise<{ error?: string; resumesAt?: string }> {
  try {
    const stripe = getStripe();
    const sub = await stripe.subscriptions.retrieve(subscriptionId);

    const anchor =
      (sub as unknown as { current_period_end?: number }).current_period_end ??
      sub.items?.data?.[0]?.current_period_end ??
      Math.floor(Date.now() / 1000);

    // One month from whenever the customer's paid time currently runs out, so
    // the gift is genuinely additional rather than overlapping time they have
    // already paid for.
    const resumeAt = new Date(anchor * 1000);
    resumeAt.setMonth(resumeAt.getMonth() + 1);
    const trialEnd = Math.floor(resumeAt.getTime() / 1000);

    await stripe.subscriptions.update(subscriptionId, {
      trial_end: trialEnd,
      cancel_at_period_end: false,
      // The free month must not generate a ₪0 invoice that looks like a failed
      // charge in the customer's history.
      proration_behavior: "none",
    });
    return { resumesAt: resumeAt.toISOString() };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("grantStripeFreeMonth failed", subscriptionId, message);
    return { error: message };
  }
}

/** Undo a pending cancellation — the "resume" button in the billing tab. */
export async function resumeStripeSubscription(
  subscriptionId: string,
): Promise<{ error?: string }> {
  try {
    await getStripe().subscriptions.update(subscriptionId, {
      cancel_at_period_end: false,
    });
    return {};
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("resumeStripeSubscription failed", subscriptionId, message);
    return { error: message };
  }
}
