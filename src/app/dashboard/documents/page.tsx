import { DocumentsView } from "@/components/dashboard/DocumentsView";
import { billingReadAllowed } from "@/lib/billing/access";
import { listDocuments } from "@/lib/db/documents";
import { listContacts } from "@/lib/db/contacts";
import { listPipelineItems, listPipelines } from "@/lib/db/pipelines";
import { listTasks } from "@/lib/db/tasks";
import { getCurrentProfile } from "@/lib/db/profile";

export default async function DocumentsPage() {
  const canRead = await billingReadAllowed();
  const [documents, contacts, pipelines, opportunities, tasks, profile] =
    canRead
      ? await Promise.all([
          listDocuments(),
          listContacts(),
          listPipelines(),
          listPipelineItems(),
          listTasks(),
          getCurrentProfile(),
        ])
      : [[], [], [], [], [], await getCurrentProfile()];
  return (
    <DocumentsView
      initialDocuments={documents}
      linkableContacts={contacts}
      pipelines={pipelines}
      opportunities={opportunities}
      tasks={tasks}
      currentUser={profile?.full_name?.trim() || "אני"}
    />
  );
}
