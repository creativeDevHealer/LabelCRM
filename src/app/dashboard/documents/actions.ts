"use server";

import { revalidatePath } from "next/cache";
import { getCurrentActor } from "@/lib/db/current-actor";
import {
  createDocument,
  updateDocument,
  deleteDocuments,
  listDocuments,
  listDocumentsForContact,
  setDocumentsStatus,
  uploadDocumentPdf,
  signedPdfUrl,
  signedPdfUrlByDocId,
  submitSignature,
  unlockDocument,
  resetDocumentSignatures,
  listDocumentActivities,
  createDocumentActivity,
  updateDocumentActivity,
  deleteDocumentActivity,
  type CrmDocument,
  type DocumentInput,
  type DocumentStatus,
  type DocumentActivity,
} from "@/lib/db/documents";
import { createClient } from "@/lib/supabase/server";
import { createNotification } from "@/lib/db/notifications";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";

const touch = () => revalidatePath("/dashboard/documents");

/** Server-action wrapper around `listDocuments`. Used by the contact
 *  drawer's "Attach existing signature" picker. */
export async function listDocumentsAction(): Promise<CrmDocument[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  try {
    return await listDocuments();
  } catch {
    return [];
  }
}

/** Spec 8 §21 — the contact drawer's documents section: only that contact's
 *  documents, not the team's whole list. */
export async function listContactDocumentsAction(
  contactId: string,
): Promise<CrmDocument[]> {
  if (typeof contactId !== "string" || !contactId) return [];
  const gate = await billingReadGateError();
  if (gate) return [];
  try {
    return await listDocumentsForContact(contactId);
  } catch {
    return [];
  }
}

export async function createDocumentAction(
  input: DocumentInput,
): Promise<{ data?: CrmDocument; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await createDocument(input);
  if (!res.error) touch();
  return res;
}

export async function updateDocumentAction(
  id: string,
  patch: Partial<DocumentInput>,
): Promise<{ data?: CrmDocument; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updateDocument(id, patch);
  if (!res.error) touch();
  return res;
}

/** QA BUG-013 — returns the ids actually deleted so the list removes exactly
 *  those; a partial or RLS-denied delete comes back with `error` set. */
export async function deleteDocumentsAction(
  ids: string[],
): Promise<{ error?: string; deletedIds?: string[]; binIds?: string[] }> {
  if (!Array.isArray(ids)) return { error: "בקשה לא תקינה" };
  const gate = await billingGateError();
  if (gate) return { error: gate };
  try {
    const res = await deleteDocuments(ids);
    if ((res.deletedIds?.length ?? 0) > 0) touch();
    return res;
  } catch (e) {
    console.error("deleteDocumentsAction failed", e);
    return { error: "מחיקת המסמך נכשלה. נסו שוב." };
  }
}

export async function setDocumentsStatusAction(
  ids: string[],
  status: DocumentStatus,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await setDocumentsStatus(ids, status);
  if (!res.error) touch();
  return res;
}

/**
 * Upload a PDF for a document. Takes a base64-encoded body so it can be passed
 * through a server action without depending on FormData wiring in the client.
 */
export async function uploadDocumentPdfAction(
  documentId: string,
  filename: string,
  base64: string,
): Promise<{ path?: string; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  // Decode base64 → bytes. Server-side: Buffer is available.
  const bytes = Buffer.from(base64, "base64");
  const res = await uploadDocumentPdf(
    documentId,
    bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer,
    filename,
  );
  if (!res.error) touch();
  return res;
}

/** Persist PDF path + signature box on an existing document. */
export async function attachPdfToDocumentAction(
  id: string,
  pdfPath: string,
  pdfName: string,
  signatureFields: DocumentInput["signatureFields"],
): Promise<{ data?: CrmDocument; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updateDocument(id, {
    pdfPath,
    pdfName,
    signatureFields: signatureFields ?? [],
    // Clear the legacy single-box column so older read paths don't
    // resurrect a stale single-field rendering of a multi-field doc.
    signatureBox: null,
  });
  if (!res.error) touch();
  return res;
}

export async function signedPdfUrlAction(
  path: string,
): Promise<{ url: string | null }> {
  const url = await signedPdfUrl(path);
  return { url };
}

/** Resolve a doc's PDF URL by its id — fallback when `pdf_path` is null
 *  or stale. Lists the per-doc storage folder and signs whatever PDF is
 *  there. */
export async function signedPdfUrlByDocIdAction(
  documentId: string,
): Promise<{ url: string | null }> {
  const url = await signedPdfUrlByDocId(documentId);
  return { url };
}

export async function submitSignatureAction(
  token: string,
  signaturesById: Record<string, string>,
): Promise<{ error?: string }> {
  const res = await submitSignature(token, signaturesById);
  if (!res.error) {
    // Spec 14 — fan a notification out to the document OWNER (the
    // sender) so they know the recipient has signed. Best-effort —
    // a notification failure shouldn't roll back the signature.
    try {
      const supabase = await createClient();
      const { data: doc } = await supabase
        .from("documents")
        .select("user_id, doc_number, title, recipient_name, id")
        .eq("sign_token", token)
        .maybeSingle();
      if (doc?.user_id) {
        const docId: string = doc.id;
        const recipientName: string = doc.recipient_name || "הנמען";
        const docLabel: string = doc.title || `#${doc.doc_number}`;
        await createNotification({
          userId: doc.user_id,
          type: "document.signed",
          title: `המסמך "${docLabel}" נחתם`,
          body: `${recipientName} השלים את החתימה הדיגיטלית.`,
          linkUrl: `/dashboard/documents?openDoc=${docId}`,
        });
      }
    } catch (err) {
      console.warn("[submitSignatureAction] notification fan-out failed:", err);
    }
    touch();
  }
  return res;
}

/**
 * Public unlock: caller supplies the password for a password-protected
 * document and gets back the full doc + a freshly-signed PDF URL on
 * success. The returned PDF URL is short-lived (1h) so a successful unlock
 * doesn't permanently expose the file to anyone who later sees the URL.
 *
 * Safe to call even when no password is set — the helper returns the doc
 * directly in that case, which simplifies the client flow.
 */
export async function unlockDocumentAction(
  token: string,
  password: string,
): Promise<{ doc?: CrmDocument; pdfUrl?: string | null; error?: string }> {
  const res = await unlockDocument(token, password);
  // Spec 7.8 security — set a per-document unlock cookie so other
  // routes (notably `/api/sign/<token>/signed-pdf`) can verify the
  // recipient already entered the right password. The cookie is
  // httpOnly so JS can't forge it; only this action (which verifies
  // the password against the bcrypt hash) ever writes it.
  if (res.doc && !res.error) {
    const { cookies } = await import("next/headers");
    const jar = await cookies();
    jar.set(`doc_unlock_${token}`, "1", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 60 * 60, // 1 hour — matches signedPdfUrl TTL
      path: "/",
    });
  }
  return res;
}

export async function resetDocumentSignaturesAction(
  id: string,
): Promise<{ data?: CrmDocument; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await resetDocumentSignatures(id);
  if (!res.error) touch();
  return res;
}

export async function getDocumentActivitiesAction(
  documentId: string,
): Promise<DocumentActivity[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  return listDocumentActivities(documentId);
}

/**
 * Author/role come from the session, not the caller — see
 * `getCurrentActor`. Call sites previously passed a hardcoded role
 * string, so the timeline showed a label that was not the writer's.
 */
export async function createDocumentActivityAction(
  documentId: string,
  body: string,
  occurredAt?: string,
): Promise<{ data?: DocumentActivity; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const { author, role } = await getCurrentActor();
  const res = await createDocumentActivity(
    documentId,
    body,
    author,
    role,
    occurredAt,
  );
  if (!res.error) touch();
  return res;
}

export async function updateDocumentActivityAction(
  id: string,
  patch: { body?: string; occurredAt?: string },
): Promise<{ data?: DocumentActivity; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await updateDocumentActivity(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deleteDocumentActivityAction(
  id: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteDocumentActivity(id);
  if (!res.error) touch();
  return res;
}
