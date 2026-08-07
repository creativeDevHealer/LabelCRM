"use server";

/**
 * PayPlus billing server actions (called from client components).
 *
 * Auth is via the Supabase session cookie (same-origin). Checkout sessions are
 * written with the service-role admin client so we don't need an insert RLS
 * policy; the callback + cron mutate subscriptions the same way.
 *
 * Cancel/resume are NOT duplicated here — they only flip `will_renew` and are
 * provider-agnostic, so the existing actions in ./billing-actions cover both
 * Tranzila and PayPlus subscribers.
 */

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { tryCreateAdminClient } from "@/lib/supabase/admin";
import type { ReconcileActionResult } from "@/app/dashboard/settings/billing-actions";
import { buildPayplusCheckout } from "@/lib/payplus/client";
import {
  isCadence,
  isPaidPlan,
  isPayplusConfigured,
  resolveCaptureAuthAmount,
  resolveChargeAmount,
  resolveCheckoutMode,
  resolveProductIdentifier,
  resolveSiteUrl,
  type Cadence,
  type CheckoutMode,
  type PaidPlanId,
} from "@/lib/payplus/config";
import {
  getCurrentSubscription,
  resolveBillingTeam,
  trialAvailable,
} from "@/lib/db/billing";

export type PayplusCheckoutActionResult =
  | {
      ok: true;
      sessionId: string;
      paymentPageLink: string;
      mode: CheckoutMode;
      amount: number;
      plan: PaidPlanId;
      cadence: Cadence;
    }
  | { ok: false; error: string };

const NOT_CONFIGURED =
  "מערכת התשלומים אינה מוגדרת (חסרים מפתחות PayPlus).";

async function currentUser(): Promise<{ id: string; email: string | null } | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  return { id: data.user.id, email: data.user.email ?? null };
}

async function startCheckout(input: {
  userId: string;
  userEmail: string | null;
  plan: PaidPlanId;
  cadence: Cadence;
  mode: CheckoutMode;
  redirectPath: string;
}): Promise<PayplusCheckoutActionResult> {
  const admin = tryCreateAdminClient();
  if (!admin) return { ok: false, error: "שירות התשלומים אינו זמין כרגע." };

  // Subscriptions belong to a team, so a checkout has to name one — and only
  // the owner may buy for it.
  const target = await resolveBillingTeam();
  if ("error" in target) return { ok: false, error: target.error };

  // One trial per person. A user may create as many teams as they like; only
  // their first gets a free month.
  if (input.mode === "trial" && !(await trialAvailable())) {
    return {
      ok: false,
      error: "כבר נוצלה תקופת הניסיון החינם שלך. ניתן להתחיל מנוי בתשלום.",
    };
  }

  const captureOnly = input.mode === "trial" || input.mode === "update_card";
  const planAmount = resolveChargeAmount(input.plan, input.cadence);
  // Capture-only pages must display 0 — they take no money today, and showing
  // the plan price next to "you will not be charged" reads as a bait and
  // switch. PayPlus accepts a zero-amount J2 page.
  const pageAmount = captureOnly ? resolveCaptureAuthAmount() : planAmount;

  const { data: session, error: insertErr } = await admin
    .from("payplus_checkout_sessions")
    .insert({
      user_id: input.userId,
      team_id: target.teamId,
      plan_id: input.plan,
      cadence: input.cadence,
      checkout_mode: input.mode,
      status: "pending",
      amount_total: captureOnly ? 0 : planAmount,
      currency: "ILS",
    })
    .select("id")
    .single();

  if (insertErr || !session) {
    return { ok: false, error: insertErr?.message ?? "יצירת עסקת תשלום נכשלה." };
  }

  const sessionId = session.id as string;
  const site = resolveSiteUrl();

  try {
    const checkout = await buildPayplusCheckout({
      plan: input.plan,
      cadence: input.cadence,
      mode: input.mode,
      amount: pageAmount,
      sessionId,
      userEmail: input.userEmail,
      productIdentifier: resolveProductIdentifier(input.plan, input.cadence),
      returnUrlBase: `${site}/api/billing/payplus/return`,
      redirectPath: input.redirectPath,
      callbackUrl: `${site}/api/billing/payplus/callback`,
    });

    // Record the page id so a support query can tie our session to a PayPlus
    // transaction even if no callback ever arrives.
    if (checkout.pageRequestUid) {
      await admin
        .from("payplus_checkout_sessions")
        .update({ payplus_page_request_uid: checkout.pageRequestUid })
        .eq("id", sessionId);
    }

    return {
      ok: true,
      sessionId,
      paymentPageLink: checkout.paymentPageLink,
      mode: input.mode,
      amount: captureOnly ? 0 : planAmount,
      plan: input.plan,
      cadence: input.cadence,
    };
  } catch (error) {
    // Leave the session `pending` — it is the audit trail for a checkout that
    // was started but never reached PayPlus.
    return {
      ok: false,
      error: error instanceof Error ? error.message : "בניית תשלום נכשלה.",
    };
  }
}

export async function createPayplusCheckoutAction(input: {
  plan: PaidPlanId;
  cadence: Cadence;
  mode?: CheckoutMode;
  redirectPath?: string;
}): Promise<PayplusCheckoutActionResult> {
  if (!isPaidPlan(input.plan) || !isCadence(input.cadence)) {
    return { ok: false, error: "מסלול או מחזור חיוב לא נתמך." };
  }
  if (!isPayplusConfigured()) return { ok: false, error: NOT_CONFIGURED };

  const user = await currentUser();
  if (!user) return { ok: false, error: "יש להתחבר לפני רכישת מנוי." };

  return startCheckout({
    userId: user.id,
    userEmail: user.email,
    plan: input.plan,
    cadence: input.cadence,
    mode: resolveCheckoutMode(input.mode),
    redirectPath: input.redirectPath ?? "/dashboard/settings",
  });
}

/**
 * Start a card-update checkout: captures a fresh PayPlus token (amount 0) and,
 * on the callback, replaces the saved token / card metadata WITHOUT touching
 * plan, access level, or renewal date. Requires an existing subscription.
 */
export async function createPayplusCardUpdateCheckoutAction(input?: {
  redirectPath?: string;
}): Promise<PayplusCheckoutActionResult> {
  if (!isPayplusConfigured()) return { ok: false, error: NOT_CONFIGURED };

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

  return startCheckout({
    userId: user.id,
    userEmail: user.email,
    plan,
    cadence,
    mode: "update_card",
    // `flow=card` lets the settings page show the right success copy on the
    // full-page redirect path.
    redirectPath:
      input?.redirectPath ?? "/dashboard/settings?tab=billing&flow=card",
  });
}

/**
 * Read back the outcome of a checkout after the browser returns. The callback
 * is authoritative; this just lets the UI settle on the right state.
 *
 * Reads through the user's own client so RLS (select-own) scopes the row —
 * a session id alone must not reveal someone else's checkout.
 */
export async function reconcilePayplusCheckoutAction(
  sessionId: string,
): Promise<ReconcileActionResult> {
  const clean = sessionId.trim();
  if (!/^[0-9a-f-]{36}$/i.test(clean)) {
    return { checkoutStatus: "invalid", subscription: null };
  }
  const supabase = await createClient();
  const { data: session } = await supabase
    .from("payplus_checkout_sessions")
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
