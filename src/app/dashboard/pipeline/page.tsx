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
import { listTeamMembers } from "@/lib/db/team";

export default async function PipelinePage() {
  const canRead = await billingReadAllowed();
  if (canRead) {
    await ensureDefaultPipeline();
  }

  // The roster feeds the "מטפל" (responsible) picker. It is loaded separately
  // from `contacts` on purpose — the two lists answer different questions, and
  // conflating them is what made customers selectable as the people
  // responsible for a project.
  const [pipelines, items, contacts, tasks, members, profile] = canRead
    ? await Promise.all([
        listPipelines(),
        listPipelineItems(),
        listContacts(),
        listTasks(),
        listTeamMembers(),
        getCurrentProfile(),
      ])
    : [[], [], [], [], [], await getCurrentProfile()];

  return (
    <PipelinesView
      initialPipelines={pipelines}
      initialItems={items}
      linkableContacts={contacts}
      teamMembers={members}
      tasks={tasks}
      currentUser={profile?.full_name?.trim() || "אני"}
    />
  );
}
