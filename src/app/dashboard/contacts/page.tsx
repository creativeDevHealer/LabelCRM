import { ContactsView } from "@/components/dashboard/ContactsView";
import { listContactStatuses } from "@/lib/db/contact-statuses";
import {
  getContactMeetingCounts,
  getContactOpenTaskCounts,
  listContacts,
} from "@/lib/db/contacts";
import { listPipelines, listProjectLinks } from "@/lib/db/pipelines";
import { createClient } from "@/lib/supabase/server";
import { currentTeamHasLeadSource } from "@/lib/db/dashboard-setup";

export default async function ContactsPage() {
  const supabase = await createClient();

  // Spec 8 §21 — one parallel round, and only what the first paint shows.
  //
  // This used to load every project and every task in the team (full rows)
  // so the contact drawer's @-mention picker could offer them and the kanban
  // cards could count them. Now:
  //   - projects: the light link rows (id, board, title, contact) behind the
  //     "פרויקטים מקושרים" column, its picker and the cards' project count;
  //   - tasks: counted per contact on the server, for the cards' task chip;
  //   - the full task and project lists load in the browser the first time a
  //     drawer needs them (lib/crm-lazy-lists), shared between drawers.
  //
  // No page-level billing await: every read gates itself (crmReadAllowed →
  // empty for a team without read access) through the same per-request
  // memoized check.
  const [
    claims,
    contacts,
    pipelines,
    projectLinks,
    contactStatuses,
    meetingCounts,
    openTaskCounts,
    hasLeadSource,
  ] = await Promise.all([
    supabase.auth.getClaims(),
    listContacts(),
    // Board names for the project picker + the drawer's "new project" dialog.
    listPipelines(),
    listProjectLinks(),
    // Dev Corrections §6 — configured statuses drive the table's status
    // dropdown + the kanban columns in ContactsView.
    listContactStatuses(),
    // Lee §6 — the kanban card relation chips.
    getContactMeetingCounts(),
    getContactOpenTaskCounts(),
    // QA 29-09 §9 — drives the lead-source button's emphasis.
    currentTeamHasLeadSource(),
  ]);
  const userId = claims.data?.claims?.sub ?? "";

  return (
    <ContactsView
      initialContacts={contacts}
      initialStatuses={contactStatuses}
      pipelines={pipelines}
      projectLinks={projectLinks}
      openTaskCounts={openTaskCounts}
      meetingCounts={meetingCounts}
      userId={userId}
      hasLeadSource={hasLeadSource}
    />
  );
}
