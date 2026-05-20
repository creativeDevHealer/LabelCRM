import { createClient } from "@/lib/supabase/server";

export type ContactType = "לקוח" | "צוות" | "ספק" | "קולגה";

export type ContactStatus =
  | "חדש"
  | "בטיפול"
  | "אבוד"
  | "פעיל"
  | "ללא הצלחה"
  | "חוסר רלוונטיות";

/** App-shaped contact (camelCase, Hebrew enums) consumed by the UI. */
export type Contact = {
  id: string;
  fullName: string;
  company: string;
  type: ContactType;
  email: string;
  phone: string;
  status: ContactStatus;
  linkedProcesses: string;
  hasWhatsapp: boolean;
};

/** Fields a user may set when creating/updating a contact. */
export type ContactInput = {
  fullName: string;
  company: string;
  type: ContactType;
  email: string;
  phone: string;
  status?: ContactStatus;
  linkedProcesses?: string;
  hasWhatsapp?: boolean;
};

/** Raw DB row shape (snake_case), as returned by Supabase. */
type ContactRow = {
  id: string;
  full_name: string;
  company: string;
  type: ContactType;
  email: string;
  phone: string;
  status: ContactStatus;
  linked_processes: string;
  has_whatsapp: boolean;
};

function rowToContact(r: ContactRow): Contact {
  return {
    id: r.id,
    fullName: r.full_name,
    company: r.company,
    type: r.type,
    email: r.email,
    phone: r.phone,
    status: r.status,
    linkedProcesses: r.linked_processes,
    hasWhatsapp: r.has_whatsapp,
  };
}

const SELECT =
  "id, full_name, company, type, email, phone, status, linked_processes, has_whatsapp";

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

/**
 * All contacts for the signed-in user, newest first. Returns an empty array
 * when there is no session or on error (caller renders an empty grid).
 */
export async function listContacts(): Promise<Contact[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contacts")
    .select(SELECT)
    .order("created_at", { ascending: false });

  if (error || !data) return [];
  return (data as ContactRow[]).map(rowToContact);
}

export async function createContact(
  input: ContactInput,
): Promise<{ data?: Contact; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contacts")
    .insert({
      user_id: userId,
      full_name: input.fullName,
      company: input.company,
      type: input.type,
      email: input.email,
      phone: input.phone,
      status: input.status ?? "חדש",
      linked_processes: input.linkedProcesses ?? "-",
      has_whatsapp: input.hasWhatsapp ?? false,
    })
    .select(SELECT)
    .single();

  if (error || !data) return { error: error?.message ?? "יצירת איש קשר נכשלה" };
  return { data: rowToContact(data as ContactRow) };
}

export async function updateContact(
  id: string,
  patch: Partial<ContactInput>,
): Promise<{ data?: Contact; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  // Translate camelCase patch → snake_case columns, omitting undefined keys.
  const row: Record<string, unknown> = {};
  if (patch.fullName !== undefined) row.full_name = patch.fullName;
  if (patch.company !== undefined) row.company = patch.company;
  if (patch.type !== undefined) row.type = patch.type;
  if (patch.email !== undefined) row.email = patch.email;
  if (patch.phone !== undefined) row.phone = patch.phone;
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.linkedProcesses !== undefined)
    row.linked_processes = patch.linkedProcesses;
  if (patch.hasWhatsapp !== undefined) row.has_whatsapp = patch.hasWhatsapp;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contacts")
    .update(row)
    .eq("id", id)
    .select(SELECT)
    .single();

  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  return { data: rowToContact(data as ContactRow) };
}

export async function deleteContacts(
  ids: string[],
): Promise<{ error?: string }> {
  if (ids.length === 0) return {};
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  const supabase = await createClient();
  const { error } = await supabase.from("contacts").delete().in("id", ids);
  if (error) return { error: error.message };
  return {};
}

export async function setContactsStatus(
  ids: string[],
  status: ContactStatus,
): Promise<{ error?: string }> {
  if (ids.length === 0) return {};
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  const supabase = await createClient();
  const { error } = await supabase
    .from("contacts")
    .update({ status })
    .in("id", ids);
  if (error) return { error: error.message };
  return {};
}
