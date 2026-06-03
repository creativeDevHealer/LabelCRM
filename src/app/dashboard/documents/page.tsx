import { DocumentsView } from "@/components/dashboard/DocumentsView";
import { listDocuments } from "@/lib/db/documents";
import { listContacts } from "@/lib/db/contacts";
import { getCurrentProfile } from "@/lib/db/profile";

export default async function DocumentsPage() {
  const [documents, contacts, profile] = await Promise.all([
    listDocuments(),
    listContacts(),
    getCurrentProfile(),
  ]);
  return (
    <DocumentsView
      initialDocuments={documents}
      linkableContacts={contacts}
      currentUser={profile?.full_name?.trim() || "אני"}
    />
  );
}
