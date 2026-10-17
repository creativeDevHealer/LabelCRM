/**
 * Marketing webhook — signup + subscription lifecycle notifications to the
 * client's Make.com scenario. Four events, all POSTed to the same URL; the
 * scenario routes on the `event` field:
 *
 *   signup_completed     — registered and finished onboarding, BEFORE the
 *                          paywall. No plan or amount yet; carries the UTM
 *                          attribution of the campaign they arrived from
 *   trial_started        — checkout completed in trial mode (no money taken yet)
 *   subscription_paid    — money actually captured. `payment_type` says which
 *                          kind: "initial" (paid upfront at checkout),
 *                          "trial_conversion" (first charge after the trial),
 *                          "renewal" (every period after that)
 *   subscription_stopped — the subscription will not be charged again.
 *                          `reason` is "canceled_by_user" or "payment_failed"
 *
 * Best-effort by contract: a marketing hook must never fail or delay a payment
 * provisioning path, so every failure is swallowed after logging.
 *
 * URL comes from MAKE_SUBSCRIBE_WEBHOOK_URL (server-only env). Unset =
 * feature off (dev/staging default).
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import type { Attribution } from "@/lib/tracking/meta/attribution";

export type MarketingEvent =
  | "signup_completed"
  | "trial_started"
  | "subscription_paid"
  | "subscription_stopped";

/** Which charge in the subscription's life this payment was. */
export type PaymentType = "initial" | "trial_conversion" | "renewal";

/** Why the subscription stopped. */
export type StopReason = "canceled_by_user" | "payment_failed";

type PlanFields = {
  userId: string;
  /**
   * Optional because signup_completed fires BEFORE the paywall — there is no
   * plan chosen and no amount yet. They are still emitted as null so the Make
   * scenario's field mapping stays identical across all four events.
   */
  plan?: string;
  cadence?: string;
  amount?: number;
  currency?: string;
  /**
   * Marketing attribution captured in the browser at checkout and persisted on
   * the session (see lib/tracking/landing-attribution). Flattened into the
   * payload below so the Make scenario can report which campaign a subscriber
   * came from — the client's "track UTM arrival sources" requirement.
   */
  attribution?: Attribution | null;
  /** Client IP + user agent of the request that triggered the event. Captured
   *  by the caller via `requestSignals(await headers())` — a webhook fired
   *  from a background job has no request to read them from, hence optional. */
  clientIpAddress?: string | null;
  clientUserAgent?: string | null;
};

/** Flatten attribution into top-level snake_case keys for the Make scenario. */
function attributionFields(a?: Attribution | null): Record<string, unknown> {
  return {
    utm_source: a?.utm_source ?? null,
    utm_medium: a?.utm_medium ?? null,
    utm_campaign: a?.utm_campaign ?? null,
    utm_ad: a?.utm_ad ?? null,
    utm_adset: a?.utm_adset ?? null,
    utm_term: a?.utm_term ?? null,
    utm_content: a?.utm_content ?? null,
    utm_keyword: a?.utm_keyword ?? null,
    utm_device: a?.utm_device ?? null,
    fbclid: a?.fbclid ?? null,
    gclid: a?.gclid ?? null,
    landing_url: a?.event_source_url ?? null,
  };
}

/** "notify" is the Tranzila webhook; "callback" is the PayPlus equivalent;
 *  "stripe" is the Stripe webhook. */
export type CheckoutVia = "notify" | "callback" | "return" | "stripe";

/**
 * Enrich with profile + auth email so the scenario gets "all info", then POST.
 * Never throws.
 */
async function post(
  event: MarketingEvent,
  base: PlanFields,
  extra: Record<string, unknown>,
): Promise<void> {
  const url = process.env.MAKE_SUBSCRIBE_WEBHOOK_URL?.trim();
  if (!url) return;

  try {
    const admin = tryCreateAdminClient();
    let email = "";
    let fullName = "";
    let company = "";
    let phone = "";
    if (!admin) {
      // Every identity field on the payload comes from the admin client. With
      // no SUPABASE_SERVICE_ROLE_KEY configured they all ship as empty strings
      // and the webhook looks like it is dropping data, rather than like the
      // environment is misconfigured. Say so.
      console.warn(
        `[subscribe-webhook] ${event}: no service-role key — email, full_name,` +
          " company and phone will be empty. Set SUPABASE_SERVICE_ROLE_KEY.",
      );
    }
    if (admin) {
      const [{ data: profile }, userRes] = await Promise.all([
        admin
          .from("profiles")
          .select("full_name, company_name, phone")
          .eq("id", base.userId)
          .maybeSingle<{
            full_name: string | null;
            company_name: string | null;
            phone: string | null;
          }>(),
        admin.auth.admin.getUserById(base.userId),
      ]);
      fullName = profile?.full_name ?? "";
      company = profile?.company_name ?? "";
      phone = profile?.phone ?? "";
      email = userRes.data.user?.email ?? "";
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event,
        user_id: base.userId,
        email,
        full_name: fullName,
        company,
        phone,
        plan: base.plan ?? null,
        cadence: base.cadence ?? null,
        amount: base.amount ?? null,
        currency: base.currency ?? (base.amount == null ? null : "ILS"),
        source: "labelcrm",
        occurred_at: new Date().toISOString(),
        user_agent_ip: base.clientIpAddress ?? null,
        user_agent: base.clientUserAgent ?? null,
        ...attributionFields(base.attribution),
        ...extra,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
  } catch (err) {
    console.warn(
      `[subscribe-webhook] ${event} failed (non-fatal):`,
      err instanceof Error ? err.message : err,
    );
  }
}

/**
 * Event 0 — the user registered and finished onboarding, BEFORE the paywall.
 *
 * This is the lead-stage signal: they exist, we know who they are and where
 * they came from, but they have not chosen a plan or paid. It is the event
 * where attribution matters most — a visitor who never reaches checkout leaves
 * no other trace of which campaign produced them.
 *
 * Fires once, on the transition into "onboarded". See the caller in
 * app/onboarding/migration/actions.ts.
 */
export async function notifySignupCompleted(e: {
  userId: string;
  attribution?: Attribution | null;
  /** Onboarding answers, so the scenario can segment new signups. */
  occupation?: string | null;
  clientVolume?: string | null;
  mainGoal?: string | null;
  leadSources?: string[] | null;
  clientIpAddress?: string | null;
  clientUserAgent?: string | null;
}): Promise<void> {
  await post("signup_completed", {
    userId: e.userId,
    attribution: e.attribution,
    clientIpAddress: e.clientIpAddress,
    clientUserAgent: e.clientUserAgent,
  }, {
    occupation: e.occupation ?? null,
    client_volume: e.clientVolume ?? null,
    main_goal: e.mainGoal ?? null,
    lead_sources: e.leadSources ?? null,
    // No plan/payment yet — stated explicitly rather than left to inference.
    plan_type: "lead",
  });
}

/** Event 1 — checkout completed in trial mode. No charge yet. */
export async function notifyTrialStarted(
  e: PlanFields & { trialEndsAt: string | null; via: CheckoutVia },
): Promise<void> {
  await post("trial_started", e, {
    trial_ends_at: e.trialEndsAt,
    // Legacy fields from the original single-event payload, kept so existing
    // Make modules that read them keep working.
    plan_type: "trial",
    mode: "trial",
    via: e.via,
  });
}

/** Event 2 — money captured (upfront checkout, trial conversion, or renewal). */
export async function notifySubscriptionPaid(
  e: PlanFields & {
    paymentType: PaymentType;
    transactionId?: string | null;
    /** Only set for the upfront-checkout case. */
    via?: CheckoutVia;
  },
): Promise<void> {
  await post("subscription_paid", e, {
    payment_type: e.paymentType,
    transaction_id: e.transactionId ?? null,
    // Legacy fields (see notifyTrialStarted).
    plan_type: "pay",
    mode: e.paymentType === "initial" ? "immediate" : e.paymentType,
    ...(e.via ? { via: e.via } : {}),
  });
}

/** Event 3 — the subscription will not be charged again. */
export async function notifySubscriptionStopped(
  e: PlanFields & {
    reason: StopReason;
    /** Machine-readable specifics, e.g. a declined-charge response code. */
    detail?: string | null;
    /** Access runs until this date; null when it was revoked immediately. */
    accessUntil?: string | null;
    wasTrial?: boolean;
  },
): Promise<void> {
  await post("subscription_stopped", e, {
    reason: e.reason,
    detail: e.detail ?? null,
    access_until: e.accessUntil ?? null,
    was_trial: e.wasTrial ?? false,
  });
}
