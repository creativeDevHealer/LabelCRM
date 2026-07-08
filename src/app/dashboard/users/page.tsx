import { UsersView } from "@/components/dashboard/UsersView";
import { billingReadAllowed } from "@/lib/billing/access";
import { listTeamMembers, listTeamRoles } from "@/lib/db/team";
import { createClient } from "@/lib/supabase/server";

/* ===========================================================================
 * /dashboard/users — the legacy users directory.
 *
 * Phase 1 originally rendered a TeamManagementCard above this view to
 * expose the invite + pending-invitations flow. That card was removed
 * per user request — the legacy UsersView is the single users page
 * surface again. Invitation infrastructure (server actions, accept
 * page, team switcher) is still live; the invite happens
 * automatically when the admin adds a new user via the dialog.
 *
 * `currentUserEmail` is passed in so the dialog can recognize the
 * workspace owner's own row and lock the role selector + mirror name /
 * avatar updates back to the profile.
 * ========================================================================= */

export default async function UsersPage() {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const currentUserEmail =
    (claims?.claims?.email as string | undefined) ?? "";

  const canRead = await billingReadAllowed();
  const [members, roles] = canRead
    ? await Promise.all([listTeamMembers(), listTeamRoles()])
    : [[], []];
  return (
    <UsersView
      initialMembers={members}
      initialRoles={roles}
      currentUserEmail={currentUserEmail}
    />
  );
}
