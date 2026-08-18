"use server";

/**
 * Tranzila Hosted Fields server actions.
 *
 * Replaces the hosted-iframe checkout with an in-app form: our markup/CSS, only
 * the secure card inputs are Tranzila iframes. Flow:
 *   1. createHostedFieldsCheckoutAction — insert a session + mint the amount-
 *      locking handshake, return what the SDK needs.
 *   2. the browser charges via TzlaHostedFields.charge().
 *   3. activateHostedFieldsAction — the browser reports the transaction index;
 *      we re-read approval + the vault token from the Reports API (never the
 *      browser) and provision via the existing applyTranzilaCheckoutResult.
 */

import { createClient } from "@/lib/supabase/server";
import { tryCreateAdminClient } from "@/lib/supabase/admin";
import {
  createHostedHandshakeToken,
  isHostedFieldsConfigured,
  resolveHostedFieldsPayload,
} from "@/lib/tranzila/hosted";
import {
  isCadence,
  isCaptureOnlyMode,
  isPaidPlan,
  resolveChargeAmount,
  resolveSiteUrl,
  type Cadence,
  type CheckoutMode,
  type PaidPlanId,
} from "@/lib/tranzila/config";
import { resolveCheckoutModeForUser } from "@/lib/billing/checkout-mode";
import { applyTranzilaCheckoutResult } from "@/lib/billing/provision";
import { getCurrentSubscription, resolveBillingTeam } from "@/lib/db/billing";

/** ₪1 J5 verify hold for capture-only modes (wallets/token need a non-zero sum). */
const VERIFY_SUM_ILS = 1;

export type HostedFieldsCheckoutResult =
  | {
      ok: true;
      sessionId: string;
      terminal: string;
      sum: number;
      thtk: string;
      tranMode: string;
      notifyUrl: string;
      mode: CheckoutMode;
    }
  | { ok: false; error: string };

async function currentUser(): Promise<{ id: string; email: string | null } | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  return { id: data.user.id, email: data.user.email ?? null };
}

const NOT_CONFIGURED =
  "מערכת התשלומים אינה מוגדרת (חסרים מפתחות Tranzila API V2).";

async function startCheckout(input: {
  userId: string;
  plan: PaidPlanId;
  cadence: Cadence;
  mode: CheckoutMode;
}): Promise<HostedFieldsCheckoutResult> {
  const admin = tryCreateAdminClient();
  if (!admin) return { ok: false, error: "שירות התשלומים אינו זמין כרגע." };

  // Subscriptions belong to a team, so a checkout has to name one — and only
  // the owner may buy for it.
  const target = await resolveBillingTeam();
  if ("error" in target) return { ok: false, error: target.error };

  // One trial per person, however many teams they create. Already settled by
  // `resolveCheckoutModeForUser` at the action boundary, which either refused
  // the request or downgraded it to "immediate" — by here the mode is honest.

  const captureOnly = isCaptureOnlyMode(input.mode);
  const planAmount = resolveChargeAmount(input.plan, input.cadence);
  const sum = captureOnly ? VERIFY_SUM_ILS : planAmount;
  const tranMode = captureOnly ? "V" : "A";

  const { data: session, error: insertErr } = await admin
    .from("tranzila_checkout_sessions")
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
  const notifyUrl = `${site}/api/billing/tranzila/hosted-notify?session=${sessionId}`;

  const handshake = await createHostedHandshakeToken({
    sum,
    requestParams: { session: sessionId, user_id: input.userId },
  });

  if (!handshake.ok || !handshake.thtk) {
    await admin.from("tranzila_checkout_sessions").update({ status: "failed" }).eq("id", sessionId);
    return { ok: false, error: "לא ניתן להתחיל את התהליך כעת. נסו שוב מאוחר יותר." };
  }

  return {
    ok: true,
    sessionId,
    terminal: process.env.TRANZILA_TERMINAL_NAME!.trim(),
    sum,
    thtk: handshake.thtk,
    tranMode,
    notifyUrl,
    mode: input.mode,
  };
}

export async function createHostedFieldsCheckoutAction(input: {
  plan: PaidPlanId;
  cadence: Cadence;
  mode?: CheckoutMode;
}): Promise<HostedFieldsCheckoutResult> {
  if (!isPaidPlan(input.plan) || !isCadence(input.cadence)) {
    return { ok: false, error: "מסלול או מחזור חיוב לא נתמך." };
  }
  if (!isHostedFieldsConfigured()) return { ok: false, error: NOT_CONFIGURED };

  const user = await currentUser();
  if (!user) return { ok: false, error: "יש להתחבר לפני רכישת מנוי." };

  const mode = await resolveCheckoutModeForUser(input.mode);
  if (!mode.ok) return { ok: false, error: mode.error };

  return startCheckout({
    userId: user.id,
    plan: input.plan,
    cadence: input.cadence,
    mode: mode.mode,
  });
}

export async function createHostedFieldsCardUpdateAction(): Promise<HostedFieldsCheckoutResult> {
  if (!isHostedFieldsConfigured()) return { ok: false, error: NOT_CONFIGURED };

  const user = await currentUser();
  if (!user) return { ok: false, error: "יש להתחבר לפני עדכון כרטיס." };

  const subscription = await getCurrentSubscription();
  if (!subscription) return { ok: false, error: "אין מנוי פעיל לעדכון אמצעי תשלום." };

  const plan = subscription.planId;
  const cadence = subscription.cadence;
  if (!isPaidPlan(plan) || !isCadence(cadence)) {
    return { ok: false, error: "פרטי המנוי אינם תקינים לעדכון כרטיס." };
  }

  return startCheckout({ userId: user.id, plan, cadence, mode: "update_card" });
}

export type HostedFieldsActivateResult = {
  approved: boolean;
};

export async function activateHostedFieldsAction(input: {
  sessionId: string;
  index: number | string;
}): Promise<HostedFieldsActivateResult> {
  const user = await currentUser();
  if (!user) return { approved: false };

  const admin = tryCreateAdminClient();
  if (!admin) return { approved: false };

  const sessionId = String(input.sessionId).trim();
  const index = Number(input.index);
  if (!/^[0-9a-f-]{36}$/i.test(sessionId) || !Number.isFinite(index)) {
    return { approved: false };
  }

  // The session must belong to the caller.
  const { data: session } = await admin
    .from("tranzila_checkout_sessions")
    .select("user_id, plan_id, cadence, checkout_mode, status")
    .eq("id", sessionId)
    .maybeSingle();
  if (!session || session.user_id !== user.id) return { approved: false };
  if (session.status === "complete") return { approved: true };

  const captureOnly = isCaptureOnlyMode(session.checkout_mode as CheckoutMode);
  const planAmount = resolveChargeAmount(
    session.plan_id as PaidPlanId,
    (session.cadence as Cadence) ?? "monthly",
  );
  const expectedAmountAgorot = Math.round((captureOnly ? VERIFY_SUM_ILS : planAmount) * 100);

  const resolved = await resolveHostedFieldsPayload({ index, expectedAmountAgorot });
  if (!resolved?.approved) return { approved: false };

  // Reuse the existing provisioning with a Reports-verified token.
  const result = await applyTranzilaCheckoutResult(sessionId, resolved.payload, "notify");
  return { approved: result.outcome === "complete" || result.outcome === "already_complete" };
}
