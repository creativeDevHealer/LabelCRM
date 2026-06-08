import { PipelinesView } from "@/components/dashboard/PipelinesView";
import {
  ensureDefaultPipeline,
  listPipelineItems,
  listPipelines,
} from "@/lib/db/pipelines";
import { listContacts } from "@/lib/db/contacts";
import { listTasks } from "@/lib/db/tasks";
import { getCurrentProfile } from "@/lib/db/profile";

export default async function PipelinePage() {
  // Make sure a default pipeline exists so the first visit has something to
  // render. Subsequent loads short-circuit since the helper checks first.
  await ensureDefaultPipeline();

  const [pipelines, items, contacts, tasks, profile] = await Promise.all([
    listPipelines(),
    listPipelineItems(),
    listContacts(),
    listTasks(),
    getCurrentProfile(),
  ]);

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
