"use server";

/**
 * Stripe billing server actions — Dev Corrections §1.
 *
 * The client-facing half of the Stripe integration: start a checkout, come
 * back from one, open the billing portal, push a seat change.
 *
 * Every one of these resolves the team and the caller from the session. The
 * browser supplies a plan and a cadence and nothing else — not the amount, not
 * the seat count, not the team — because those are the fields that decide what
 * someone gets charged.
 */

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { resolveBillingTeam, getCurrentSubscription } from "@/lib/db/billing";
import { getCurrentProfile } from "@/lib/db/profile";
import { trackEvent } from "@/lib/analytics/events";
import type { BillingSubscription } from "@/lib/db/billing-types";
import { isPaidPlan, isCadence } from "@/lib/tranzila/config";
import {
  activePaymentProvider,
  isStripeConfigured,
  type Cadence,
} from "@/lib/stripe/config";
import {
  createBillingPortalSession,
  createStripeCheckoutSession,
  retrieveCheckoutSubscription,
  type CheckoutMode,
  type StripeCheckoutResult,
} from "@/lib/stripe/checkout";
import {
  persistSubscription,
  readSubscription,
  syncStripeSeats,
} from "@/lib/stripe/subscription";
import { teamActiveSeats } from "@/lib/entitlements/seats";
import { trialAlreadyUsed } from "@/lib/billing/team-scope";

/**
 * Re-exported rather than redeclared. It was a hand-copied duplicate of
 * `StripeCheckoutResult`, which is how the embedded variant could be added to
 * one and silently dropped from the other — the action's return type would
 * have narrowed the client back to `url` and lost the client secret.
 */
export type StripeCheckoutActionResult = StripeCheckoutResult;

/** Whether the UI should route checkout through Stripe. Read by the paywall
 *  and the billing tab so the cutover is a server-side decision rather than a
 *  build-time one. */
export async function stripeIsActiveAction(): Promise<boolean> {
  return activePaymentProvider() === "stripe";
}

/* ==========================================================================
 * Checkout
 * ======================================================================== */

export async function createStripeCheckoutAction(input: {
  plan: string;
  cadence: string;
  mode?: CheckoutMode;
}): Promise<StripeCheckoutActionResult> {
  if (!isStripeConfigured()) {
    return { ok: false, error: "מערכת התשלומים אינה מוגדרת בשרת." };
  }
  if (!isPaidPlan(input.plan) || !isCadence(input.cadence)) {
    return { ok: false, error: "מסלול או מחזור חיוב לא תקינים." };
  }

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub as string | undefined;
  const email = claims?.claims?.email as string | undefined;
  if (!userId) return { ok: false, error: "יש להתחבר מחדש." };

  const target = await resolveBillingTeam();
  if ("error" in target) return { ok: false, error: target.error };

  const admin = tryCreateAdminClient();
  if (!admin) return { ok: false, error: "השירות אינו זמין כרגע." };

  const mode = input.mode ?? "immediate";

  // The paywall only offers the trial when `trialAvailable()` says so, but the
  // browser chooses `mode` — so a crafted call could otherwise open a second
  // free month for someone who already had theirs. Tranzila refuses the same
  // case in its provisioner.
  if (mode === "trial" && (await trialAlreadyUsed(admin, userId))) {
    return {
      ok: false,
      error: "תקופת הניסיון כבר נוצלה בחשבון זה. ניתן לבחור מסלול בתשלום.",
    };
  }

  const profile = await getCurrentProfile();

  return createStripeCheckoutSession(admin, {
    teamId: target.teamId,
    userId,
    plan: input.plan,
    cadence: input.cadence as Cadence,
    mode,
    // Dev Corrections (10) §2 — what signup and onboarding already collected.
    // The auth email is the one the user verified by OTP, so it wins; the
    // profile's copy is only a fallback.
    email: email || profile?.email?.trim() || undefined,
    name: profile?.full_name ?? undefined,
    phone: profile?.phone?.trim() || undefined,
  });
}

/**
 * Reconcile the success redirect.
 *
 * Optimistic: the webhook is the authority and will write the same state, but
 * waiting for it would land the customer back on the paywall they just paid to
 * clear. Writing the same row twice is safe — see `persistSubscription`.
 */
export async function reconcileStripeCheckoutAction(
  sessionId: string,
): Promise<{ subscription: BillingSubscription | null; error?: string }> {
  if (!isStripeConfigured() || !sessionId) {
    return { subscription: await getCurrentSubscription() };
  }
  const target = await resolveBillingTeam();
  if ("error" in target) {
    return { subscription: null, error: target.error };
  }
  const admin = tryCreateAdminClient();
  if (!admin) return { subscription: null, error: "השירות אינו זמין כרגע." };

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const sessionUserId = (claims?.claims?.sub as string | undefined) ?? "";

  try {
    const sub = await retrieveCheckoutSubscription(sessionId);
    if (!sub) return { subscription: await getCurrentSubscription() };

    const state = readSubscription(sub);
    const meta = sub.metadata ?? {};
    const userId = (meta.user_id as string) || "";
    const teamId = (meta.team_id as string) || target.teamId;

    // The session metadata must agree with the session's own team. A mismatch
    // means someone pasted another workspace's session id into their redirect.
    if (teamId !== target.teamId) {
      return { subscription: null, error: "הפעלת התשלום אינה תואמת לחשבון." };
    }

    // The subscription's own metadata is the better source for "who bought
    // this" — it survives the buyer later switching teams — but a session
    // that lost it falls back to the caller rather than writing an empty id.
    const { error } = await persistSubscription(
      admin,
      target.teamId,
      userId || sessionUserId,
      state,
    );
    if (error) return { subscription: null, error };

    await trackEvent({
      type: "subscription_started",
      userId: userId || sessionUserId || null,
      teamId: target.teamId,
      plan: state.planId,
      objectType: "subscription",
      metadata: {
        cadence: state.cadence,
        amount: state.amount,
        seats: state.seats,
        provider: "stripe",
      },
    });

    revalidatePath("/dashboard/settings");
    revalidatePath("/dashboard");
    return { subscription: await getCurrentSubscription() };
  } catch (err) {
    console.error(
      "reconcileStripeCheckoutAction failed",
      err instanceof Error ? err.message : String(err),
    );
    return { subscription: null, error: "אימות התשלום נכשל. רעננו את הדף." };
  }
}

/* ==========================================================================
 * Billing portal
 * ======================================================================== */

/**
 * §1 — card updates and invoice history move to Stripe's hosted portal.
 * Cancellation stays ours (§13 needs the survey first), so the portal is
 * configured in the Stripe dashboard without a cancel option.
 */
export async function openStripePortalAction(): Promise<{
  url?: string;
  error?: string;
}> {
  if (!isStripeConfigured()) return { error: "מערכת התשלומים אינה מוגדרת." };
  const target = await resolveBillingTeam();
  if ("error" in target) return { error: target.error };
  const admin = tryCreateAdminClient();
  if (!admin) return { error: "השירות אינו זמין כרגע." };

  const { data } = await admin
    .from("billing_subscriptions")
    .select("stripe_customer_id")
    .eq("team_id", target.teamId)
    .maybeSingle<{ stripe_customer_id: string | null }>();

  if (!data?.stripe_customer_id) {
    return { error: "לא נמצא חשבון חיוב פעיל." };
  }
  return createBillingPortalSession(data.stripe_customer_id);
}

/* ==========================================================================
 * Seats (§12)
 * ======================================================================== */

/**
 * Recount active users and push the new quantity to Stripe.
 *
 * Called after any roster change. Safe to call when nothing moved — it reads
 * the roster, compares, and returns early — so callers do not have to work out
 * whether their edit was seat-affecting.
 */
export async function syncSeatsAction(): Promise<{
  seats?: number;
  changed?: boolean;
  error?: string;
}> {
  const target = await resolveBillingTeam();
  if ("error" in target) return { error: target.error };
  const admin = tryCreateAdminClient();
  if (!admin) return { error: "השירות אינו זמין כרגע." };

  const seats = await teamActiveSeats(admin, target.teamId);

  const { data: sub } = await admin
    .from("billing_subscriptions")
    .select("seats, cadence, stripe_subscription_id")
    .eq("team_id", target.teamId)
    .maybeSingle<{
      seats: number | null;
      cadence: string | null;
      stripe_subscription_id: string | null;
    }>();

  if (!sub) return { seats, changed: false };
  if ((sub.seats ?? 1) === seats) return { seats, changed: false };

  if (isStripeConfigured() && sub.stripe_subscription_id) {
    const cadence: Cadence = sub.cadence === "yearly" ? "yearly" : "monthly";
    const res = await syncStripeSeats(
      sub.stripe_subscription_id,
      cadence,
      seats,
    );
    // Do NOT store the new count when the provider rejected it: the stored
    // value is "what we last told the provider", and lying about that is how
    // a workspace ends up permanently under-billed with nothing to detect it.
    if (res.error) return { error: "עדכון מספר המשתמשים בחיוב נכשל." };
  }

  const { error } = await admin
    .from("billing_subscriptions")
    .update({ seats })
    .eq("team_id", target.teamId);
  if (error) return { error: error.message };

  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard/users");
  return { seats, changed: true };
}
