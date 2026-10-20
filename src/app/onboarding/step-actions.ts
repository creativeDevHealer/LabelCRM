"use server";

import { createClient } from "@/lib/supabase/server";
import { trackEvent } from "@/lib/analytics/events";
import { ONBOARDING_FUNNEL } from "@/lib/onboarding/funnel";

/** The step names this action accepts: the funnel's own routes, last segment.
 *  A server action is a public endpoint, so the step is never free text. */
const STEPS = new Set(ONBOARDING_FUNNEL.map((route) => route.split("/").pop()!));

/**
 * Record that the signed-in user opened an onboarding page — the console's
 * drop-off-by-page view (lib/superadmin/queries `loadJourney`). Called from
 * the browser on mount rather than from the page's server render, because a
 * <Link> prefetch renders the next page on the server and would count a visit
 * that never happened.
 */
export async function trackOnboardingStepAction(step: string): Promise<void> {
  if (!STEPS.has(step)) return;
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub as string | undefined;
  if (!userId) return;
  await trackEvent({
    type: "onboarding_step_viewed",
    userId,
    source: "web",
    metadata: { step },
  });
}
