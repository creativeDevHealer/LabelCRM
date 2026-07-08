import { TasksView } from "@/components/dashboard/TasksView";
import { billingReadAllowed } from "@/lib/billing/access";
import { listContacts } from "@/lib/db/contacts";
import { listTasks } from "@/lib/db/tasks";
import { listPipelineItems, listPipelines } from "@/lib/db/pipelines";
import { getCurrentProfile } from "@/lib/db/profile";

export default async function TasksPage() {
  const canRead = await billingReadAllowed();
  const [tasks, contacts, pipelines, opportunities, profile] = canRead
    ? await Promise.all([
        listTasks(),
        listContacts(),
        listPipelines(),
        listPipelineItems(),
        getCurrentProfile(),
      ])
    : [[], [], [], [], await getCurrentProfile()];
  return (
    <TasksView
      initialTasks={tasks}
      linkableContacts={contacts}
      pipelines={pipelines}
      opportunities={opportunities}
      currentUser={profile?.full_name?.trim() || "אני"}
    />
  );
}
