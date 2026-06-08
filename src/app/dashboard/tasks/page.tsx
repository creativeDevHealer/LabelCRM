import { TasksView } from "@/components/dashboard/TasksView";
import { listContacts } from "@/lib/db/contacts";
import { listTasks } from "@/lib/db/tasks";
import { listPipelineItems, listPipelines } from "@/lib/db/pipelines";
import { getCurrentProfile } from "@/lib/db/profile";

export default async function TasksPage() {
  const [tasks, contacts, pipelines, opportunities, profile] =
    await Promise.all([
      listTasks(),
      listContacts(),
      listPipelines(),
      listPipelineItems(),
      getCurrentProfile(),
    ]);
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
