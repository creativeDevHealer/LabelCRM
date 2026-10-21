import { createHash } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { consumeMonthlyQuota } from "@/lib/entitlements/server";
import { getCurrentTeamId } from "@/lib/db/teams";
import { hashPassword, verifyPassword } from "@/lib/db/password-hash";
import { trackEventFireAndForget } from "@/lib/analytics/events";
import { sanitizeDocumentForRecipient } from "@/lib/db/document-types";
import { fetchAllRows, type CountedPage } from "@/lib/db/paged-read";
import type {
  CrmDocument,
  DocumentActivity,
  DocumentInput,
  DocumentRecipient,
  DocumentStatus,
  SignatureBox,
  SignatureField,
} from "@/lib/db/document-types";

export type {
  CrmDocument,
  DocumentActivity,
  DocumentInput,
  DocumentRecipient,
  DocumentStatus,
  SignatureBox,
  SignatureField,
} from "@/lib/db/document-types";

type DocRow = {
  id: string;
  doc_number: string;
  title: string;
  status: DocumentStatus;
  pdf_path: string | null;
  pdf_name: string | null;
  recipients: DocumentRecipient[] | null;
  recipient_contact_id: string | null;
  recipient_name: string;
  recipient_email: string;
  recipient_phone: string;
  linked_pipeline: string;
  signature_box: SignatureBox | null;
  signature_fields: SignatureField[] | null;
  notes: string;
  email_notes: string | null;
  expires_at: string | null;
  sign_token: string | null;
  password_hash: string | null;
  signature_data: string | null;
  signed_at: string | null;
  sent_at: string | null;
  created_at: string;
};

const SELECT =
  "id, doc_number, title, status, pdf_path, pdf_name, recipients, recipient_contact_id, recipient_name, recipient_email, recipient_phone, linked_pipeline, signature_box, signature_fields, notes, email_notes, expires_at, sign_token, password_hash, signature_data, signed_at, sent_at, created_at";

/** Coerce whatever recipient payload Postgres returned into the canonical
 *  shape. Legacy rows may still only have the single-column snapshot. */
function rowRecipients(r: DocRow): DocumentRecipient[] {
  if (Array.isArray(r.recipients) && r.recipients.length > 0) {
    return r.recipients.map((x) => ({
      contactId: x?.contactId ?? null,
      name: x?.name ?? "",
      email: x?.email ?? "",
      phone: x?.phone ?? "",
      company: x?.company ?? "",
    }));
  }
  if (
    r.recipient_contact_id ||
    r.recipient_name ||
    r.recipient_email ||
    r.recipient_phone
  ) {
    return [
      {
        contactId: r.recipient_contact_id,
        name: r.recipient_name,
        email: r.recipient_email,
        phone: r.recipient_phone,
        company: "",
      },
    ];
  }
  return [];
}

function rowSignatureFields(r: DocRow): SignatureField[] {
  if (!Array.isArray(r.signature_fields)) return [];
  return r.signature_fields
    .filter((f): f is SignatureField => !!f && typeof f === "object")
    .map((f) => ({
      id: typeof f.id === "string" && f.id ? f.id : "sig-?",
      page: typeof f.page === "number" && f.page > 0 ? f.page : 1,
      x: typeof f.x === "number" ? f.x : 0,
      y: typeof f.y === "number" ? f.y : 0,
      w: typeof f.w === "number" ? f.w : 0,
      h: typeof f.h === "number" ? f.h : 0,
      signedData: typeof f.signedData === "string" ? f.signedData : null,
      signedAt: typeof f.signedAt === "string" ? f.signedAt : null,
    }));
}

function rowToDoc(r: DocRow): CrmDocument {
  return {
    id: r.id,
    docNumber: r.doc_number,
    title: r.title,
    status: r.status,
    pdfPath: r.pdf_path,
    pdfName: r.pdf_name,
    recipients: rowRecipients(r),
    recipientContactId: r.recipient_contact_id,
    recipientName: r.recipient_name,
    recipientEmail: r.recipient_email,
    recipientPhone: r.recipient_phone,
    linkedPipeline: r.linked_pipeline,
    signatureBox: r.signature_box,
    signatureFields: rowSignatureFields(r),
    notes: r.notes,
    emailNotes: r.email_notes ?? "",
    expiresAt: r.expires_at,
    signToken: r.sign_token,
    // Expose only the existence of a password, never the hash.
    passwordSet: !!r.password_hash,
    signatureData: r.signature_data,
    signedAt: r.signed_at,
    sentAt: r.sent_at,
    createdAt: r.created_at,
  };
}

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

/** Generate a sequential per-team doc number — "חתימה-001", "חתימה-002", …
 *  Falls back to per-user counting when no team is resolvable. */
async function nextDocNumber(userId: string, teamId: string | null): Promise<string> {
  const supabase = await createClient();
  let query = supabase
    .from("documents")
    .select("doc_number")
    .order("created_at", { ascending: false })
    .limit(1);
  query = teamId ? query.eq("team_id", teamId) : query.eq("user_id", userId);
  const { data } = await query;
  let next = 1;
  const last = data?.[0]?.doc_number ?? "";
  const m = /(\d+)\s*$/.exec(last);
  if (m) next = parseInt(m[1], 10) + 1;
  return `חתימה-${String(next).padStart(3, "0")}`;
}

/** When a caller still passes single-recipient legacy fields instead of the
 *  recipients array, build a one-element array from them so we can persist
 *  both shapes consistently. */
function buildLegacyRecipientArray(input: DocumentInput): DocumentRecipient[] {
  const hasLegacy =
    !!input.recipientContactId ||
    !!input.recipientName?.trim() ||
    !!input.recipientEmail?.trim() ||
    !!input.recipientPhone?.trim();
  if (!hasLegacy) return [];
  return [
    {
      contactId: input.recipientContactId ?? null,
      name: input.recipientName ?? "",
      email: input.recipientEmail ?? "",
      phone: input.recipientPhone ?? "",
      company: "",
    },
  ];
}

function randomToken(): string {
  // 16 url-safe bytes worth (~22 base64 chars). Math.random is fine here —
  // the token is only a routing slug; RLS still enforces who can sign.
  const chars =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 24; i++)
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  return out;
}

export async function listDocuments(): Promise<CrmDocument[]> {
  if (!(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  // Defense-in-depth: explicit team_id filter. RLS is the canonical
  // boundary, but a misconfigured policy on this table previously combined
  // permissively with a public-by-token policy and leaked rows across
  // accounts. Filtering here means a future RLS regression on the SELECT
  // policy can't reproduce that leak through this entry point.
  //
  // Spec 8 §21 — range-paged past PostgREST's max_rows (1,000 on hosted
  // Supabase), which silently truncated a large team's document list; `id`
  // breaks created_at ties so offset paging can't skip or repeat a row.
  const { rows, error } = await fetchAllRows<DocRow>(
    (from, to, withCount) =>
      supabase
        .from("documents")
        .select(SELECT, withCount ? { count: "exact" } : undefined)
        .eq("team_id", teamId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to) as unknown as PromiseLike<CountedPage<DocRow>>,
  );
  if (error) return [];
  return rows.map(rowToDoc);
}

/**
 * Spec 8 §21 — one contact's signature documents: those listing the contact
 * in `recipients`, plus legacy rows that only carry the single-recipient
 * `recipient_contact_id`. The contact drawer used to read the team's whole
 * document list on every open to show these few.
 */
export async function listDocumentsForContact(
  contactId: string,
): Promise<CrmDocument[]> {
  if (!contactId || !(await crmReadAllowed())) return [];
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const supabase = await createClient();
  const base = () =>
    supabase.from("documents").select(SELECT).eq("team_id", teamId);
  const [byArray, byLegacy] = await Promise.all([
    // A STRING value: supabase-js turns a JS array into a Postgres array
    // literal (`{…}`), which is wrong for this jsonb column.
    base().contains("recipients", JSON.stringify([{ contactId }])),
    base().eq("recipient_contact_id", contactId),
  ]);
  if (byArray.error && byLegacy.error) return [];
  const seen = new Set<string>();
  const rows: DocRow[] = [];
  for (const r of [
    ...((byArray.data ?? []) as DocRow[]),
    ...((byLegacy.data ?? []) as DocRow[]),
  ]) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    rows.push(r);
  }
  rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return rows.map(rowToDoc);
}

export async function createDocument(
  input: DocumentInput,
): Promise<{ data?: CrmDocument; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  // §8.4 — the quota is "מסמכים לחתימה בחודש", so it is spent by SENDING, not
  // by drafting. Saving a draft is free and stays free however many times it
  // is edited; this is the "create and send" path, where the document leaves
  // in a non-draft state and therefore counts immediately.
  if ((input.status ?? "טיוטה") !== "טיוטה") {
    const denied = await consumeMonthlyQuota("documents_monthly");
    if (denied) return { error: denied.message };
  }

  const teamId = await getCurrentTeamId();

  const supabase = await createClient();
  const docNumber = input.docNumber ?? (await nextDocNumber(userId, teamId));
  // Derive the recipients array (and the legacy single-column snapshot, used
  // by the sign page + old reads) from whichever shape the caller supplied.
  const recipients = input.recipients ?? buildLegacyRecipientArray(input);
  const primary = recipients[0] ?? null;
  // Hash the password ahead of insert so the cleartext never touches the DB.
  // Empty/undefined → no hash (no protection).
  const passwordHash =
    input.password && input.password.length > 0
      ? await hashPassword(input.password)
      : null;
  const { data, error } = await supabase
    .from("documents")
    .insert({
      user_id: userId,
      team_id: teamId,
      doc_number: docNumber,
      title: input.title ?? "",
      status: input.status ?? "טיוטה",
      pdf_path: input.pdfPath ?? null,
      pdf_name: input.pdfName ?? null,
      recipients,
      recipient_contact_id:
        primary?.contactId ?? input.recipientContactId ?? null,
      recipient_name: primary?.name ?? input.recipientName ?? "",
      recipient_email: primary?.email ?? input.recipientEmail ?? "",
      recipient_phone: primary?.phone ?? input.recipientPhone ?? "",
      linked_pipeline: input.linkedPipeline ?? "",
      signature_box: input.signatureBox ?? null,
      signature_fields: input.signatureFields ?? [],
      notes: input.notes ?? "",
      email_notes: input.emailNotes ?? "",
      expires_at: input.expiresAt ?? null,
      sign_token: input.signToken ?? randomToken(),
      password_hash: passwordHash,
      // Stamp `sent_at` immediately if the doc is being created in a
      // sent state ("Create and Send" path). Otherwise leave null; an
      // update to status="ממתין לחתימה" stamps it lazily (see updateDocument).
      sent_at:
        (input.status ?? "טיוטה") === "טיוטה"
          ? null
          : new Date().toISOString(),
    })
    .select(SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "יצירת מסמך נכשלה" };
  const created = data as DocRow;
  trackEventFireAndForget({
    type: "document_created",
    userId,
    teamId,
    objectType: "document",
    objectId: created.id,
  });
  // "Create and Send" skips updateDocument entirely, so the sent event has to
  // be raised from the same status check that stamps `sent_at` above.
  if ((input.status ?? "טיוטה") !== "טיוטה") {
    trackEventFireAndForget({
      type: "document_sent",
      userId,
      teamId,
      objectType: "document",
      objectId: created.id,
    });
    if ((input.signatureFields?.length ?? 0) > 0 || input.signatureBox) {
      trackEventFireAndForget({
        type: "digital_signature_sent",
        userId,
        teamId,
        objectType: "document",
        objectId: created.id,
      });
    }
  }
  return { data: rowToDoc(created) };
}

export async function updateDocument(
  id: string,
  patch: Partial<DocumentInput>,
): Promise<{ data?: CrmDocument; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  // A signed document is evidence. Once someone has put their signature to it,
  // changing the title, the PDF, the recipients or the signature fields would
  // silently rewrite what they agreed to — so nothing that forms part of the
  // signed artefact may be edited afterwards.
  //
  // Signing itself does NOT come through here (see `submitSignature`, which
  // goes via an rpc), so this cannot block a document from being signed.
  // Clearing signatures to re-issue a document remains possible through the
  // explicit `resetDocumentSignatures` path — a deliberate, named action
  // rather than an incidental field edit.
  const guard = await createClient();
  const { data: current } = await guard
    .from("documents")
    .select("status")
    .eq("id", id)
    .maybeSingle<{ status: string }>();
  if (current?.status === "חתום") {
    // Internal annotations are not part of what was signed, so they stay
    // editable — a signed document still needs to be filed and referenced.
    const EDITABLE_AFTER_SIGNING = new Set(["notes", "linkedPipeline"]);
    const attempted = Object.entries(patch)
      .filter(([, v]) => v !== undefined)
      .map(([k]) => k);
    const blocked = attempted.filter((k) => !EDITABLE_AFTER_SIGNING.has(k));
    if (blocked.length > 0) {
      return { error: "לא ניתן לערוך מסמך חתום" };
    }
  }

  const row: Record<string, unknown> = {};
  if (patch.docNumber !== undefined) row.doc_number = patch.docNumber;
  if (patch.title !== undefined) row.title = patch.title;
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.pdfPath !== undefined) row.pdf_path = patch.pdfPath;
  if (patch.pdfName !== undefined) row.pdf_name = patch.pdfName;
  // Recipients: when an explicit array is supplied, write it and keep the
  // legacy single-column snapshot in sync with the first entry. Otherwise
  // honor the individual recipient_* patches as-is (old code paths).
  if (patch.recipients !== undefined) {
    row.recipients = patch.recipients;
    const primary = patch.recipients[0] ?? null;
    row.recipient_contact_id = primary?.contactId ?? null;
    row.recipient_name = primary?.name ?? "";
    row.recipient_email = primary?.email ?? "";
    row.recipient_phone = primary?.phone ?? "";
  } else {
    if (patch.recipientContactId !== undefined)
      row.recipient_contact_id = patch.recipientContactId;
    if (patch.recipientName !== undefined)
      row.recipient_name = patch.recipientName;
    if (patch.recipientEmail !== undefined)
      row.recipient_email = patch.recipientEmail;
    if (patch.recipientPhone !== undefined)
      row.recipient_phone = patch.recipientPhone;
  }
  if (patch.linkedPipeline !== undefined)
    row.linked_pipeline = patch.linkedPipeline;
  if (patch.signatureBox !== undefined) row.signature_box = patch.signatureBox;
  if (patch.signatureFields !== undefined)
    row.signature_fields = patch.signatureFields;
  if (patch.notes !== undefined) row.notes = patch.notes;
  if (patch.emailNotes !== undefined) row.email_notes = patch.emailNotes;
  if (patch.expiresAt !== undefined) row.expires_at = patch.expiresAt;
  if (patch.signToken !== undefined) row.sign_token = patch.signToken;
  if (patch.sentAt !== undefined) row.sent_at = patch.sentAt;
  // Auto-stamp `sent_at` on the first transition from draft into a
  // sent/awaiting state. Re-sending later doesn't reset it — we want the
  // original first-send timestamp to be authoritative for the table column.
  // Inversely, transitioning BACK to draft clears the stamp: a doc that's
  // back in draft state hasn't been sent (as far as the table is
  // concerned), so the "תאריך שליחה" column should be empty.
  if (
    patch.status !== undefined &&
    patch.status !== "טיוטה" &&
    row.sent_at === undefined
  ) {
    const { data: cur } = await (await createClient())
      .from("documents")
      .select("sent_at")
      .eq("id", id)
      .maybeSingle();
    if (cur && cur.sent_at == null) {
      // §8.4 — first send of this document. Piggy-backing on the existing
      // `sent_at == null` test is deliberate: it is already the codebase's
      // definition of "this is the first send", so re-sending a document that
      // has been out before cannot be made to charge the quota twice.
      const denied = await consumeMonthlyQuota("documents_monthly");
      if (denied) return { error: denied.message };
      row.sent_at = new Date().toISOString();
    }
  }
  if (patch.status === "טיוטה" && row.sent_at === undefined) {
    row.sent_at = null;
  }
  // Password tri-state: undefined → leave alone; empty string → clear;
  // anything else → hash and store.
  if (patch.password !== undefined) {
    row.password_hash =
      patch.password.length === 0
        ? null
        : await hashPassword(patch.password);
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("documents")
    .update(row)
    .eq("id", id)
    .select(SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  if (patch.status !== undefined && patch.status !== "טיוטה") {
    const teamId = await getCurrentTeamId();
    trackEventFireAndForget({
      type: "document_sent",
      userId,
      teamId,
      objectType: "document",
      objectId: id,
    });
    if (((data as DocRow).signature_fields?.length ?? 0) > 0) {
      trackEventFireAndForget({
        type: "digital_signature_sent",
        userId,
        teamId,
        objectType: "document",
        objectId: id,
      });
    }
  }
  return { data: rowToDoc(data as DocRow) };
}

/** Shown when the delete statement ran but removed nothing — RLS filtered the
 *  rows out (no edit permission on documents in this team, a read-only
 *  impersonation session) or another user already deleted them. */
export const DOCUMENT_DELETE_DENIED_MESSAGE =
  "לא ניתן למחוק את המסמך — אין לך הרשאת עריכה במסמכים, או שהמסמך כבר נמחק.";

/**
 * QA BUG-013 — delete documents and report exactly which rows went.
 *
 * A PostgREST DELETE that RLS filters down to zero rows is NOT an error: it
 * answers 204 with no body. The previous version therefore reported success
 * for a delete that removed nothing, and the UI showed "המסמך נמחק" for a
 * document that was back on the next refresh. The statement now asks for the
 * deleted ids back (`.select("id")`) and anything requested-but-not-returned
 * is surfaced as an error.
 *
 * Deleting does NOT give back the `documents_monthly` allowance: that quota is
 * a one-way counter (billing_usage_counters) spent when a document is first
 * SENT, and is never derived from the rows that still exist — see the
 * migration 20260825120000 §2. A deleted draft never spent anything.
 */
export async function deleteDocuments(
  ids: string[],
): Promise<{ error?: string; deletedIds?: string[] }> {
  const wanted = Array.from(
    new Set(ids.filter((id) => typeof id === "string" && id.length > 0)),
  );
  if (wanted.length === 0) return { deletedIds: [] };
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const teamId = await getCurrentTeamId();
  if (!teamId) return { error: "לא נבחר צוות" };
  const supabase = await createClient();

  // Collect PDF paths first so storage can be cleaned up once the rows go.
  const { data: rows } = await supabase
    .from("documents")
    .select("id, pdf_path")
    .eq("team_id", teamId)
    .in("id", wanted);

  // Defense-in-depth team filter, like listDocuments: only the current
  // team's rows can be deleted through this entry point.
  const { data: deleted, error } = await supabase
    .from("documents")
    .delete()
    .eq("team_id", teamId)
    .in("id", wanted)
    .select("id");
  if (error) return { error: `מחיקת המסמך נכשלה: ${error.message}` };

  const deletedIds = ((deleted ?? []) as { id: string }[]).map((r) => r.id);
  const deletedSet = new Set(deletedIds);

  const paths = ((rows ?? []) as { id: string; pdf_path: string | null }[])
    .filter((r) => deletedSet.has(r.id) && !!r.pdf_path)
    .map((r) => r.pdf_path as string);
  if (paths.length > 0) {
    await removeOrphanedPdfs(paths);
  }

  if (deletedIds.length < wanted.length) {
    return { error: DOCUMENT_DELETE_DENIED_MESSAGE, deletedIds };
  }
  return { deletedIds };
}

/**
 * Best-effort storage cleanup after the rows are gone. Errors are swallowed:
 * the delete itself already succeeded.
 *
 * The bucket's delete policy is uploader-only (`<uploader_id>/…` paths), so a
 * teammate deleting someone else's document could never remove the file with
 * the user client — the signed PDF stayed in storage forever. The service-role
 * client is used when configured; it only ever receives paths read from rows
 * this user was just allowed (by RLS) to delete. A path another document still
 * points at is kept.
 */
async function removeOrphanedPdfs(paths: string[]): Promise<void> {
  try {
    const { tryCreateAdminClient } = await import("@/lib/supabase/admin");
    const client = tryCreateAdminClient() ?? (await createClient());
    const { data: stillUsed } = await client
      .from("documents")
      .select("pdf_path")
      .in("pdf_path", paths);
    const keep = new Set(
      ((stillUsed ?? []) as { pdf_path: string | null }[]).map(
        (r) => r.pdf_path,
      ),
    );
    const orphaned = paths.filter((p) => !keep.has(p));
    if (orphaned.length > 0) {
      await client.storage.from("documents").remove(orphaned);
    }
  } catch {
    // Non-fatal — orphaned objects can be GC'd later.
  }
}

export async function setDocumentsStatus(
  ids: string[],
  status: DocumentStatus,
): Promise<{ error?: string }> {
  if (ids.length === 0) return {};
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  // Bulk status change: when transitioning into a sent/awaiting state,
  // stamp `sent_at` on rows that don't have one yet so the table column
  // gets populated. Drafts that come back to draft keep their original
  // sent_at if any (a re-issue still remembers when it first went out).
  const { error } = await supabase
    .from("documents")
    .update({ status })
    .in("id", ids);
  if (error) return { error: error.message };
  if (status === "טיוטה") {
    // Back to draft → clear sent_at so the table column reflects the
    // doc's current state ("not sent yet").
    await supabase
      .from("documents")
      .update({ sent_at: null })
      .in("id", ids);
  } else {
    await supabase
      .from("documents")
      .update({ sent_at: new Date().toISOString() })
      .in("id", ids)
      .is("sent_at", null);
    trackEventFireAndForget({
      type: "document_sent",
      userId,
      teamId: await getCurrentTeamId(),
      objectType: "document",
      metadata: { count: ids.length, status },
    });
  }
  return {};
}

/**
 * Upload a PDF for a draft document. Path layout: `<user_id>/<doc_id>/<name>`
 * — owner-scoped so the storage RLS policy in the migration applies cleanly.
 */
export async function uploadDocumentPdf(
  documentId: string,
  fileBuffer: ArrayBuffer,
  filename: string,
): Promise<{ path?: string; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();

  // Hash the filename for the storage key. Supabase Storage rejects keys
  // with characters outside a narrow allow-list (spaces, em-dashes, smart
  // quotes, etc. all error out as "Invalid key"), and exposing the raw
  // title in the bucket leaks information about the document into the
  // signed-URL surface. A 16-char SHA-256 prefix is collision-resistant
  // enough inside a per-document folder (one file per doc, upsert:true
  // overwrites on re-upload). The display-friendly original name still
  // lives in `pdf_name` on the row.
  const hashed = createHash("sha256").update(filename).digest("hex").slice(0, 16);
  const path = `${userId}/${documentId}/${hashed}.pdf`;
  const { error } = await supabase.storage
    .from("documents")
    .upload(path, fileBuffer, {
      contentType: "application/pdf",
      upsert: true,
    });
  if (error) return { error: error.message };
  return { path };
}

/**
 * Generate a short-lived signed URL for viewing the PDF in the dashboard.
 *
 * Self-healing against stale `pdf_path` values: Supabase's
 * `createSignedUrl` doesn't verify the object exists, so a stale path
 * would yield a signed URL that 404s and renders as a blank iframe. We
 * defend against that by:
 *   1. Signing the path the row knows about and returning it on success.
 *   2. If signing OR the object lookup fails, list the row's per-doc
 *      folder (`{userId}/{documentId}/`) and sign whatever `.pdf` lives
 *      there. After the hashed-filename change this folder contains
 *      exactly one file, so we don't need to disambiguate.
 *   3. If the folder is empty, return null — the caller's drawer falls
 *      through to its "אין קובץ PDF" empty state.
 */
/**
 * Build the "signed copy" PDF for a document — the original PDF with each
 * captured signature image stamped at its declared page + box. Used by
 * the owner download route and (after a successful sign) the recipient
 * download route. Returns null if the doc has no PDF in storage or if
 * fetching the storage object failed.
 *
 * Doesn't itself care about auth — callers are responsible for that.
 */
export async function buildSignedPdfBytes(
  doc: CrmDocument,
): Promise<Uint8Array | null> {
  if (!doc.pdfPath) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from("documents")
    .download(doc.pdfPath);
  if (error || !data) return null;
  const buf = new Uint8Array(await data.arrayBuffer());
  const { embedSignaturesInPdf } = await import("@/lib/db/pdf-signing");
  return embedSignaturesInPdf(buf, doc.signatureFields ?? []);
}

/**
 * Generate a short-lived signed URL for viewing the PDF in the dashboard.
 *
 * Self-healing against stale `pdf_path` values: since we store every doc
 * at `{userId}/{documentId}/{hash}.pdf` (one file per folder), listing
 * the folder and signing the `.pdf` we find is the authoritative lookup —
 * it doesn't matter if the row's `pdf_path` still points at an old name.
 * The HEAD-validation step we used to do here was a false-negative trap:
 * Supabase signed URLs don't always accept HEAD, and a 405 there would
 * incorrectly hide a perfectly good PDF.
 */
export async function signedPdfUrl(
  path: string,
  expiresIn = 3600,
): Promise<string | null> {
  const supabase = await createClient();
  const folder = path.split("/").slice(0, -1).join("/");
  if (folder) {
    const listed = await supabase.storage.from("documents").list(folder);
    const pdf = listed.data?.find((f) =>
      f.name.toLowerCase().endsWith(".pdf"),
    );
    if (pdf) {
      const recovered = await supabase.storage
        .from("documents")
        .createSignedUrl(`${folder}/${pdf.name}`, expiresIn);
      if (recovered.data?.signedUrl) return recovered.data.signedUrl;
    }
  }
  const direct = await supabase.storage
    .from("documents")
    .createSignedUrl(path, expiresIn);
  return direct.data?.signedUrl ?? null;
}

/**
 * Doc-id-based PDF lookup. Used as a safety net when the row's
 * `pdf_path` is null — typically a doc whose `attachPdfToDocumentAction`
 * failed but whose physical upload succeeded (the per-doc folder still
 * has the file). We resolve the current user, derive the folder, and
 * sign the first `.pdf` inside.
 */
export async function signedPdfUrlByDocId(
  documentId: string,
  expiresIn = 3600,
): Promise<string | null> {
  const userId = await getUserId();
  if (!userId) return null;
  const folder = `${userId}/${documentId}`;
  const supabase = await createClient();
  const listed = await supabase.storage.from("documents").list(folder);
  const pdf = listed.data?.find((f) =>
    f.name.toLowerCase().endsWith(".pdf"),
  );
  if (!pdf) return null;
  const { data } = await supabase.storage
    .from("documents")
    .createSignedUrl(`${folder}/${pdf.name}`, expiresIn);
  return data?.signedUrl ?? null;
}

// ---------------------------------------------------------------------------
// Public sign flow — fetch by token, submit signature
// ---------------------------------------------------------------------------

export async function getDocumentByToken(
  token: string,
): Promise<CrmDocument | null> {
  // Spec 7.x — anon SELECT on `documents` was enumerable; reads by
  // token now go through a SECURITY DEFINER RPC (see migration
  // 20260610200000) that requires the token as a function arg. No
  // way to dump the table this way.
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_document_by_sign_token", {
    p_token: token,
  });
  if (error || !data || !Array.isArray(data) || data.length === 0) {
    return null;
  }
  return rowToDoc(data[0] as DocRow);
}

/**
 * Verify a password against the document addressed by `token`. On success
 * returns the full document AND a freshly-signed PDF URL so the caller
 * (the sign page's server action) can hand both to the client in a single
 * round-trip. Failure returns just an error message; we don't disclose
 * whether the token exists vs. the password is wrong, so guessing one
 * doesn't help with the other.
 */
export async function unlockDocument(
  token: string,
  password: string,
): Promise<{
  doc?: CrmDocument;
  pdfUrl?: string | null;
  error?: string;
}> {
  // Spec 7.x — go through the SECURITY DEFINER RPC to avoid the
  // direct anon SELECT that was previously enumerable.
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_document_by_sign_token", {
    p_token: token,
  });
  if (error || !data || !Array.isArray(data) || data.length === 0) {
    return { error: "המסמך לא נמצא" };
  }
  // The RPC returns the full row including `password_hash` (it's a
  // SECURITY DEFINER bypassing column-level grants), so the verify
  // step below works the same as before.
  const row = data[0] as DocRow & { password_hash: string | null };
  if (!row.password_hash) {
    // No password configured — unlock is a no-op but we treat it as a
    // success so the client can simply call this on every load and not
    // branch on `passwordSet`.
    const pdfUrl = row.pdf_path ? await signedPdfUrl(row.pdf_path, 3600) : null;
    return { doc: sanitizeDocumentForRecipient(rowToDoc(row)), pdfUrl };
  }
  const ok = await verifyPassword(password, row.password_hash);
  if (!ok) return { error: "סיסמה שגויה" };
  const pdfUrl = row.pdf_path ? await signedPdfUrl(row.pdf_path, 3600) : null;
  return { doc: rowToDoc(row), pdfUrl };
}

/**
 * Persist the recipient's signature(s) for a document, addressed by its
 * public sign token. Accepts a map of `fieldId → PNG data URL` and writes
 * each into the matching `signature_fields[i].signedData/signedAt`. The
 * document is marked fully signed (status=`חתום`, `signed_at` set) ONLY
 * when every field in `signature_fields` has been filled in.
 *
 * Backward compat:
 *  - Legacy rows with no `signature_fields` (only `signature_box` +
 *    `signature_data`) accept a single entry keyed `"legacy"`. We write
 *    `signature_data` directly and skip the array update so the old
 *    rendering path continues to work.
 *  - Mixed-flow rows (a real `signature_fields` array AND a legacy
 *    `signature_box`) take the array path; the legacy column is left as-is.
 */
/**
 * Wipe all captured signatures on a document and roll its status back to
 * "ממתין לחתימה" so it can be signed again. Used by the drawer's
 * destructive "Reset Signatures" action.
 *
 *   - signature_fields[].signedData / signedAt → cleared
 *   - signature_data (legacy) → null
 *   - signed_at → null
 *   - status → "ממתין לחתימה" (we deliberately don't go back to "טיוטה" so
 *     the link the sender already shared remains active; the recipient
 *     just signs again)
 */
export async function resetDocumentSignatures(
  id: string,
): Promise<{ data?: CrmDocument; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  // Read the current fields so we can map them; we need the page/x/y
  // coordinates to survive — only the captured data is being wiped.
  const { data: row, error: readErr } = await supabase
    .from("documents")
    .select("signature_fields")
    .eq("id", id)
    .maybeSingle();
  if (readErr) return { error: readErr.message };
  const fields = Array.isArray(row?.signature_fields)
    ? (row!.signature_fields as SignatureField[])
    : [];
  const cleared = fields.map((f) => ({
    ...f,
    signedData: null,
    signedAt: null,
  }));
  const { data, error } = await supabase
    .from("documents")
    .update({
      signature_fields: cleared,
      signature_data: null,
      signed_at: null,
      status: "ממתין לחתימה" satisfies DocumentStatus,
    })
    .eq("id", id)
    .select(SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "איפוס נכשל" };
  return { data: rowToDoc(data as DocRow) };
}

export async function submitSignature(
  token: string,
  signaturesById: Record<string, string>,
): Promise<{ error?: string }> {
  // Spec 7.x — anon writes go through the SECURITY DEFINER RPC
  // submit_document_signatures, which atomically verifies the
  // token + signed_at is null inside the function. Avoids the
  // enumerable anon UPDATE policy.
  const supabase = await createClient();
  // Need to fetch the row first to know which signature fields the
  // doc has — we go through the same SECURITY DEFINER read RPC.
  const { data: rows, error: readErr } = await supabase.rpc(
    "get_document_by_sign_token",
    { p_token: token },
  );
  if (readErr) return { error: readErr.message };
  const row = (Array.isArray(rows) && rows.length > 0 ? rows[0] : null) as
    | DocRow
    | null;
  if (!row || row.signed_at) {
    return { error: "המסמך לא נמצא או כבר נחתם" };
  }

  const fields = rowSignatureFields(row);
  const now = new Date().toISOString();

  // Legacy path — no fields on the row. Treat as the single-box flow.
  if (fields.length === 0) {
    const data = signaturesById["legacy"] ?? Object.values(signaturesById)[0];
    if (!data) return { error: "חתימה לא הוזנה" };
    const { error } = await supabase.rpc("submit_document_signatures", {
      p_token: token,
      p_signature_fields: null,
      p_signature_data: data,
      p_signature_box: null,
      p_signed_at: now,
      p_status: "חתום" satisfies DocumentStatus,
    });
    if (error) return { error: error.message };
    return {};
  }

  // Multi-field path — merge incoming signatures by id, validate that
  // every field is now filled, then write back through the RPC.
  const merged: SignatureField[] = fields.map((f) => {
    const incoming = signaturesById[f.id];
    if (!incoming) return f;
    return { ...f, signedData: incoming, signedAt: now };
  });
  const allSigned = merged.every((f) => !!f.signedData);
  if (!allSigned) {
    return { error: "יש למלא את כל מקומות החתימה" };
  }
  const { error } = await supabase.rpc("submit_document_signatures", {
    p_token: token,
    p_signature_fields: merged,
    p_signature_data: null,
    p_signature_box: null,
    p_signed_at: now,
    p_status: "חתום" satisfies DocumentStatus,
  });
  if (error) return { error: error.message };
  return {};
}

// ---------------------------------------------------------------------------
// Activities
// ---------------------------------------------------------------------------

export async function listDocumentActivities(
  documentId: string,
): Promise<DocumentActivity[]> {
  if (!(await crmReadAllowed())) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("document_activities")
    .select("id, author, role, body, occurred_at")
    .eq("document_id", documentId)
    .order("occurred_at", { ascending: false });
  if (error || !data) return [];
  return data.map((r) => ({
    id: r.id,
    author: r.author,
    role: r.role,
    body: r.body,
    occurredAt: r.occurred_at,
  }));
}

export async function createDocumentActivity(
  documentId: string,
  body: string,
  author = "",
  role = "",
  occurredAt?: string,
): Promise<{ data?: DocumentActivity; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const row: Record<string, unknown> = {
    user_id: userId,
    document_id: documentId,
    body,
    author,
    role,
  };
  if (occurredAt) row.occurred_at = occurredAt;
  const { data, error } = await supabase
    .from("document_activities")
    .insert(row)
    .select("id, author, role, body, occurred_at")
    .single();
  if (error || !data) return { error: error?.message ?? "הוספה נכשלה" };
  return {
    data: {
      id: data.id,
      author: data.author,
      role: data.role,
      body: data.body,
      occurredAt: data.occurred_at,
    },
  };
}

export async function updateDocumentActivity(
  id: string,
  patch: { body?: string; occurredAt?: string },
): Promise<{ data?: DocumentActivity; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const row: Record<string, unknown> = {};
  if (patch.body !== undefined) row.body = patch.body;
  if (patch.occurredAt !== undefined) row.occurred_at = patch.occurredAt;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("document_activities")
    .update(row)
    .eq("id", id)
    .select("id, author, role, body, occurred_at")
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  return {
    data: {
      id: data.id,
      author: data.author,
      role: data.role,
      body: data.body,
      occurredAt: data.occurred_at,
    },
  };
}

export async function deleteDocumentActivity(
  id: string,
): Promise<{ error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("document_activities")
    .delete()
    .eq("id", id);
  if (error) return { error: error.message };
  return {};
}
