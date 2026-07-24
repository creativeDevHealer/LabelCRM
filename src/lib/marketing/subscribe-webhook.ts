/**
 * Marketing webhook — "new subscriber" notification to the client's
 * Make.com scenario. Fired once when a checkout completes (trial start or
 * immediate payment; NOT card updates or renewals).
 *
 * Best-effort by contract: a marketing hook must never fail or delay a
 * payment provisioning path, so every failure is swallowed after logging.
 *
 * URL comes from MAKE_SUBSCRIBE_WEBHOOK_URL (server-only env). Unset =
 * feature off (dev/staging default).
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";

export type NewSubscriberEvent = {
  userId: string;
  plan: string;
  cadence: string;
  mode: "trial" | "immediate";
  amount: number;
  currency: string;
  trialEndsAt: string | null;
  /** "notify" is the Tranzila webhook; "callback" is the PayPlus equivalent. */
  via: "notify" | "callback" | "return";
};

export async function notifyNewSubscriber(
  event: NewSubscriberEvent,
): Promise<void> {
  const url = process.env.MAKE_SUBSCRIBE_WEBHOOK_URL?.trim();
  if (!url) return;

  try {
    // Enrich with profile + auth email so the scenario gets "all info".
    const admin = tryCreateAdminClient();
    let email = "";
    let fullName = "";
    let company = "";
    let phone = "";
    if (admin) {
      const [{ data: profile }, userRes] = await Promise.all([
        admin
          .from("profiles")
          .select("full_name, company_name, phone")
          .eq("id", event.userId)
          .maybeSingle<{
            full_name: string | null;
            company_name: string | null;
            phone: string | null;
          }>(),
        admin.auth.admin.getUserById(event.userId),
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
        event: "new_subscriber",
        user_id: event.userId,
        email,
        full_name: fullName,
        company,
        phone,
        plan: event.plan,
        // Explicit trial/pay segment the client asked for, so a single Make
        // scenario can branch on it. `mode` ("trial" | "immediate") is kept for
        // back-compat; `plan_type` is the human-facing label ("trial" | "pay").
        plan_type: event.mode === "trial" ? "trial" : "pay",
        cadence: event.cadence,
        mode: event.mode,
        amount: event.amount,
        currency: event.currency,
        trial_ends_at: event.trialEndsAt,
        source: "labelcrm",
        via: event.via,
        occurred_at: new Date().toISOString(),
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
  } catch (err) {
    console.warn(
      "[subscribe-webhook] notify failed (non-fatal):",
      err instanceof Error ? err.message : err,
    );
  }
}
