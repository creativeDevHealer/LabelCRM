import { UsersView } from "@/components/dashboard/UsersView";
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

async function readCurrentUserEmail(): Promise<string> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  return (claims?.claims?.email as string | undefined) ?? "";
}

export default async function UsersPage() {
  // Spec 8 §21 — the claims read, the billing check and the two lists used to
  // run one after another. Both lists gate themselves (empty for a team
  // without read access), so all three reads start together.
  const [currentUserEmail, members, roles] = await Promise.all([
    readCurrentUserEmail(),
    listTeamMembers(),
    listTeamRoles(),
  ]);
  return (
    <UsersView
      initialMembers={members}
      initialRoles={roles}
      currentUserEmail={currentUserEmail}
    />
  );
}
