"use server";

/**
 * Tranzila billing server actions (called from client components).
 *
 * Auth is via the Supabase session cookie (same-origin). Checkout sessions
 * are written with the service-role admin client so we don't need an insert
 * RLS policy; the webhook + cron mutate subscriptions the same way.
 */

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { createClient } from "@/lib/supabase/server";
import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { notifySubscriptionStopped } from "@/lib/marketing/subscribe-webhook";
import { trackEvent } from "@/lib/analytics/events";
import { requestSignals, sendMetaCapiEvent } from "@/lib/tracking/meta/capi";
import { fetchUserContact } from "@/lib/tracking/meta/server";
import {
  ContentType,
  eventId,
  META_CURRENCY,
  MetaEvent,
} from "@/lib/tracking/meta/constants";
import { asAttribution, type Attribution } from "@/lib/tracking/meta/attribution";
import {
  buildTranzilaCheckout,
  buildTranzilaNotifyUrl,
  isTranzilaConfigured,
  type TranzilaCheckoutTarget,
} from "@/lib/tranzila/client";
import {
  isCadence,
  isPaidPlan,
  resolveChargeAmount,
  resolveProductIdentifier,
  resolveSiteUrl,
  type Cadence,
  type CheckoutMode,
  type PaidPlanId,
} from "@/lib/tranzila/config";
import { resolveCheckoutModeForUser } from "@/lib/billing/checkout-mode";
import {
  getCurrentSubscription,
  listBillingInvoices,
  resolveBillingTeam,
  trialAvailable,
  type BillingInvoice,
  type BillingSubscription,
} from "@/lib/db/billing";
import {
  activePaymentProvider,
  isStripeConfigured,
  type PaymentProvider,
} from "@/lib/stripe/config";
import {
  currentActiveSeats,
  seatBreakdown,
  type Cadence as SeatCadence,
  type SeatBreakdown,
} from "@/lib/entitlements/seats";
import {
  entitlementsSnapshot,
  type EntitlementsSnapshot,
} from "@/lib/entitlements/snapshot";

export type BillingOverview = {
  subscription: BillingSubscription | null;
  invoices: BillingInvoice[];
  tranzilaConfigured: boolean;
  /** Whether this person still has their one lifetime trial. Drives the CTA
   *  copy: without it the upgrade dialog offers "30 days free" to someone the
   *  server will charge immediately. */
  canStartTrial: boolean;
  /** Dev Corrections §1 — which provider takes a checkout started right now.
   *  The billing tab and the paywall branch on this rather than on a build
   *  flag, so the Tranzila → Stripe cutover is a server-side switch. */
  provider: PaymentProvider;
  /** Dev Corrections §12 — the plan/seat split behind `subscription.amount`,
   *  so the price on screen can be explained rather than just stated. */
  seats: SeatBreakdown;
};

export async function getBillingOverviewAction(): Promise<BillingOverview> {
  const [subscription, invoices, canStartTrial, activeSeats] =
    await Promise.all([
      getCurrentSubscription(),
      listBillingInvoices(),
      trialAvailable(),
      currentActiveSeats(),
    ]);
  const cadence: SeatCadence =
    subscription?.cadence === "yearly" ? "yearly" : "monthly";
  return {
    subscription,
    invoices,
    // Stripe carries its own configured check; this flag stays specific to the
    // legacy provider so the "not configured" warning it drives does not fire
    // on a deploy that has moved to Stripe.
    tranzilaConfigured: isTranzilaConfigured() || isStripeConfigured(),
    canStartTrial,
    provider: activePaymentProvider(),
    seats: seatBreakdown(subscription?.planId ?? "basic", cadence, activeSeats),
  };
}

export type CheckoutActionResult =
  | {
      ok: true;
      sessionId: string;
      iframeUrl: string;
      formFields: Record<string, string>;
      useIframeSrc: boolean;
      checkoutTarget: TranzilaCheckoutTarget;
      mode: CheckoutMode;
      /** Amount charged today (0 for trial/card-update). */
      amount: number;
      /** Full list price of the package, regardless of trial — for tracking value. */
      price: number;
      plan: PaidPlanId;
      cadence: Cadence;
    }
  | { ok: false; error: string };

async function currentUser(): Promise<{ id: string; email: string | null } | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  return { id: data.user.id, email: data.user.email ?? null };
}

export async function createTranzilaCheckoutAction(input: {
  plan: PaidPlanId;
  cadence: Cadence;
  mode?: CheckoutMode;
  redirectPath?: string;
  /** Browser-captured Meta/UTM attribution to persist for later CAPI events. */
  tracking?: Attribution;
}): Promise<CheckoutActionResult> {
  if (!isPaidPlan(input.plan) || !isCadence(input.cadence)) {
    return { ok: false, error: "מסלול או מחזור חיוב לא נתמך." };
  }
  if (!isTranzilaConfigured()) {
    return {
      ok: false,
      error: "מערכת התשלומים אינה מוגדרת (חסר TRANZILA_TERMINAL_NAME).",
    };
  }

  const user = await currentUser();
  if (!user) return { ok: false, error: "יש להתחבר לפני רכישת מנוי." };

  const admin = tryCreateAdminClient();
  if (!admin) {
    return { ok: false, error: "שירות התשלומים אינו זמין כרגע." };
  }

  // One trial per person, however many teams they create. A forced trial for
  // someone who has none left is refused; an env-defaulted one is downgraded
  // to a straight purchase rather than dead-ending them.
  const resolvedMode = await resolveCheckoutModeForUser(input.mode);
  if (!resolvedMode.ok) return { ok: false, error: resolvedMode.error };
  const mode = resolvedMode.mode;
  const amount = resolveChargeAmount(input.plan, input.cadence);
  const isTrial = mode === "trial";
  const redirectPath = input.redirectPath ?? "/dashboard/settings";

  // Subscriptions belong to a team, so a checkout has to name one — and only
  // the owner may buy for it.
  const target = await resolveBillingTeam();
  if ("error" in target) return { ok: false, error: target.error };

  const { data: session, error: insertErr } = await admin
    .from("tranzila_checkout_sessions")
    .insert({
      user_id: user.id,
      team_id: target.teamId,
      plan_id: input.plan,
      cadence: input.cadence,
      checkout_mode: mode,
      status: "pending",
      amount_total: isTrial ? 0 : amount,
      currency: "ILS",
      // Persisted so payment-confirmation (Subscribe/InitialPayment) and later
      // renewal (Purchase) CAPI events can attach the same UTM/fb context.
      attribution: input.tracking ?? null,
    })
    .select("id")
    .single();

  if (insertErr || !session) {
    return {
      ok: false,
      error: insertErr?.message ?? "יצירת עסקת תשלום נכשלה.",
    };
  }

  const sessionId = session.id as string;

  // Meta InitiateCheckout (SDK + Server, brief guideline #2). Best-effort and
  // deduplicated against the browser event via a session-derived event id. Not
  // fired for card-update captures (no purchase intent).
  if (mode !== "update_card") {
    const contact = await fetchUserContact(user.id);
    const sig = requestSignals(await headers());
    await sendMetaCapiEvent({
      eventName: MetaEvent.InitiateCheckout,
      eventId: eventId.initiateCheckout(sessionId),
      actionSource: "website",
      eventSourceUrl: input.tracking?.event_source_url ?? null,
      user: {
        email: contact.email ?? user.email,
        phone: contact.phone,
        externalId: user.id,
        clientIpAddress: sig.clientIpAddress,
        clientUserAgent: sig.clientUserAgent,
      },
      attribution: input.tracking ?? null,
      customData: {
        content_type: ContentType.subscription,
        content_ids: [resolveProductIdentifier(input.plan, input.cadence)],
        value: amount,
        currency: META_CURRENCY,
      },
    });
  }
  const site = resolveSiteUrl();
  const returnUrlBase = `${site}/api/billing/tranzila/return`;
  const notifyUrl = buildTranzilaNotifyUrl(
    `${site}/api/billing/tranzila/notify`,
    sessionId,
  );

  try {
    const checkout = buildTranzilaCheckout({
      plan: input.plan,
      cadence: input.cadence,
      mode,
      amount,
      sessionId,
      userEmail: user.email,
      returnUrlBase,
      redirectPath,
      notifyUrl,
    });

    return {
      ok: true,
      sessionId,
      iframeUrl: checkout.iframeUrl,
      formFields: checkout.formFields,
      useIframeSrc: checkout.useIframeSrc,
      checkoutTarget: checkout.checkoutTarget,
      mode,
      amount: isTrial ? 0 : amount,
      price: amount,
      plan: input.plan,
      cadence: input.cadence,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "בניית תשלום נכשלה.",
    };
  }
}

/**
 * Start a card-update checkout: captures a fresh Tranzila token (sum=0) and,
 * on the notify webhook, replaces the saved token / card metadata WITHOUT
 * touching plan, access level, or renewal date. Requires an existing
 * subscription (there's nothing to update otherwise).
 */
export async function createCardUpdateCheckoutAction(input?: {
  redirectPath?: string;
}): Promise<CheckoutActionResult> {
  if (!isTranzilaConfigured()) {
    return {
      ok: false,
      error: "מערכת התשלומים אינה מוגדרת (חסר TRANZILA_TERMINAL_NAME).",
    };
  }
  const user = await currentUser();
  if (!user) return { ok: false, error: "יש להתחבר לפני עדכון כרטיס." };

  const subscription = await getCurrentSubscription();
  if (!subscription) {
    return { ok: false, error: "אין מנוי פעיל לעדכון אמצעי תשלום." };
  }
  const plan = subscription.planId;
  const cadence = subscription.cadence;
  if (!isPaidPlan(plan) || !isCadence(cadence)) {
    return { ok: false, error: "פרטי המנוי אינם תקינים לעדכון כרטיס." };
  }

  const admin = tryCreateAdminClient();
  if (!admin) return { ok: false, error: "שירות התשלומים אינו זמין כרגע." };

  const mode: CheckoutMode = "update_card";
  // `flow=card` lets the settings page show the right success copy on the
  // full-page redirect path (the iframe/postMessage path already knows the mode).
  const redirectPath =
    input?.redirectPath ?? "/dashboard/settings?tab=billing&flow=card";

  const target = await resolveBillingTeam();
  if ("error" in target) return { ok: false, error: target.error };

  const { data: session, error: insertErr } = await admin
    .from("tranzila_checkout_sessions")
    .insert({
      user_id: user.id,
      team_id: target.teamId,
      plan_id: plan,
      cadence,
      checkout_mode: mode,
      status: "pending",
      amount_total: 0,
      currency: "ILS",
    })
    .select("id")
    .single();

  if (insertErr || !session) {
    return { ok: false, error: insertErr?.message ?? "יצירת עדכון כרטיס נכשלה." };
  }

  const sessionId = session.id as string;
  const site = resolveSiteUrl();
  const returnUrlBase = `${site}/api/billing/tranzila/return`;
  const notifyUrl = buildTranzilaNotifyUrl(
    `${site}/api/billing/tranzila/notify`,
    sessionId,
  );

  try {
    const checkout = buildTranzilaCheckout({
      plan,
      cadence,
      mode,
      amount: 0,
      sessionId,
      userEmail: user.email,
      returnUrlBase,
      redirectPath,
      notifyUrl,
    });
    return {
      ok: true,
      sessionId,
      iframeUrl: checkout.iframeUrl,
      formFields: checkout.formFields,
      useIframeSrc: checkout.useIframeSrc,
      checkoutTarget: checkout.checkoutTarget,
      mode,
      amount: 0,
      price: 0,
      plan,
      cadence,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "בניית עדכון כרטיס נכשלה.",
    };
  }
}

export type ReconcileActionResult = {
  checkoutStatus: string;
  subscription: BillingSubscription | null;
};

export async function reconcileTranzilaCheckoutAction(
  sessionId: string,
): Promise<ReconcileActionResult> {
  const clean = sessionId.trim();
  if (!/^[0-9a-f-]{36}$/i.test(clean)) {
    return { checkoutStatus: "invalid", subscription: null };
  }
  const supabase = await createClient();
  const { data: session } = await supabase
    .from("tranzila_checkout_sessions")
    .select("status")
    .eq("id", clean)
    .maybeSingle();

  const subscription = await getCurrentSubscription();
  revalidatePath("/dashboard/settings");
  return {
    checkoutStatus: (session?.status as string) ?? "pending",
    subscription,
  };
}

export async function cancelSubscriptionAction(): Promise<{
  ok?: true;
  error?: string;
}> {
  const user = await currentUser();
  if (!user) return { error: "לא מחובר." };
  const admin = tryCreateAdminClient();
  if (!admin) return { error: "השירות אינו זמין כרגע." };
  const target = await resolveBillingTeam();
  if ("error" in target) return { error: target.error };
  // Read the row before flipping it — the marketing hook needs the plan and
  // the date access actually runs out (cancelling only stops the next charge).
  const { data: sub } = await admin
    .from("billing_subscriptions")
    .select("plan_id, cadence, amount, expires_at, trial_active, sync_payload")
    .eq("team_id", target.teamId)
    .maybeSingle<{
      plan_id: string | null;
      cadence: string | null;
      amount: number | null;
      expires_at: string | null;
      trial_active: boolean | null;
      sync_payload: Record<string, unknown> | null;
    }>();
  const { error } = await admin
    .from("billing_subscriptions")
    .update({ will_renew: false, sync_source: "manual" })
    .eq("team_id", target.teamId);
  if (error) return { error: error.message };
  // §41 subscription_cancelled — feeds the §10 churn KPI and the §15 churned
  // MRR figure. (The cancellation *date* itself is stamped by the
  // stamp_subscription_cancelled_at trigger, so it stays correct even for the
  // cron and webhook paths that don't route through here.)
  await trackEvent({
    type: "subscription_cancelled",
    userId: user.id,
    teamId: target.teamId,
    plan: sub?.plan_id ?? "",
    objectType: "subscription",
    metadata: {
      cadence: sub?.cadence ?? "",
      amount: sub?.amount ?? 0,
      wasTrial: sub?.trial_active ?? false,
      reason: "canceled_by_user",
    },
  });
  // Marketing hook (Make.com) — best-effort, never blocks the cancellation.
  await notifySubscriptionStopped({
    userId: user.id,
    plan: sub?.plan_id ?? "",
    cadence: sub?.cadence ?? "",
    amount: sub?.amount ?? 0,
    reason: "canceled_by_user",
    accessUntil: sub?.expires_at ?? null,
    wasTrial: sub?.trial_active ?? false,
    // Carried since checkout, so churn can be attributed back to its campaign.
    attribution: asAttribution(sub?.sync_payload?.attribution),
  });
  revalidatePath("/dashboard/settings");
  return { ok: true };
}

export async function resumeSubscriptionAction(): Promise<{
  ok?: true;
  error?: string;
}> {
  const user = await currentUser();
  if (!user) return { error: "לא מחובר." };
  const admin = tryCreateAdminClient();
  if (!admin) return { error: "השירות אינו זמין כרגע." };
  const target = await resolveBillingTeam();
  if ("error" in target) return { error: target.error };
  const { error } = await admin
    .from("billing_subscriptions")
    .update({ will_renew: true, sync_source: "manual" })
    .eq("team_id", target.teamId);
  if (error) return { error: error.message };
  revalidatePath("/dashboard/settings");
  return { ok: true };
}

/**
 * Dev Corrections §8 — the workspace's quota picture, for display.
 *
 * §8 requires the system to know "what quota applies to each feature" and
 * "current usage". The enforcement path already does; this exposes the same
 * numbers to the billing tab so a customer can see how close they are before
 * they hit a wall, rather than discovering the limit by being stopped at it.
 *
 * Read-only. Never the basis for an allow/deny decision — those re-derive the
 * answer at the moment of the write.
 */
export async function getEntitlementsSnapshotAction(): Promise<EntitlementsSnapshot> {
  return entitlementsSnapshot();
}
