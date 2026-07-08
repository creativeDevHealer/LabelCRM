import { PipelinesView } from "@/components/dashboard/PipelinesView";
import { billingReadAllowed } from "@/lib/billing/access";
import {
  ensureDefaultPipeline,
  listPipelineItems,
  listPipelines,
} from "@/lib/db/pipelines";
import { listContacts } from "@/lib/db/contacts";
import { listTasks } from "@/lib/db/tasks";
import { getCurrentProfile } from "@/lib/db/profile";

export default async function PipelinePage() {
  const canRead = await billingReadAllowed();
  if (canRead) {
    await ensureDefaultPipeline();
  }

  const [pipelines, items, contacts, tasks, profile] = canRead
    ? await Promise.all([
        listPipelines(),
        listPipelineItems(),
        listContacts(),
        listTasks(),
        getCurrentProfile(),
      ])
    : [[], [], [], [], await getCurrentProfile()];

  return (
    <PipelinesView
      initialPipelines={pipelines}
      initialItems={items}
      linkableContacts={contacts}
      tasks={tasks}
      currentUser={profile?.full_name?.trim() || "אני"}
    />
  );
}
