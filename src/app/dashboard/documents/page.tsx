import { DocumentsView } from "@/components/dashboard/DocumentsView";
import { listDocuments } from "@/lib/db/documents";
import { listContacts } from "@/lib/db/contacts";
import { listPipelineItems, listPipelines } from "@/lib/db/pipelines";
import { listTasks } from "@/lib/db/tasks";
import { getCurrentProfile } from "@/lib/db/profile";

export default async function DocumentsPage() {
  // Spec 8 §21 — one parallel round. Every list gates itself (empty list for
  // a team without read access), so the separate billing await that used to
  // run first only held back the profile read.
  const [documents, contacts, pipelines, opportunities, tasks, profile] =
    await Promise.all([
      listDocuments(),
      listContacts(),
      listPipelines(),
      listPipelineItems(),
      listTasks(),
      getCurrentProfile(),
    ]);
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
