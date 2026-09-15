import { TasksView } from "@/components/dashboard/TasksView";
import { listContacts } from "@/lib/db/contacts";
import { listTasks } from "@/lib/db/tasks";
import { getCurrentProfile } from "@/lib/db/profile";
import { listTeamMembers } from "@/lib/db/team";

export default async function TasksPage() {
  // Spec 8 §21 — one parallel round. The page used to await the billing read
  // check first; every list below already gates itself (crmReadAllowed →
  // empty list for a team without read access) through the same per-request
  // memoized check, so the page-level await only held back the profile read.
  //
  // Contacts stay: the table's "יישות מקושרת" chip shows the linked contact's
  // details on first paint. Boards and projects are gone — only the task
  // drawer's @-mentions used them, and the drawer now loads the project list
  // itself the first time it opens (lib/crm-lazy-lists).
  const [tasks, contacts, members, profile] = await Promise.all([
    listTasks(),
    listContacts(),
    listTeamMembers(),
    getCurrentProfile(),
  ]);
  // Tasks store `assignee` as free text (the person's name) — map roster
  // names → avatar URLs so kanban cards can render the member's photo.
  // Plain serializable object (server → client component boundary).
  const assigneeAvatars: Record<string, string> = {};
  for (const m of members) {
    const name = m.fullName.trim();
    if (name && m.avatarUrl) assigneeAvatars[name] = m.avatarUrl;
  }
  return (
    <TasksView
      initialTasks={tasks}
      linkableContacts={contacts}
      currentUser={profile?.full_name?.trim() || "אני"}
      assigneeAvatars={assigneeAvatars}
    />
  );
}
