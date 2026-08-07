"use server";

/**
 * The "skip and pay later" escape hatch on the onboarding paywall.
 *
 * Only offered to users who just handed us their customer list: asking that
 * user for a card before they have seen a single imported row reads as holding
 * their data hostage. Everyone else — including anyone who skipped the upload
 * step — goes through the normal paywall.
 *
 * Both actions are exempt from the billing gate by design (see the exempt list
 * in lib/billing/access.ts): they exist precisely to be reachable without a
 * subscription.
 */

import { createClient } from "@/lib/supabase/server";
import { GRACE_ACTION_LIMIT, GRACE_DAYS, grantGrace } from "@/lib/billing/grace";
import { billingEnforced } from "@/lib/billing/access";

export type SkipEligibility = {
  /** Whether to render the skip control at all. */
  eligible: boolean;
  /** Contacts the user just imported — shown in the skip copy so the offer
   *  names the thing it is compensating for. */
  importedContacts: number;
  actionLimit: number;
  graceDays: number;
};

const INELIGIBLE: SkipEligibility = {
  eligible: false,
  importedContacts: 0,
  actionLimit: GRACE_ACTION_LIMIT,
  graceDays: GRACE_DAYS,
};

/**
 * Whether this user may skip payment for now.
 *
 * Answered from their team's contact rows rather than from anything the client
 * remembers about the upload: the plan step is reached by redirect, and a draft
 * in localStorage is not evidence that an import happened.
 *
 * When billing is not enforced at all there is no paywall to escape, so the
 * control stays hidden rather than offering a meaningless choice.
 */
export async function skipEligibilityAction(): Promise<SkipEligibility> {
  if (!billingEnforced()) return INELIGIBLE;

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) return INELIGIBLE;

  // RLS scopes this to the caller's readable teams, which during onboarding is
  // their own and only team.
  const { count, error } = await supabase
    .from("contacts")
    .select("id", { count: "exact", head: true });
  if (error) return INELIGIBLE;

  const importedContacts = count ?? 0;
  return {
    eligible: importedContacts > 0,
    importedContacts,
    actionLimit: GRACE_ACTION_LIMIT,
    graceDays: GRACE_DAYS,
  };
}

/**
 * Take the grant and let the user into the product.
 *
 * The rpc behind `grantGrace` re-checks eligibility server-side, so a crafted
 * call from someone who imported nothing gets `granted: false` and stays on the
 * paywall.
 */
export async function skipPaymentAction(): Promise<{
  granted: boolean;
  error?: string;
}> {
  if (!billingEnforced()) return { granted: true };

  const granted = await grantGrace();
  if (!granted) {
    return {
      granted: false,
      error: "לא ניתן לדלג על התשלום בשלב זה. יש לבחור מסלול כדי להמשיך.",
    };
  }
  return { granted: true };
}
