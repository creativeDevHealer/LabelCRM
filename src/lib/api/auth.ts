/**
 * Public REST API authentication via personal API keys.
 *
 * Clients send `Authorization: Bearer <secret>` where secret is the 64-char
 * hex shown once at key creation. We hash with SHA-256 and look up the row in
 * `api_keys` (service-role, since there's no user session on these routes).
 *
 * Server-only.
 */

import { createHash } from "node:crypto";
import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { billingEnforced } from "@/lib/billing/access";
import { personalTeamId } from "@/lib/billing/team-scope";
import { subscriptionGrantsAccess, type BillingSubscription } from "@/lib/db/billing-types";

export type ApiAuthContext = {
  userId: string;
  keyId: string;
  /** Team the key targets (selected when the key was created). Null only
   *  for keys minted before the team_id column existed — callers fall
   *  back to user_id scoping, preserving old behaviour. */
  teamId: string | null;
};

const BEARER_RE = /^Bearer\s+(.+)$/i;

function hashKey(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

/** Validate a Bearer token. Returns auth context or null. */
export async function authenticateApiKey(
  request: Request,
): Promise<ApiAuthContext | null> {
  const header = request.headers.get("authorization") ?? "";
  const m = header.match(BEARER_RE);
  if (!m?.[1]?.trim()) return null;
  const secret = m[1].trim();
  if (secret.length < 32) return null;

  const admin = tryCreateAdminClient();
  if (!admin) return null;

  const keyHash = hashKey(secret);
  const { data, error } = await admin
    .from("api_keys")
    .select("id, workspace_user_id, team_id")
    .eq("key_hash", keyHash)
    .is("revoked_at", null)
    .maybeSingle();

  if (error || !data) return null;

  const userId = data.workspace_user_id as string;
  const keyId = data.id as string;
  const teamId = (data.team_id as string | null) ?? null;

  if (billingEnforced()) {
    // Subscriptions are keyed by team. An API key scoped to a team is gated
    // by that team's plan; a legacy key without one falls back to the
    // workspace user's personal team, where the migration placed their
    // existing subscription.
    const billingTeamId = teamId ?? (await personalTeamId(admin, userId));
    const { data: subRow } = billingTeamId
      ? await admin
          .from("billing_subscriptions")
          .select(
            "plan_id, cadence, access_level, is_active, trial_active, will_renew, period_type, amount, currency, expires_at, trial_ends_at, last_transaction_index, card_last4, card_brand",
          )
          .eq("team_id", billingTeamId)
          .maybeSingle()
      : { data: null };
    const sub: BillingSubscription | null = subRow
      ? {
          planId: subRow.plan_id as BillingSubscription["planId"],
          cadence: subRow.cadence as BillingSubscription["cadence"],
          accessLevel: subRow.access_level as BillingSubscription["accessLevel"],
          isActive: Boolean(subRow.is_active),
          trialActive: Boolean(subRow.trial_active),
          willRenew: Boolean(subRow.will_renew),
          periodType: subRow.period_type as BillingSubscription["periodType"],
          amount: subRow.amount == null ? null : Number(subRow.amount),
          currency: (subRow.currency as string) ?? "ILS",
          expiresAt: (subRow.expires_at as string) ?? null,
          trialEndsAt: (subRow.trial_ends_at as string) ?? null,
          lastTransactionIndex: (subRow.last_transaction_index as string) ?? null,
          cardLast4: (subRow.card_last4 as string) ?? null,
          cardBrand: (subRow.card_brand as string) ?? null,
        }
      : null;
    if (!subscriptionGrantsAccess(sub)) return null;
  }

  void admin
    .from("api_keys")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", keyId);

  return { userId, keyId, teamId };
}

export function apiUnauthorized(): Response {
  return Response.json({ error: "unauthorized" }, { status: 401 });
}

export function apiBadRequest(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}
