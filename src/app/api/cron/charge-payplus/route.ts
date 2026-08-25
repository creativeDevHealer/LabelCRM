/**
 * PayPlus renewal + trial-conversion cron.
 *
 * Mirrors charge-tranzila for subscriptions billed through PayPlus. Re-charges
 * the saved card token for:
 *   - trials whose `trial_ends_at` has passed (convert to paid), and
 *   - active paid subs whose `expires_at` has passed (renew the period).
 *
 * We drive renewals ourselves rather than using PayPlus standing orders, so
 * the existing dunning, grace-window, and tax-invoice behaviour carries over
 * unchanged. The two crons are separate and filter on `store`, so Tranzila
 * subscribers keep renewing through Tranzila until they lapse or re-enter a
 * card.
 *
 * Authorized by `Authorization: Bearer <CRON_SECRET>`.
 */

import { NextResponse } from "next/server";
import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { chargePayplusToken, describeApproval, extractTransactionUid } from "@/lib/payplus/client";
import {
  expiresAtFor,
  periodTypeFor,
  resolveChargeAmount,
  resolveProductIdentifier,
  resolveSiteUrl,
  type Cadence,
  type PaidPlanId,
} from "@/lib/payplus/config";
import { isResendConfigured, sendResendEmail } from "@/lib/email/resend-client";
import { renderBrandedEmail } from "@/lib/email/templates";
import { reportError } from "@/lib/observability/report";
import { issueTaxInvoiceForSession } from "@/lib/billing/tax-invoice";
import { asAttribution } from "@/lib/tracking/meta/attribution";
import { fetchUserContact } from "@/lib/tracking/meta/server";
import { emitInitialPayment, emitPurchase, metaUser } from "@/lib/tracking/meta/events";
import {
  notifySubscriptionPaid,
  notifySubscriptionStopped,
} from "@/lib/marketing/subscribe-webhook";

import {
  seatAmount,
  type Cadence as SeatCadence,
} from "@/lib/entitlements/seats";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Consecutive declined charges tolerated before access is revoked. With a
// daily cron this is roughly a MAX_CHARGE_RETRIES-day grace window.
const MAX_CHARGE_RETRIES = 3;

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  // A charging cron must never run without a configured secret.
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

type SubRow = {
  /** Subscriptions are keyed by team — this is what identifies the row. */
  team_id: string;
  /** Whose card is on file. Still the right id for dunning email, Meta
   *  events and marketing hooks, which are about a person, not a team. */
  user_id: string;
  plan_id: string;
  cadence: string;
  payplus_token: string | null;
  payplus_customer_uid: string | null;
  charge_retry_count: number | null;
  sync_payload: Record<string, unknown> | null;
  /** Dev Corrections §12 — active users billed for. Null on rows written
   *  before seat billing shipped; treated as the one included seat. */
  seats: number | null;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

// `user_id` is aliased from purchased_by_user_id so the person-scoped call
// sites below read naturally; `team_id` is what every write filters on.
const SELECT =
  "team_id, user_id:purchased_by_user_id, plan_id, cadence, payplus_token, payplus_customer_uid, charge_retry_count, sync_payload, seats";

/** Best-effort dunning email to the customer whose renewal was declined. */
async function sendDunningEmail(
  admin: Admin,
  userId: string,
  opts: { attempt: number; final: boolean; amount: number },
): Promise<void> {
  if (!isResendConfigured()) return;
  let email: string | null = null;
  try {
    const { data } = await admin.auth.admin.getUserById(userId);
    email = data?.user?.email ?? null;
  } catch {
    email = null;
  }
  if (!email) return;

  const billingUrl = `${resolveSiteUrl()}/dashboard/settings?tab=billing`;
  const branded = renderBrandedEmail({
    heading: "בעיה בחיוב המנוי",
    tone: "warning",
    paragraphs: opts.final
      ? [
          `לא הצלחנו לחייב את הכרטיס השמור עבור המנוי (₪${opts.amount.toFixed(2)}) לאחר מספר ניסיונות.`,
          "הגישה למערכת הושהתה. כדי לחדש את המנוי, עדכן את אמצעי התשלום ובצע רכישה מחדש.",
        ]
      : [
          `לא הצלחנו לחייב את הכרטיס השמור עבור המנוי (₪${opts.amount.toFixed(2)}).`,
          `זהו ניסיון ${opts.attempt}. ננסה שוב בימים הקרובים. כדי למנוע הפסקת שירות, מומלץ לעדכן את אמצעי התשלום.`,
        ],
    cta: { label: "עדכון אמצעי תשלום", url: billingUrl },
  });
  await sendResendEmail({
    to: email,
    subject: opts.final ? "המנוי הושהה — נדרשת פעולה" : "בעיה בחיוב המנוי",
    text: branded.text,
    html: branded.html,
  });
}

async function chargeRow(
  admin: Admin,
  row: SubRow,
  kind: "trial" | "renewal",
  nowIso: string,
): Promise<string> {
  const plan = (row.plan_id as PaidPlanId) ?? "growth";
  const cadence = (row.cadence as Cadence) ?? "monthly";
  const token = (row.payplus_token ?? "").trim();
  const customerUid = (row.payplus_customer_uid ?? "").trim();
  // §12 — the renewal charges the plan PLUS the extra active users. Reading
  // `seats` off the row rather than recounting the roster here is deliberate:
  // this is the figure the customer was last told about, and a mid-period
  // roster change should reach them as a proration, not as a silently larger
  // charge on renewal day.
  const seats = Math.max(1, row.seats ?? 1);
  const amount =
    Math.round(
      (resolveChargeAmount(plan, cadence) +
        seatAmount(seats, cadence as SeatCadence)) * 100,
    ) / 100;
  const syncPayload = (row.sync_payload ?? {}) as Record<string, unknown>;

  // PayPlus rejects use_token without customer_uid, so both are required for a
  // subscription to be chargeable at all.
  if (!token || !customerUid) {
    await admin
      .from("billing_subscriptions")
      .update({
        will_renew: false,
        ...(kind === "trial"
          ? { access_level: "inactive", is_active: false, trial_active: false }
          : {}),
        sync_source: "renewal",
        sync_payload: { ...syncPayload, charge_error: "missing_token_or_customer_uid" },
      })
      .eq("team_id", row.team_id);
    // Unchargeable subscription — it stops here, so the marketing hook gets
    // the same "stopped" event a declined card would produce.
    await notifySubscriptionStopped({
      userId: row.user_id,
      plan,
      cadence,
      amount,
      reason: "payment_failed",
      detail: "missing_token_or_customer_uid",
      wasTrial: kind === "trial",
      attribution: asAttribution(syncPayload.attribution),
    });
    return "missing_token";
  }

  const charge = await chargePayplusToken({
    token,
    customerUid,
    amount,
    reference: `label-${kind}-${row.user_id}`,
  });

  const approval = describeApproval(charge.payload);
  const succeeded = charge.ok && approval.approved;

  if (!succeeded) {
    const code = approval.statusCode ?? approval.status ?? null;
    const attempt = (row.charge_retry_count ?? 0) + 1;
    const exhausted = attempt >= MAX_CHARGE_RETRIES;

    await admin
      .from("billing_subscriptions")
      .update({
        // Grace window: keep access while we retry over the next few daily
        // runs; only revoke once retries are exhausted.
        ...(exhausted
          ? {
              access_level: "inactive",
              is_active: false,
              trial_active: false,
              will_renew: false,
              dunning_status: "lapsed",
            }
          : { dunning_status: "retrying" }),
        charge_retry_count: attempt,
        last_dunning_at: nowIso,
        sync_source: "renewal",
        sync_payload: {
          ...syncPayload,
          charge_failed_at: nowIso,
          charge_response: code,
          charge_attempt: attempt,
        },
      })
      .eq("team_id", row.team_id);

    // Dunning email is best-effort and must not fail the cron.
    try {
      await sendDunningEmail(admin, row.user_id, { attempt, final: exhausted, amount });
    } catch (err) {
      console.error(
        "charge-payplus: dunning email failed",
        err instanceof Error ? err.message : err,
      );
    }

    // Marketing hook — only once the grace window is over. Mid-dunning
    // retries aren't a "stopped" subscription yet; the next run may recover it.
    if (exhausted) {
      await notifySubscriptionStopped({
        userId: row.user_id,
        plan,
        cadence,
        amount,
        reason: "payment_failed",
        detail: code ? String(code) : null,
        wasTrial: kind === "trial",
        attribution: asAttribution(syncPayload.attribution),
      });
    }

    return `charge_failed:${code ?? "unknown"}${exhausted ? ":lapsed" : `:retry${attempt}`}`;
  }

  const transactionUid = extractTransactionUid(charge.payload);

  await admin
    .from("billing_subscriptions")
    .update({
      access_level: "active",
      is_active: true,
      trial_active: false,
      will_renew: true,
      period_type: periodTypeFor(cadence),
      product_identifier: resolveProductIdentifier(plan, cadence),
      amount,
      expires_at: expiresAtFor(cadence),
      trial_ends_at: null,
      last_transaction_index: transactionUid,
      // Any successful charge clears an in-progress dunning cycle.
      charge_retry_count: 0,
      dunning_status: null,
      sync_source: "renewal",
      sync_payload: {
        ...syncPayload,
        last_charge_at: nowIso,
        last_charge_amount: amount,
        last_transaction_uid: transactionUid,
      },
    })
    .eq("team_id", row.team_id);

  // Record an invoice (completed checkout session) for history.
  const { data: invRow } = await admin
    .from("payplus_checkout_sessions")
    .insert({
      user_id: row.user_id,
      team_id: row.team_id,
      plan_id: plan,
      cadence,
      checkout_mode: "renewal",
      status: "complete",
      amount_total: amount,
      currency: "ILS",
      payplus_transaction_uid: transactionUid,
      payplus_token: token,
      payplus_customer_uid: customerUid,
      raw_payload: charge.payload as Record<string, unknown>,
      completed_at: nowIso,
    })
    .select("id")
    .single();

  if (invRow?.id) {
    try {
      await issueTaxInvoiceForSession(invRow.id as string, "payplus_checkout_sessions");
    } catch (err) {
      console.warn("charge-payplus: tax invoice issue failed", invRow.id, err);
    }
  }

  // Marketing hook — a trial's first real charge and every later renewal are
  // both "paid"; `payment_type` tells the scenario which.
  await notifySubscriptionPaid({
    userId: row.user_id,
    plan,
    cadence,
    amount,
    paymentType: kind === "trial" ? "trial_conversion" : "renewal",
    transactionId: transactionUid,
    attribution: asAttribution(syncPayload.attribution),
  });

  // Meta revenue event (success branch only, per brief guideline #4). Trial
  // conversion → InitialPayment; renewal → Purchase. Attribution rides in
  // sync_payload; email/phone still match without it.
  {
    const attribution = asAttribution(syncPayload.attribution);
    const user = metaUser(row.user_id, await fetchUserContact(row.user_id), attribution);
    const productIdentifier = resolveProductIdentifier(plan, cadence);
    const txnId = transactionUid ?? `${kind}-${row.user_id}-${nowIso}`;
    if (kind === "trial") {
      await emitInitialPayment({
        transactionId: txnId,
        user,
        attribution,
        contentId: productIdentifier,
        value: amount,
      });
    } else {
      await emitPurchase({
        transactionId: txnId,
        user,
        attribution,
        productIdentifier,
        value: amount,
      });
    }
  }

  return "charged";
}

async function handle(req: Request) {
  if (!authorized(req)) {
    return new Response("unauthorized", { status: 401 });
  }
  const admin = tryCreateAdminClient();
  if (!admin) {
    return NextResponse.json(
      { ok: false, error: "SUPABASE_SERVICE_ROLE_KEY not configured" },
      { status: 500 },
    );
  }

  const nowIso = new Date().toISOString();
  const results: Array<{ userId: string; kind: string; status: string }> = [];

  const { data: trials } = await admin
    .from("billing_subscriptions")
    .select(SELECT)
    .eq("store", "payplus")
    .eq("trial_active", true)
    .eq("will_renew", true)
    .lte("trial_ends_at", nowIso);

  for (const row of (trials ?? []) as SubRow[]) {
    try {
      const status = await chargeRow(admin, row, "trial", nowIso);
      results.push({ userId: row.user_id, kind: "trial", status });
    } catch (error) {
      await reportError(error, {
        where: "charge-payplus",
        tags: { kind: "trial" },
        extra: { userId: row.user_id },
      });
      results.push({ userId: row.user_id, kind: "trial", status: "error" });
    }
  }

  const { data: renewals } = await admin
    .from("billing_subscriptions")
    .select(SELECT)
    .eq("store", "payplus")
    .eq("access_level", "active")
    .eq("trial_active", false)
    .eq("will_renew", true)
    .lte("expires_at", nowIso);

  for (const row of (renewals ?? []) as SubRow[]) {
    try {
      const status = await chargeRow(admin, row, "renewal", nowIso);
      results.push({ userId: row.user_id, kind: "renewal", status });
    } catch (error) {
      await reportError(error, {
        where: "charge-payplus",
        tags: { kind: "renewal" },
        extra: { userId: row.user_id },
      });
      results.push({ userId: row.user_id, kind: "renewal", status: "error" });
    }
  }

  return NextResponse.json({
    ok: true,
    processed: results.length,
    results,
    checkedAt: nowIso,
  });
}

export async function GET(req: Request) {
  return handle(req);
}
export async function POST(req: Request) {
  return handle(req);
}
