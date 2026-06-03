import { createClient } from "@/lib/supabase/server";
import type {
  CrmDocument,
  DocumentActivity,
  DocumentInput,
  DocumentRecipient,
  DocumentStatus,
  SignatureBox,
} from "@/lib/db/document-types";

export type {
  CrmDocument,
  DocumentActivity,
  DocumentInput,
  DocumentRecipient,
  DocumentStatus,
  SignatureBox,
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
  notes: string;
  expires_at: string | null;
  sign_token: string | null;
  signature_data: string | null;
  signed_at: string | null;
  created_at: string;
};

const SELECT =
  "id, doc_number, title, status, pdf_path, pdf_name, recipients, recipient_contact_id, recipient_name, recipient_email, recipient_phone, linked_pipeline, signature_box, notes, expires_at, sign_token, signature_data, signed_at, created_at";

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
    notes: r.notes,
    expiresAt: r.expires_at,
    signToken: r.sign_token,
    signatureData: r.signature_data,
    signedAt: r.signed_at,
    createdAt: r.created_at,
  };
}

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

/** Generate a sequential per-user doc number — "חתימה-001", "חתימה-002", … */
async function nextDocNumber(userId: string): Promise<string> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("documents")
    .select("doc_number")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1);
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
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("documents")
    .select(SELECT)
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return (data as DocRow[]).map(rowToDoc);
}

export async function createDocument(
  input: DocumentInput,
): Promise<{ data?: CrmDocument; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  const supabase = await createClient();
  const docNumber = input.docNumber ?? (await nextDocNumber(userId));
  // Derive the recipients array (and the legacy single-column snapshot, used
  // by the sign page + old reads) from whichever shape the caller supplied.
  const recipients = input.recipients ?? buildLegacyRecipientArray(input);
  const primary = recipients[0] ?? null;
  const { data, error } = await supabase
    .from("documents")
    .insert({
      user_id: userId,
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
      notes: input.notes ?? "",
      expires_at: input.expiresAt ?? null,
      sign_token: input.signToken ?? randomToken(),
    })
    .select(SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "יצירת מסמך נכשלה" };
  return { data: rowToDoc(data as DocRow) };
}

export async function updateDocument(
  id: string,
  patch: Partial<DocumentInput>,
): Promise<{ data?: CrmDocument; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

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
  if (patch.notes !== undefined) row.notes = patch.notes;
  if (patch.expiresAt !== undefined) row.expires_at = patch.expiresAt;
  if (patch.signToken !== undefined) row.sign_token = patch.signToken;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("documents")
    .update(row)
    .eq("id", id)
    .select(SELECT)
    .single();
  if (error || !data) return { error: error?.message ?? "עדכון נכשל" };
  return { data: rowToDoc(data as DocRow) };
}

export async function deleteDocuments(
  ids: string[],
): Promise<{ error?: string }> {
  if (ids.length === 0) return {};
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();

  // Best-effort: collect PDF paths so we can clean up storage when the rows go.
  const { data: rows } = await supabase
    .from("documents")
    .select("id, pdf_path")
    .in("id", ids);
  const paths = (rows ?? [])
    .map((r) => r.pdf_path)
    .filter((p): p is string => !!p);

  const { error } = await supabase.from("documents").delete().in("id", ids);
  if (error) return { error: error.message };

  if (paths.length > 0) {
    // Errors from storage cleanup are non-fatal — the rows are already gone
    // and orphaned objects can be GC'd later.
    await supabase.storage.from("documents").remove(paths);
  }
  return {};
}

export async function setDocumentsStatus(
  ids: string[],
  status: DocumentStatus,
): Promise<{ error?: string }> {
  if (ids.length === 0) return {};
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("documents")
    .update({ status })
    .in("id", ids);
  if (error) return { error: error.message };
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

  // Sanitize filename — strip any path separators a caller might sneak in.
  const safe = filename.replace(/[/\\]+/g, "_");
  const path = `${userId}/${documentId}/${safe}`;
  const { error } = await supabase.storage
    .from("documents")
    .upload(path, fileBuffer, {
      contentType: "application/pdf",
      upsert: true,
    });
  if (error) return { error: error.message };
  return { path };
}

/** Generate a short-lived signed URL for viewing the PDF in the dashboard. */
export async function signedPdfUrl(
  path: string,
  expiresIn = 3600,
): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.storage
    .from("documents")
    .createSignedUrl(path, expiresIn);
  return data?.signedUrl ?? null;
}

// ---------------------------------------------------------------------------
// Public sign flow — fetch by token, submit signature
// ---------------------------------------------------------------------------

export async function getDocumentByToken(
  token: string,
): Promise<CrmDocument | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("documents")
    .select(SELECT)
    .eq("sign_token", token)
    .maybeSingle();
  if (error || !data) return null;
  return rowToDoc(data as DocRow);
}

export async function submitSignature(
  token: string,
  signaturePngDataUrl: string,
): Promise<{ error?: string }> {
  const supabase = await createClient();
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("documents")
    .update({
      signature_data: signaturePngDataUrl,
      signed_at: now,
      status: "חתום" satisfies DocumentStatus,
    })
    .eq("sign_token", token)
    .is("signed_at", null);
  if (error) return { error: error.message };
  return {};
}

// ---------------------------------------------------------------------------
// Activities
// ---------------------------------------------------------------------------

export async function listDocumentActivities(
  documentId: string,
): Promise<DocumentActivity[]> {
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
