import { ProfileView } from "@/components/dashboard/ProfileView";
import { getCurrentProfile } from "@/lib/db/profile";
import { getNotificationPreferences } from "@/lib/db/settings";
import { createClient } from "@/lib/supabase/server";

/**
 * Detects whether the signed-in user has a password set on their auth
 * account. Returns false when they're OAuth-only (e.g. Google) so the
 * security tab can hide the "current password" field and let them set
 * a password for the first time instead of trying to verify one that
 * doesn't exist.
 */
async function hasPasswordIdentity(): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const identities = data.user?.identities ?? [];
  // Supabase exposes one identity per provider the user has linked.
  // The "email" provider is the one that owns a password; OAuth-only
  // accounts won't have it in the list.
  return identities.some((i) => i.provider === "email");
}

async function readAuthEmail(): Promise<string> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  return (claims?.claims?.email as string | undefined) ?? "";
}

export default async function ProfilePage() {
  // Spec 8 §21 — one parallel round. The billing check used to run before the
  // fan-out and the claims read after it; `getNotificationPreferences` gates
  // itself and returns the defaults for a team without read access, exactly
  // what the page used to substitute.
  const [profile, notifications, hasPassword, email] = await Promise.all([
    getCurrentProfile(),
    getNotificationPreferences(),
    hasPasswordIdentity(),
    readAuthEmail(),
  ]);
  return (
    <ProfileView
      initialProfile={profile}
      initialNotifications={notifications}
      authEmail={email}
      hasPassword={hasPassword}
    />
  );
}
