"use server";

/**
 * Cancellation flow server actions — Dev Corrections §13–§16.
 *
 * Three steps, three actions, one row in `subscription_cancellations` threaded
 * through all of them:
 *
 *   beginCancellationAction   survey answers → decide whether §15 applies
 *   acceptRetentionOfferAction §15 accepted → one free month, stay subscribed
 *   completeCancellationAction §15 declined → actually cancel
 *
 * Only the team owner can reach any of them: `resolveBillingTeam()` already
 * enforces that for every other billing action, and a member cancelling the
 * owner's subscription would be a genuine authorisation bug rather than a
 * merely surprising one.
 *
 * Provider-agnostic. Stripe cancels via `cancel_at_period_end`; the legacy
 * Tranzila/PayPlus subscriptions have no provider-side object to cancel, so
 * for them "cancel" means flipping `will_renew` off and letting access lapse —
 * which is exactly what the pre-existing `cancelSubscriptionAction` did.
 */

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { resolveBillingTeam } from "@/lib/db/billing";
import { trackEvent } from "@/lib/analytics/events";
import { notifySubscriptionStopped } from "@/lib/marketing/subscribe-webhook";
import { asAttribution } from "@/lib/tracking/meta/attribution";
import { sendSystemEmail } from "@/lib/email/send";
import { renderBrandedEmail } from "@/lib/email/templates";
import {
  isCancellationReason,
  reasonLabel,
  type CancellationOutcome,
} from "@/lib/billing/cancellation";
import {
  cancelStripeSubscription,
  grantStripeFreeMonth,
} from "@/lib/stripe/subscription";
import { isStripeConfigured } from "@/lib/stripe/config";

/** §14 — where the cancellation feedback is delivered. */
function businessEmail(): string {
  return (
    process.env.LABEL_BUSINESS_EMAIL?.trim() ||
    process.env.RESEND_FROM_EMAIL?.trim() ||
    ""
  );
}

type SubRow = {
  plan_id: string | null;
  cadence: string | null;
  amount: number | null;
  expires_at: string | null;
  trial_active: boolean | null;
  will_renew: boolean | null;
  retention_free_month_used: boolean | null;
  stripe_subscription_id: string | null;
  store: string | null;
  sync_payload: Record<string, unknown> | null;
};

const SUB_SELECT =
  "plan_id, cadence, amount, expires_at, trial_active, will_renew, " +
  "retention_free_month_used, stripe_subscription_id, store, sync_payload";

async function currentUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return (data?.claims?.sub as string | undefined) ?? null;
}

/* ==========================================================================
 * Step 1 — survey
 * ======================================================================== */

/**
 * Record the survey and decide what happens next.
 *
 * §16: the free month is once per subscription, ever. When it has already been
 * used the offer is skipped entirely and the flow goes straight to
 * cancellation — showing an offer we would then refuse to honour would be
 * worse than not offering.
 *
 * Nothing is cancelled here. The row is written with `final_cancelled = false`
 * precisely so an attempt that ends in retention is still measurable.
 */
export async function beginCancellationAction(input: {
  reason: string;
  feedback: string;
}): Promise<CancellationOutcome> {
  const userId = await currentUserId();
  if (!userId) {
    return { step: "survey", cancellationId: "", error: "לא מחובר." };
  }
  const target = await resolveBillingTeam();
  if ("error" in target) {
    return { step: "survey", cancellationId: "", error: target.error };
  }
  if (!isCancellationReason(input.reason)) {
    return {
      step: "survey",
      cancellationId: "",
      error: "יש לבחור סיבת ביטול.",
    };
  }

  const admin = tryCreateAdminClient();
  if (!admin) {
    return { step: "survey", cancellationId: "", error: "השירות אינו זמין כרגע." };
  }

  const { data: sub } = await admin
    .from("billing_subscriptions")
    .select(SUB_SELECT)
    .eq("team_id", target.teamId)
    .maybeSingle<SubRow>();

  // §16 — offer only when it has never been taken AND there is a live
  // subscription to extend. Offering a free month on an already-lapsed
  // subscription would promise something that changes nothing.
  const offerRetention =
    !sub?.retention_free_month_used && (sub?.will_renew ?? false);

  const { data: row, error } = await admin
    .from("subscription_cancellations")
    .insert({
      team_id: target.teamId,
      user_id: userId,
      plan_id: sub?.plan_id ?? "",
      reason: input.reason,
      feedback: input.feedback.slice(0, 2000),
      retention_offered: offerRetention,
    })
    .select("id")
    .single<{ id: string }>();

  if (error || !row) {
    return {
      step: "survey",
      cancellationId: "",
      error: error?.message ?? "שמירת המשוב נכשלה.",
    };
  }

  // §14 — deliver the feedback to the business inbox. Best-effort: a mail
  // failure must never trap someone inside a cancellation flow.
  void emailFeedback({
    reason: input.reason,
    feedback: input.feedback,
    planId: sub?.plan_id ?? "",
    teamId: target.teamId,
    retentionOffered: offerRetention,
  });

  if (offerRetention) {
    return { step: "retention", cancellationId: row.id };
  }
  return finalizeCancellation(row.id, target.teamId, userId, sub);
}

/* ==========================================================================
 * Step 2 — retention offer
 * ======================================================================== */

/**
 * §15/§16 — accept the free month.
 *
 * The `retention_free_month_used` flag is set BEFORE the provider call. If the
 * provider then fails we have burned the customer's one offer without giving
 * it to them, which is the wrong way round — so the flag is rolled back on
 * failure. Setting it first is still right: the alternative order lets two
 * rapid clicks both reach Stripe and grant two free months.
 */
export async function acceptRetentionOfferAction(
  cancellationId: string,
): Promise<CancellationOutcome> {
  const userId = await currentUserId();
  if (!userId) {
    return { step: "retention", cancellationId, error: "לא מחובר." };
  }
  const target = await resolveBillingTeam();
  if ("error" in target) {
    return { step: "retention", cancellationId, error: target.error };
  }
  const admin = tryCreateAdminClient();
  if (!admin) {
    return { step: "retention", cancellationId, error: "השירות אינו זמין כרגע." };
  }

  const { data: sub } = await admin
    .from("billing_subscriptions")
    .select(SUB_SELECT)
    .eq("team_id", target.teamId)
    .maybeSingle<SubRow>();

  if (sub?.retention_free_month_used) {
    // Raced, or the dialog was reopened from a stale page.
    return {
      step: "retention",
      cancellationId,
      error: "כבר נוצל חודש המתנה עבור המנוי הזה.",
    };
  }

  // Claim the offer atomically: the `eq(false)` makes a second concurrent
  // click update zero rows instead of granting a second month.
  const { data: claimed } = await admin
    .from("billing_subscriptions")
    .update({ retention_free_month_used: true })
    .eq("team_id", target.teamId)
    .eq("retention_free_month_used", false)
    .select("team_id");

  if (!claimed || claimed.length === 0) {
    return {
      step: "retention",
      cancellationId,
      error: "כבר נוצל חודש המתנה עבור המנוי הזה.",
    };
  }

  let resumesAt: string | null = null;

  if (isStripeConfigured() && sub?.stripe_subscription_id) {
    const res = await grantStripeFreeMonth(sub.stripe_subscription_id);
    if (res.error) {
      // Give the offer back — they did not receive it.
      await admin
        .from("billing_subscriptions")
        .update({ retention_free_month_used: false })
        .eq("team_id", target.teamId);
      return {
        step: "retention",
        cancellationId,
        error: "הפעלת חודש המתנה נכשלה. נסו שוב.",
      };
    }
    resumesAt = res.resumesAt ?? null;
  } else {
    // Legacy providers: renewals are driven by our own cron off `expires_at`,
    // so pushing that date out by a month IS the free month — the next charge
    // simply happens a month later.
    const base = sub?.expires_at ? new Date(sub.expires_at) : new Date();
    base.setMonth(base.getMonth() + 1);
    resumesAt = base.toISOString();
    const { error } = await admin
      .from("billing_subscriptions")
      .update({
        expires_at: resumesAt,
        will_renew: true,
        sync_source: "manual",
      })
      .eq("team_id", target.teamId);
    if (error) {
      await admin
        .from("billing_subscriptions")
        .update({ retention_free_month_used: false })
        .eq("team_id", target.teamId);
      return {
        step: "retention",
        cancellationId,
        error: "הפעלת חודש המתנה נכשלה. נסו שוב.",
      };
    }
  }

  await admin
    .from("subscription_cancellations")
    .update({
      retention_accepted: true,
      final_cancelled: false,
      resolved_at: new Date().toISOString(),
    })
    .eq("id", cancellationId);

  await trackEvent({
    type: "subscription_retained",
    userId,
    teamId: target.teamId,
    plan: sub?.plan_id ?? "",
    objectType: "subscription",
    metadata: { offer: "free_month", resumesAt },
  });

  revalidatePath("/dashboard/settings");
  return { step: "accepted", cancellationId };
}

/* ==========================================================================
 * Step 3 — cancel for real
 * ======================================================================== */

/** §15 secondary CTA — "לא תודה, המשך לביטול". */
export async function completeCancellationAction(
  cancellationId: string,
): Promise<CancellationOutcome> {
  const userId = await currentUserId();
  if (!userId) {
    return { step: "retention", cancellationId, error: "לא מחובר." };
  }
  const target = await resolveBillingTeam();
  if ("error" in target) {
    return { step: "retention", cancellationId, error: target.error };
  }
  const admin = tryCreateAdminClient();
  if (!admin) {
    return { step: "retention", cancellationId, error: "השירות אינו זמין כרגע." };
  }
  const { data: sub } = await admin
    .from("billing_subscriptions")
    .select(SUB_SELECT)
    .eq("team_id", target.teamId)
    .maybeSingle<SubRow>();

  return finalizeCancellation(cancellationId, target.teamId, userId, sub);
}

/**
 * The actual cancellation, shared by "no retention offer applies" and
 * "retention offer declined".
 *
 * Access is NOT revoked here — only renewal is stopped. The customer paid
 * through the end of the current period and keeps it.
 */
async function finalizeCancellation(
  cancellationId: string,
  teamId: string,
  userId: string,
  sub: SubRow | null,
): Promise<CancellationOutcome> {
  const admin = tryCreateAdminClient();
  if (!admin) {
    return { step: "retention", cancellationId, error: "השירות אינו זמין כרגע." };
  }

  if (isStripeConfigured() && sub?.stripe_subscription_id) {
    const res = await cancelStripeSubscription(sub.stripe_subscription_id);
    if (res.error) {
      return {
        step: "retention",
        cancellationId,
        error: "ביטול המנוי נכשל. נסו שוב או פנו לתמיכה.",
      };
    }
    // The webhook will write the authoritative state; this makes the UI
    // correct immediately rather than after the round-trip.
  }

  const { error } = await admin
    .from("billing_subscriptions")
    .update({ will_renew: false, sync_source: "manual" })
    .eq("team_id", teamId);
  if (error) {
    return { step: "retention", cancellationId, error: error.message };
  }

  await admin
    .from("subscription_cancellations")
    .update({
      final_cancelled: true,
      resolved_at: new Date().toISOString(),
    })
    .eq("id", cancellationId);

  // §41 subscription_cancelled — the same event the old direct-cancel action
  // raised, so the churn KPI keeps counting the same thing.
  await trackEvent({
    type: "subscription_cancelled",
    userId,
    teamId,
    plan: sub?.plan_id ?? "",
    objectType: "subscription",
    metadata: {
      cadence: sub?.cadence ?? "",
      amount: sub?.amount ?? 0,
      wasTrial: sub?.trial_active ?? false,
      reason: "canceled_by_user",
    },
  });

  await notifySubscriptionStopped({
    userId,
    plan: sub?.plan_id ?? "",
    cadence: sub?.cadence ?? "",
    amount: sub?.amount ?? 0,
    reason: "canceled_by_user",
    accessUntil: sub?.expires_at ?? null,
    wasTrial: sub?.trial_active ?? false,
    attribution: asAttribution(sub?.sync_payload?.attribution),
  });

  revalidatePath("/dashboard/settings");
  return { step: "cancelled", cancellationId };
}

/* ==========================================================================
 * §14 — feedback to the business inbox
 * ======================================================================== */

async function emailFeedback(input: {
  reason: string;
  feedback: string;
  planId: string;
  teamId: string;
  retentionOffered: boolean;
}): Promise<void> {
  const to = businessEmail();
  if (!to) return;
  try {
    const branded = renderBrandedEmail({
      heading: "בקשת ביטול מנוי",
      paragraphs: [
        `סיבה: ${reasonLabel(input.reason)}`,
        input.feedback ? `משוב חופשי: ${input.feedback}` : "לא נמסר משוב חופשי.",
        `מסלול: ${input.planId || "לא ידוע"}`,
        `הוצעה הצעת שימור: ${input.retentionOffered ? "כן" : "לא"}`,
        `מזהה סביבת עבודה: ${input.teamId}`,
      ],
      tone: "warning",
    });
    await sendSystemEmail({
      to,
      subject: "Label — בקשת ביטול מנוי",
      text: branded.text,
      html: branded.html,
    });
  } catch {
    // Best-effort only.
  }
}
