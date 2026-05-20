import { ContactsView } from "@/components/dashboard/ContactsView";
import { listContacts } from "@/lib/db/contacts";

export default async function ContactsPage() {
  const contacts = await listContacts();
  return <ContactsView initialContacts={contacts} />;
}
