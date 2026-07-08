import { ProfileView } from "@/components/dashboard/ProfileView";
import { billingReadAllowed } from "@/lib/billing/access";
import { getCurrentProfile } from "@/lib/db/profile";
import { getNotificationPreferences } from "@/lib/db/settings";
import { DEFAULT_NOTIFICATION_PREFS } from "@/lib/db/settings-types";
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

export default async function ProfilePage() {
  const canRead = await billingReadAllowed();
  const [profile, notifications, supabase, hasPassword] = await Promise.all([
    getCurrentProfile(),
    canRead ? getNotificationPreferences() : Promise.resolve(DEFAULT_NOTIFICATION_PREFS),
    createClient(),
    hasPasswordIdentity(),
  ]);
  const { data: claims } = await supabase.auth.getClaims();
  const email = (claims?.claims?.email as string | undefined) ?? "";
  return (
    <ProfileView
      initialProfile={profile}
      initialNotifications={notifications}
      authEmail={email}
      hasPassword={hasPassword}
    />
  );
}
