import { ContactsView } from "@/components/dashboard/ContactsView";
import { listContacts } from "@/lib/db/contacts";
import { createClient } from "@/lib/supabase/server";

export default async function ContactsPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub ?? "";

  const contacts = await listContacts();
  return <ContactsView initialContacts={contacts} userId={userId} />;
}
