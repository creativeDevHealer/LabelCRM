import { TasksView } from "@/components/dashboard/TasksView";
import { billingReadAllowed } from "@/lib/billing/access";
import { listContacts } from "@/lib/db/contacts";
import { listTasks } from "@/lib/db/tasks";
import { listPipelineItems, listPipelines } from "@/lib/db/pipelines";
import { getCurrentProfile } from "@/lib/db/profile";
import { listTeamMembers } from "@/lib/db/team";

export default async function TasksPage() {
  const canRead = await billingReadAllowed();
  const [tasks, contacts, pipelines, opportunities, members, profile] = canRead
    ? await Promise.all([
        listTasks(),
        listContacts(),
        listPipelines(),
        listPipelineItems(),
        listTeamMembers(),
        getCurrentProfile(),
      ])
    : [[], [], [], [], [], await getCurrentProfile()];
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
      pipelines={pipelines}
      opportunities={opportunities}
      currentUser={profile?.full_name?.trim() || "אני"}
      assigneeAvatars={assigneeAvatars}
    />
  );
}
