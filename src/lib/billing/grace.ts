/**
 * "Skip and pay later" grants — data access + the product's metering policy.
 *
 * Background: onboarding's last step asks for a card immediately after the user
 * has uploaded and imported their customer spreadsheet. A team that actually
 * imported data may instead enter the product now and pay later; access is
 * metered so "later" cannot mean "never".
 *
 * The two constants below ARE the policy. They are passed to the grant rpc
 * rather than baked into the schema so they can be re-tuned for new signups
 * without a migration — existing grants keep the limit they were issued with,
 * which is the honest behaviour when a user was shown a number up front.
 *
 * Server-only.
 */

import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamId } from "@/lib/db/teams";
import type { BillingGrace } from "@/lib/db/billing-types";

export type { BillingGrace } from "@/lib/db/billing-types";

/**
 * Meaningful actions a grace team may perform before the paywall returns.
 *
 * "Meaningful" is defined by the mutation gate (`billingGateError`), i.e. every
 * server action that writes CRM data: creating a contact, moving a deal,
 * sending a document for signature. Reads, navigation and marking notifications
 * as read are not charged.
 *
 * 30 is set to comfortably cover a first real session — reviewing the import,
 * fixing a few records, creating the first tasks and deals — and to run out
 * during the second or third, while the product has visibly done work for them.
 */
export const GRACE_ACTION_LIMIT = 30;

/**
 * Calendar backstop. Without it an idle team keeps free access forever, since
 * the action budget only advances when they actually use the product.
 */
export const GRACE_DAYS = 14;

type GraceRow = {
  actions_used: number;
  action_limit: number;
  imported_contacts: number;
  granted_at: string;
  expires_at: string;
  exhausted_at: string | null;
  active: boolean;
};

function rowToGrace(r: GraceRow): BillingGrace {
  return {
    actionsUsed: Number(r.actions_used) || 0,
    actionLimit: Number(r.action_limit) || 0,
    importedContacts: Number(r.imported_contacts) || 0,
    grantedAt: r.granted_at,
    expiresAt: r.expires_at,
    exhaustedAt: r.exhausted_at,
    active: r.active === true,
  };
}

/** The grant governing the team the caller is working in, or null when that
 *  team never took one. Includes spent/expired grants — callers that only care
 *  about access must read `.active`, not the mere presence of a row. */
export async function getCurrentGrace(): Promise<BillingGrace | null> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("billing_grace", {
    p_team_id: teamId,
  });
  if (error) return null;
  const row = (data as GraceRow[] | null)?.[0];
  return row ? rowToGrace(row) : null;
}

/**
 * Issue the caller's team a grant. Returns false when they aren't eligible —
 * no imported contacts, no owned team, already subscribed, or already granted.
 *
 * Eligibility is decided inside the rpc, not here: this is reached from a
 * button the user controls, so the server must not take the client's word for
 * having imported anything.
 */
export async function grantGrace(): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("grant_billing_grace", {
    p_action_limit: GRACE_ACTION_LIMIT,
    p_grace_days: GRACE_DAYS,
  });
  if (error) {
    console.error("[billing] grant_billing_grace failed", error.message);
    return false;
  }
  return data === true;
}

/**
 * Charge one action against the current team's grant.
 *
 * Returns true when the grant covered this action — including the action that
 * spent the last unit, which is deliberately allowed to complete rather than
 * failing mid-flow. Returns false when there is no live grant, which is what
 * tells the gate to fall through to the paywall.
 */
export async function consumeGraceAction(): Promise<boolean> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return false;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("consume_billing_grace_action", {
    p_team_id: teamId,
  });
  if (error) {
    // Fail closed: an unwritable counter must not become unlimited access.
    console.error("[billing] consume_billing_grace_action failed", error.message);
    return false;
  }
  // The rpc updates zero rows when the grant is missing, spent or expired.
  return ((data as unknown[] | null)?.length ?? 0) > 0;
}
