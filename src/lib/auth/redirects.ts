import type { User } from "@supabase/supabase-js";
import { POST_SIGNUP_ONBOARDING_START } from "@/lib/onboarding/funnel";

/**
 * Single source of truth for "where should this user go after authenticating?"
 * Used by login/OAuth/verify flows and the proxy.
 */
export function postAuthDestination(user: User | null, fallback = "/login") {
  if (!user) return fallback;
  const completed = user.user_metadata?.onboarding_completed === true;
  // Dev Corrections 13: the questionnaire now comes BEFORE Sign Up, so a
  // fresh account continues at the import step, not back at the start.
  return completed ? "/dashboard" : POST_SIGNUP_ONBOARDING_START;
}
