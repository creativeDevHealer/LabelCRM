import { TasksView } from "@/components/dashboard/TasksView";
import { listTasks } from "@/lib/db/tasks";
import { getCurrentProfile } from "@/lib/db/profile";

export default async function TasksPage() {
  const [tasks, profile] = await Promise.all([
    listTasks(),
    getCurrentProfile(),
  ]);
  return (
    <TasksView
      initialTasks={tasks}
      currentUser={profile?.full_name?.trim() || "אני"}
    />
  );
}
