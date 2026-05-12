import { createClient } from "@/lib/supabase/server";

export type Profile = {
  id: string;
  full_name: string | null;
  company_name: string | null;
  occupation: string | null;
  occupation_other: string | null;
  client_volume: string | null;
  main_goal: string | null;
  lead_sources: string[] | null;
  onboarding_completed: boolean;
  created_at: string;
  updated_at: string;
};

/** Subset of Profile that the client may update directly. */
export type ProfileUpdate = Partial<
  Omit<Profile, "id" | "created_at" | "updated_at">
>;

/**
 * Fetch the current user's profile row. Returns null if no user is signed in
 * or the row doesn't exist yet (e.g. the post-signup trigger hasn't fired).
 */
export async function getCurrentProfile(): Promise<Profile | null> {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (!userId) return null;

  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();

  if (error || !data) return null;
  return data as Profile;
}

/**
 * Update fields on the current user's profile. RLS allows users to update
 * their own row only. Returns the Supabase error message if anything failed.
 */
export async function updateCurrentProfile(
  patch: ProfileUpdate,
): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (!userId) return { error: "לא מחובר" };

  const { error } = await supabase
    .from("profiles")
    .update(patch)
    .eq("id", userId);

  if (error) return { error: error.message };
  return {};
}
