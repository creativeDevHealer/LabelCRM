/**
 * Keep the billed seat quantity in step with the roster — Dev Corrections §12,
 * BUG-005.
 *
 * Lifted out of `syncSeatsAction` so paths that are not "the owner, inside
 * their current team" can reconcile too: an invitee accepting (they are not
 * the owner and the team is not yet their current one), and a member removed
 * from the team-switcher dialog (the team there is passed explicitly).
 *
 * The rule is the same everywhere: recount, compare with what the provider was
 * last told, push the difference, and only then store it. Storing a count the
 * provider rejected would leave the workspace permanently mis-billed with
 * nothing left to notice the divergence.
 *
 * Server-only (service-role client).
 */

import { revalidatePath } from "next/cache";
import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { teamActiveSeats, type Cadence } from "@/lib/entitlements/seats";
import { isStripeConfigured } from "@/lib/stripe/config";
import { syncStripeSeats } from "@/lib/stripe/subscription";

type AdminClient = NonNullable<ReturnType<typeof tryCreateAdminClient>>;

export type SeatSyncResult = {
  seats?: number;
  changed?: boolean;
  error?: string;
};

export async function reconcileTeamSeats(
  admin: AdminClient,
  teamId: string,
): Promise<SeatSyncResult> {
  const seats = await teamActiveSeats(admin, teamId);

  const { data: sub } = await admin
    .from("billing_subscriptions")
    .select("seats, cadence, stripe_subscription_id")
    .eq("team_id", teamId)
    .maybeSingle<{
      seats: number | null;
      cadence: string | null;
      stripe_subscription_id: string | null;
    }>();

  if (!sub) return { seats, changed: false };
  if ((sub.seats ?? 1) === seats) return { seats, changed: false };

  if (isStripeConfigured() && sub.stripe_subscription_id) {
    const cadence: Cadence = sub.cadence === "yearly" ? "yearly" : "monthly";
    const res = await syncStripeSeats(sub.stripe_subscription_id, cadence, seats);
    if (res.error) return { error: "עדכון מספר המשתמשים בחיוב נכשל." };
  }

  const { error } = await admin
    .from("billing_subscriptions")
    .update({ seats })
    .eq("team_id", teamId);
  if (error) return { error: error.message };

  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard/users");
  return { seats, changed: true };
}

/**
 * Fire-and-forget flavour for roster mutations. Never throws and never fails
 * the caller: a Stripe hiccup must not make "accept invitation" or "remove
 * member" fail. The count is reconciled again on the next roster edit.
 */
export async function reconcileTeamSeatsBestEffort(
  teamId: string,
): Promise<void> {
  try {
    const admin = tryCreateAdminClient();
    if (!admin) return;
    const res = await reconcileTeamSeats(admin, teamId);
    if (res.error) console.error("[seats] reconcile failed", teamId, res.error);
  } catch (err) {
    console.error(
      "[seats] reconcile threw",
      teamId,
      err instanceof Error ? err.message : String(err),
    );
  }
}
