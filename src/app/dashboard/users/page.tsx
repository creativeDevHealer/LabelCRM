import { UsersView } from "@/components/dashboard/UsersView";
import { listTeamMembers, listTeamRoles } from "@/lib/db/team";

export default async function UsersPage() {
  const [members, roles] = await Promise.all([
    listTeamMembers(),
    listTeamRoles(),
  ]);
  return <UsersView initialMembers={members} initialRoles={roles} />;
}
