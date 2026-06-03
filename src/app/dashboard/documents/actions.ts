"use server";

import { revalidatePath } from "next/cache";
import {
  createDocument,
  updateDocument,
  deleteDocuments,
  setDocumentsStatus,
  uploadDocumentPdf,
  signedPdfUrl,
  submitSignature,
  listDocumentActivities,
  createDocumentActivity,
  updateDocumentActivity,
  deleteDocumentActivity,
  type CrmDocument,
  type DocumentInput,
  type DocumentStatus,
  type DocumentActivity,
} from "@/lib/db/documents";

const touch = () => revalidatePath("/dashboard/documents");

export async function createDocumentAction(
  input: DocumentInput,
): Promise<{ data?: CrmDocument; error?: string }> {
  const res = await createDocument(input);
  if (!res.error) touch();
  return res;
}

export async function updateDocumentAction(
  id: string,
  patch: Partial<DocumentInput>,
): Promise<{ data?: CrmDocument; error?: string }> {
  const res = await updateDocument(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deleteDocumentsAction(
  ids: string[],
): Promise<{ error?: string }> {
  const res = await deleteDocuments(ids);
  if (!res.error) touch();
  return res;
}

export async function setDocumentsStatusAction(
  ids: string[],
  status: DocumentStatus,
): Promise<{ error?: string }> {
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
  signatureBox: DocumentInput["signatureBox"],
): Promise<{ data?: CrmDocument; error?: string }> {
  const res = await updateDocument(id, {
    pdfPath,
    pdfName,
    signatureBox: signatureBox ?? null,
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

export async function submitSignatureAction(
  token: string,
  signaturePngDataUrl: string,
): Promise<{ error?: string }> {
  const res = await submitSignature(token, signaturePngDataUrl);
  if (!res.error) touch();
  return res;
}

export async function getDocumentActivitiesAction(
  documentId: string,
): Promise<DocumentActivity[]> {
  return listDocumentActivities(documentId);
}

export async function createDocumentActivityAction(
  documentId: string,
  body: string,
  author = "",
  role = "",
  occurredAt?: string,
): Promise<{ data?: DocumentActivity; error?: string }> {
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
  const res = await updateDocumentActivity(id, patch);
  if (!res.error) touch();
  return res;
}

export async function deleteDocumentActivityAction(
  id: string,
): Promise<{ error?: string }> {
  const res = await deleteDocumentActivity(id);
  if (!res.error) touch();
  return res;
}
