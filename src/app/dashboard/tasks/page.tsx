import { TasksView } from "@/components/dashboard/TasksView";
import { listContacts } from "@/lib/db/contacts";
import { listTasks } from "@/lib/db/tasks";
import { getCurrentProfile } from "@/lib/db/profile";

export default async function TasksPage() {
  const [tasks, contacts, profile] = await Promise.all([
    listTasks(),
    listContacts(),
    getCurrentProfile(),
  ]);
  return (
    <TasksView
      initialTasks={tasks}
      linkableContacts={contacts}
      currentUser={profile?.full_name?.trim() || "אני"}
    />
  );
}
