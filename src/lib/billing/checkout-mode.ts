/**
 * Checkout-mode resolution that knows whether THIS person still has a trial.
 *
 * `resolveCheckoutMode` in lib/tranzila/config is sync and env-only: with
 * `TRANZILA_TRIAL_ENABLED=true` it answers "trial" for everybody, because it
 * has no database to ask. That default is wrong for the one person it matters
 * most for — someone who already spent their one lifetime trial. Left
 * unchecked it produced a dead end: the checkout refused the trial and the
 * user could not pay at all.
 *
 * The rule here turns on whether the caller ASKED for a trial or merely let
 * the env flag pick one:
 *
 *   - forced "trial" + no trial left  → refuse. The button said "30 days
 *     free"; charging ₪49.90 instead would be a bait-and-switch.
 *   - auto-selected trial + no trial left → downgrade to "immediate". Nothing
 *     was promised, so just sell them the plan.
 *   - anything else → unchanged.
 *
 * This is a UX guard, not the security boundary. The atomic one is
 * `claimTrialGrant` in lib/billing/provision, which returns `trial_unavailable`
 * and provisions nothing if two checkouts race for the same grant.
 *
 * Server-only.
 */

import { resolveCheckoutMode, type CheckoutMode } from "@/lib/tranzila/config";
import { trialAvailable } from "@/lib/db/billing";

export const TRIAL_ALREADY_USED_MESSAGE =
  "כבר נוצלה תקופת הניסיון החינם שלך. ניתן להתחיל מנוי בתשלום.";

export type ResolvedCheckoutMode =
  | { ok: true; mode: CheckoutMode }
  | { ok: false; error: string };

export async function resolveCheckoutModeForUser(
  force?: CheckoutMode,
): Promise<ResolvedCheckoutMode> {
  const mode = resolveCheckoutMode(force);
  if (mode !== "trial") return { ok: true, mode };
  if (await trialAvailable()) return { ok: true, mode };
  return force === "trial"
    ? { ok: false, error: TRIAL_ALREADY_USED_MESSAGE }
    : { ok: true, mode: "immediate" };
}
