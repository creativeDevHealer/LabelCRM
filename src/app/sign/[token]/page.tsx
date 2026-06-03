import { notFound } from "next/navigation";
import { getDocumentByToken, signedPdfUrl } from "@/lib/db/documents";
import { SignClient } from "./SignClient";

export default async function SignPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const doc = await getDocumentByToken(token);
  if (!doc) notFound();
  const pdfUrl = doc.pdfPath ? await signedPdfUrl(doc.pdfPath, 3600) : null;

  return <SignClient document={doc} pdfUrl={pdfUrl} />;
}
