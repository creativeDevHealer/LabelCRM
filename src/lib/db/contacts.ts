import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { checkAbsoluteQuota } from "@/lib/entitlements/server";
import { getCurrentTeamId } from "@/lib/db/teams";
import { trackEventFireAndForget } from "@/lib/analytics/events";
import {
  EMPTY_EXTENDED,
  EMPTY_UTM,
  resolveContactUtm,
  type Contact,
  type ContactExtendedInfo,
  type ContactInput,
  type ContactOrigin,
  type ContactStatus,
  type ContactType,
  type ContactUtm,
  type CustomFieldValue,
} from "@/lib/db/contact-types";

export type {
  Contact,
  ContactInput,
  ContactStatus,
  ContactType,
  ContactUtm,
  ContactExtendedInfo,
  CustomFieldValue,
} from "@/lib/db/contact-types";
export type { ContactOrigin } from "@/lib/db/contact-types";
export {
  EMPTY_UTM,
  EMPTY_EXTENDED,
  resolveContactUtm,
  CONTACT_TYPES,
  CONTACT_TYPE_FILTERS,
  CONTACT_CORE_COLUMNS,
  CONTACT_FORM_FIELD_COLUMNS,
  CONTACT_FORM_FIELD_KEYS,
  CONTACT_DEFAULT_COLUMN_ORDER,
  CONTACT_TABLE_COLUMN_LABELS,
  CONTACT_BIRTHDAY_COLUMN,
  contactTypeLabel,
  contactColumnValue,
  isContactType,
} from "@/lib/db/contact-types";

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
  birthday: string | null;
  custom_fields: Record<string, CustomFieldValue> | null;
  extended_info: ContactExtendedInfo | null;
  utm: ContactUtm | null;
  created_at: string;
};

function parseUtm(raw: ContactUtm | null | undefined): ContactUtm {
  if (!raw || typeof raw !== "object") return { ...EMPTY_UTM };
  return { ...EMPTY_UTM, ...raw };
}

function parseExtended(
  raw: ContactExtendedInfo | null | undefined,
): ContactExtendedInfo {
  if (!raw || typeof raw !== "object") return { ...EMPTY_EXTENDED };
  return { ...EMPTY_EXTENDED, ...raw };
}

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
    birthday: r.birthday,
    customFields: r.custom_fields ?? {},
    extendedInfo: parseExtended(r.extended_info),
    utm: parseUtm(r.utm),
    createdAt: r.created_at,
  };
}

const SELECT =
  "id, full_name, company, type, email, phone, status, linked_processes, has_whatsapp, birthday, custom_fields, extended_info, utm, created_at";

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
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contacts")
    .select(SELECT)
    .eq("team_id", teamId)
    .order("created_at", { ascending: false });

  if (error || !data) return [];
  return (data as ContactRow[]).map(rowToContact);
}

/**
 * One contact by id — QA 31/08 §20.
 *
 * Added for the WhatsApp conversation header, which opens the shared contact
 * drawer for whichever contact matched the chat. `listContacts()` would have
 * worked, but pulling a team's entire contact book (up to 5,000 rows on the
 * צמיחה plan) across the wire to render one drawer is not a reasonable way to
 * fetch a single record.
 */
export async function getContact(id: string): Promise<Contact | null> {
  if (!(await crmReadAllowed())) return null;
  const teamId = await getCurrentTeamId();
  if (!teamId) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("contacts")
    .select(SELECT)
    .eq("team_id", teamId)
    .eq("id", id)
    .maybeSingle<ContactRow>();
  return data ? rowToContact(data) : null;
}

/** Lee brief §6 — meetings-per-contact counts for the kanban card
 *  indicators (tasks/projects counts derive client-side from data the
 *  contacts page already loads). */
export async function getContactMeetingCounts(): Promise<Record<string, number>> {
  if (!(await crmReadAllowed())) return {};
  const teamId = await getCurrentTeamId();
  if (!teamId) return {};
  const supabase = await createClient();
  const { data } = await supabase
    .from("contact_meetings")
    .select("contact_id")
    .eq("team_id", teamId);
  const counts: Record<string, number> = {};
  for (const row of (data ?? []) as { contact_id: string }[]) {
    counts[row.contact_id] = (counts[row.contact_id] ?? 0) + 1;
  }
  return counts;
}

export async function createContact(
  input: ContactInput,
  /** Where this contact came from — stamped into `utm` so every contact
   *  carries its provenance, not just Facebook leads. */
  origin: ContactOrigin = "manual",
): Promise<{ data?: Contact; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  // §8.1 — "Prevent creating additional contacts" once the plan's ceiling is
  // reached. Enforced here rather than in the action layer because contacts
  // are created from six different places (form, drawer, lead webhook, Excel
  // import, the assistant, the public API) and only the DAL sees all of them.
  const denied = await checkAbsoluteQuota("contacts");
  if (denied) return { error: denied.message };

  const teamId = await getCurrentTeamId();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contacts")
    .insert({
      user_id: userId,
      team_id: teamId,
      full_name: input.fullName,
      company: input.company,
      type: input.type,
      email: input.email,
      phone: input.phone,
      status: input.status ?? "חדש",
      linked_processes: input.linkedProcesses ?? "-",
      has_whatsapp: input.hasWhatsapp ?? false,
      birthday: input.birthday ?? null,
      custom_fields: input.customFields ?? {},
      extended_info: input.extendedInfo ?? EMPTY_EXTENDED,
      utm: resolveContactUtm(origin, input.utm),
    })
    .select(SELECT)
    .single();

  if (error || !data) return { error: error?.message ?? "יצירת איש קשר נכשלה" };
  // §41 contact_created — one of the §39 "meaningful activity" signals the
  // Super Admin console reads for active workspaces and health.
  trackEventFireAndForget({
    type: "contact_created",
    userId,
    teamId,
    objectType: "contact",
    objectId: (data as ContactRow).id,
  });
  return { data: rowToContact(data as ContactRow) };
}

/**
 * Bulk-insert contacts in a single round-trip (used by the Excel import
 * dialog and the onboarding migration step). Returns how many rows were
 * created; on a DB error it reports the error but still returns the count
 * of any rows written before the failure (Supabase inserts are atomic per
 * call, so on error `created` is 0).
 */
export async function createContacts(
  inputs: ContactInput[],
  /** Defaults to "import" — the only callers are the Excel dialog and the
   *  onboarding migration. A sheet that carries its own UTM columns keeps
   *  them; the origin only fills the blanks. */
  origin: ContactOrigin = "import",
): Promise<{ created: number; error?: string }> {
  if (inputs.length === 0) return { created: 0 };
  const userId = await getUserId();
  if (!userId) return { created: 0, error: "לא מחובר" };

  // §8.1 — "Prevent importing additional contacts beyond the limit." Checked
  // for the WHOLE batch: a 5,000-row sheet against a 1,000-contact plan is
  // refused outright rather than silently truncated, because a half-imported
  // spreadsheet is worse than a rejected one — the user cannot tell which
  // rows made it without diffing by hand.
  const denied = await checkAbsoluteQuota("contacts", inputs.length);
  if (denied) return { created: 0, error: denied.message };

  const teamId = await getCurrentTeamId();

  const supabase = await createClient();
  // A bulk insert must send the same columns for every row: PostgREST derives
  // one column list for the batch, so a `created_at` present on only some rows
  // would be sent as NULL for the rest and trip the NOT NULL default. Decide
  // once for the whole batch, then give every row an explicit value.
  const importsDates = inputs.some((i) => i.createdAt);
  const now = new Date().toISOString();
  const rows = inputs.map((input) => ({
    user_id: userId,
    team_id: teamId,
    full_name: input.fullName,
    company: input.company,
    type: input.type,
    email: input.email,
    phone: input.phone,
    status: input.status ?? "חדש",
    linked_processes: input.linkedProcesses ?? "-",
    has_whatsapp: input.hasWhatsapp ?? false,
    birthday: input.birthday ?? null,
    custom_fields: input.customFields ?? {},
    extended_info: input.extendedInfo ?? EMPTY_EXTENDED,
    utm: resolveContactUtm(origin, input.utm),
    // Omitted entirely for ordinary creation so the column default applies.
    ...(importsDates ? { created_at: input.createdAt ?? now } : {}),
  }));

  const { data, error } = await supabase
    .from("contacts")
    .insert(rows)
    .select("id");
  if (error) return { created: 0, error: error.message };
  // §41 excel_imported — a bulk insert is the import/migration path, so it
  // records one import event carrying the row count rather than N creates.
  trackEventFireAndForget({
    type: "excel_imported",
    userId,
    teamId,
    objectType: "contact",
    metadata: { created: data?.length ?? 0 },
  });
  return { created: data?.length ?? 0 };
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
  if (patch.birthday !== undefined) row.birthday = patch.birthday;
  if (patch.customFields !== undefined) row.custom_fields = patch.customFields;
  if (patch.extendedInfo !== undefined) row.extended_info = patch.extendedInfo;
  if (patch.utm !== undefined) row.utm = patch.utm;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contacts")
    .update(row)
    .eq("id", id)
    .select(SELECT)
    .single();

  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  trackEventFireAndForget({
    type: "contact_updated",
    userId,
    teamId: await getCurrentTeamId(),
    objectType: "contact",
    objectId: id,
  });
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
  trackEventFireAndForget({
    type: "contact_deleted",
    userId,
    teamId: await getCurrentTeamId(),
    objectType: "contact",
    metadata: { count: ids.length },
  });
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
