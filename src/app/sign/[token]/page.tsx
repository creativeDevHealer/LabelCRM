import { notFound } from "next/navigation";
import { getDocumentByToken, signedPdfUrl } from "@/lib/db/documents";
import {
  sanitizeDocumentForRecipient,
  type CrmDocument,
} from "@/lib/db/document-types";
import { SignClient } from "./SignClient";
import { SignGate } from "./SignGate";

export default async function SignPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const doc = await getDocumentByToken(token);
  if (!doc) notFound();

  // Password-protected docs: render the gate with ONLY identity info.
  // Signature fields, notes, PDF — everything sensitive — is withheld from
  // the client until the unlock action succeeds. The Supabase row itself is
  // still readable by anyone with the token under the public-by-token RLS
  // policy, but the page-level render doesn't ship those bytes to the
  // client until verification, which is what callers need from "the link
  // shouldn't reveal the document".
  if (doc.passwordSet) {
    const gateDoc: Pick<
      CrmDocument,
      "title" | "docNumber" | "recipientName" | "signToken"
    > = {
      title: doc.title,
      docNumber: doc.docNumber,
      recipientName: doc.recipientName,
      signToken: doc.signToken,
    };
    return <SignGate token={token} doc={gateDoc} />;
  }

  const pdfUrl = doc.pdfPath ? await signedPdfUrl(doc.pdfPath, 3600) : null;
  // Strip internal-only fields BEFORE handing the doc to the client
  // component. Otherwise the bundle would still carry `notes` (internal
  // team notes) in the page source even though we don't render them — a
  // straightforward data leak that's easy to forget at the rendering layer.
  return (
    <SignClient document={sanitizeDocumentForRecipient(doc)} pdfUrl={pdfUrl} />
  );
}
