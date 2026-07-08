import { ContactsView } from "@/components/dashboard/ContactsView";
import { billingReadAllowed } from "@/lib/billing/access";
import { listContacts } from "@/lib/db/contacts";
import { listPipelineItems, listPipelines } from "@/lib/db/pipelines";
import { listTasks } from "@/lib/db/tasks";
import { createClient } from "@/lib/supabase/server";

export default async function ContactsPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub ?? "";

  // Pull opportunities and tasks so the activity composer in the contact
  // drawer can offer @-mentions for them (in addition to contacts and team
  // members). Pipelines themselves are still loaded for filter dropdowns
  // and entity link fields elsewhere in the view.
  const canRead = await billingReadAllowed();
  const [contacts, pipelines, opportunities, tasks] = canRead
    ? await Promise.all([
        listContacts(),
        listPipelines(),
        listPipelineItems(),
        listTasks(),
      ])
    : [[], [], [], []];
  return (
    <ContactsView
      initialContacts={contacts}
      pipelines={pipelines}
      opportunities={opportunities}
      tasks={tasks}
      userId={userId}
    />
  );
}
