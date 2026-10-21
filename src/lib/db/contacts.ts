import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { checkAbsoluteQuota } from "@/lib/entitlements/server";
import { getCurrentTeamId } from "@/lib/db/teams";
import { listContactStatuses } from "@/lib/db/contact-statuses";
import { trackEventFireAndForget } from "@/lib/analytics/events";
import { moveToRecycleBin } from "@/lib/recycle-bin/server";
import { fetchAllRows, type CountedPage } from "@/lib/db/paged-read";
import { CLOSED_TASK_STATUSES } from "@/lib/assistant-sidebar";
import { resolveImportedStatuses } from "@/lib/contact-status-resolve";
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
  // Paged: one unpaged select is capped at PostgREST's max_rows (1,000 on
  // hosted Supabase), which silently cut large teams' contact books short.
  // `id` breaks created_at ties so offset paging can't skip or repeat a row.
  // Spec 8 §21 — counted paging: a book under 1,000 rows is ONE request (the
  // tasks, documents and calendar pages wait on this list too).
  const { rows, error } = await fetchAllRows<ContactRow>(
    (from, to, withCount) =>
      supabase
        .from("contacts")
        .select(SELECT, withCount ? { count: "exact" } : undefined)
        .eq("team_id", teamId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to) as unknown as PromiseLike<CountedPage<ContactRow>>,
  );

  if (error) return [];
  return rows.map(rowToContact);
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

/** Tally one id column into per-id counts (blank ids skipped). */
function countBy<K extends string>(
  rows: readonly Record<K, string | null>[],
  key: K,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    const id = row[key];
    if (id) counts[id] = (counts[id] ?? 0) + 1;
  }
  return counts;
}

/**
 * Lee brief §6 — meetings-per-contact counts for the kanban card indicators.
 *
 * Spec 8 §21 — one id column, range-paged (the unpaged read stopped counting
 * at PostgREST's 1,000-row cap). Open-task counts come from
 * `getContactOpenTaskCounts`; project counts from the project links the page
 * already loads for its "פרויקטים מקושרים" column.
 */
export async function getContactMeetingCounts(): Promise<Record<string, number>> {
  if (!(await crmReadAllowed())) return {};
  const teamId = await getCurrentTeamId();
  if (!teamId) return {};
  const supabase = await createClient();
  type Row = { id: string; contact_id: string | null };
  const { rows } = await fetchAllRows<Row>(
    (from, to, withCount) =>
      supabase
        .from("contact_meetings")
        .select("id, contact_id", withCount ? { count: "exact" } : undefined)
        .eq("team_id", teamId)
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<CountedPage<Row>>,
  );
  return countBy(rows, "contact_id");
}

/**
 * Spec 8 §21 — open tasks per linked contact, for the kanban card chips.
 *
 * The contacts page used to load every task the team has (full rows) just to
 * count these in the browser. Same rule as that count: a task linked to the
 * contact whose status is not הושלם / בוטל. One id column, range-paged.
 */
export async function getContactOpenTaskCounts(): Promise<
  Record<string, number>
> {
  if (!(await crmReadAllowed())) return {};
  const teamId = await getCurrentTeamId();
  if (!teamId) return {};
  const supabase = await createClient();
  const closed = `(${CLOSED_TASK_STATUSES.map((s) => `"${s}"`).join(",")})`;
  type Row = { id: string; linked_contact_id: string | null };
  const { rows } = await fetchAllRows<Row>(
    (from, to, withCount) =>
      supabase
        .from("tasks")
        .select(
          "id, linked_contact_id",
          withCount ? { count: "exact" } : undefined,
        )
        .eq("team_id", teamId)
        .not("linked_contact_id", "is", null)
        .not("status", "in", closed)
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<CountedPage<Row>>,
  );
  return countBy(rows, "linked_contact_id");
}

/**
 * Spec 8 §21 — the current status of every contact carrying one of
 * `statuses` (id + status only). Used to re-sync the contacts table after a
 * status rename whose contact cascade only partly landed, without reloading
 * the whole contact book.
 */
export async function listContactStatusRows(
  statuses: string[],
): Promise<{ id: string; status: string }[]> {
  const wanted = [...new Set(statuses.filter(Boolean))];
  if (wanted.length === 0) return [];
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  type Row = { id: string; status: string };
  const { rows } = await fetchAllRows<Row>(
    (from, to, withCount) =>
      supabase
        .from("contacts")
        .select("id, status", withCount ? { count: "exact" } : undefined)
        .eq("team_id", teamId)
        .in("status", wanted)
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<CountedPage<Row>>,
  );
  return rows;
}

export async function createContact(
  input: ContactInput,
  /** Where this contact came from — stamped into `utm` so every contact
   *  carries its provenance, not just Facebook leads. */
  origin: ContactOrigin = "manual",
): Promise<{
  data?: Contact;
  error?: string;
  /** Spec 8 §10 — set when the requested status is not one of the team's:
   *  the text that was asked for. The contact got the new-lead status
   *  (`data.status`) instead, so the caller can say so. */
  unknownStatus?: string;
}> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  // §8.1 — "Prevent creating additional contacts" once the plan's ceiling is
  // reached. Enforced here rather than in the action layer because contacts
  // are created from six different places (form, drawer, lead webhook, Excel
  // import, the assistant, the public API) and only the DAL sees all of them.
  const denied = await checkAbsoluteQuota("contacts");
  if (denied) return { error: denied.message };

  const teamId = await getCurrentTeamId();

  // Spec 8 §10 — the status is settled against the team's list by the same
  // rule as an imported row (`resolveImportedStatuses`): a known status, in
  // any case or spacing, is stored in the team's spelling; no status gets the
  // new-lead status ('ליד חדש', else the first in the list); and a status the
  // team doesn't have gets the new-lead status too — the assistant or an
  // integration can send any text, and a status with no column strands the
  // contact outside every board.
  const {
    inputs: [settled],
    unknownCount,
    defaultStatus,
  } = resolveImportedStatuses(
    [{ status: input.status }],
    await listContactStatuses(),
  );
  const status = settled?.status ?? defaultStatus;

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
      status,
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
  return {
    data: rowToContact(data as ContactRow),
    ...(unknownCount > 0 ? { unknownStatus: input.status?.trim() } : {}),
  };
}

/**
 * Bulk-insert contacts in a single round-trip (used by the Excel import
 * dialog and the onboarding migration step). Returns how many rows were
 * created; on a DB error it reports the error but still returns the count
 * of any rows written before the failure (Supabase inserts are atomic per
 * call, so on error `created` is 0).
 *
 * Spec 8 §10 — every row's status is settled against the team's list (see
 * `resolveImportedStatuses`). Rows whose status matched nothing land in the
 * new-lead status; `unknownStatuses` counts them and `defaultStatus` names
 * where they went, so the caller can say so rather than rewrite silently.
 */
export async function createContacts(
  inputs: ContactInput[],
  /** Defaults to "import" — the only callers are the Excel dialog and the
   *  onboarding migration. A sheet that carries its own UTM columns keeps
   *  them; the origin only fills the blanks. */
  origin: ContactOrigin = "import",
): Promise<{
  created: number;
  error?: string;
  unknownStatuses?: number;
  defaultStatus?: string;
}> {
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

  const {
    inputs: settled,
    unknownCount,
    defaultStatus,
  } = resolveImportedStatuses(inputs, await listContactStatuses());

  const supabase = await createClient();
  // A bulk insert must send the same columns for every row: PostgREST derives
  // one column list for the batch, so a `created_at` present on only some rows
  // would be sent as NULL for the rest and trip the NOT NULL default. Decide
  // once for the whole batch, then give every row an explicit value.
  const importsDates = settled.some((i) => i.createdAt);
  const now = new Date().toISOString();
  const rows = settled.map((input) => ({
    user_id: userId,
    team_id: teamId,
    full_name: input.fullName,
    company: input.company,
    type: input.type,
    email: input.email,
    phone: input.phone,
    status: input.status ?? defaultStatus,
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
  return {
    created: data?.length ?? 0,
    unknownStatuses: unknownCount,
    defaultStatus,
  };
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

/**
 * Recycle Bin — the contacts (with their files, notes, group memberships and
 * the links other rows held to them) move to the bin and can be restored for
 * 30 days. `binIds` restore them (`restoreRecycleBinAction`).
 */
export async function deleteContacts(
  ids: string[],
): Promise<{ error?: string; binIds?: string[] }> {
  if (ids.length === 0) return { binIds: [] };
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  const res = await moveToRecycleBin("contact", ids);
  if (res.movedIds.length === 0) {
    return { error: res.error ?? "המחיקה נכשלה" };
  }
  trackEventFireAndForget({
    type: "contact_deleted",
    userId,
    teamId: await getCurrentTeamId(),
    objectType: "contact",
    metadata: { count: res.movedIds.length },
  });
  return { binIds: res.binIds };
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
