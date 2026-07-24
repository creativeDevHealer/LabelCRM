/**
 * Server-side helpers for assembling Meta CAPI user data. Server-only.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";

/** Look up the auth email + profile phone for a user, for advanced matching. */
export async function fetchUserContact(
  userId: string,
): Promise<{ email: string | null; phone: string | null }> {
  const admin = tryCreateAdminClient();
  if (!admin) return { email: null, phone: null };
  try {
    const [{ data: profile }, userRes] = await Promise.all([
      admin
        .from("profiles")
        .select("phone")
        .eq("id", userId)
        .maybeSingle<{ phone: string | null }>(),
      admin.auth.admin.getUserById(userId),
    ]);
    return {
      email: userRes.data.user?.email ?? null,
      phone: profile?.phone ?? null,
    };
  } catch {
    return { email: null, phone: null };
  }
}
