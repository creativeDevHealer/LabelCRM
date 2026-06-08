import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  buildSignedPdfBytes,
  type CrmDocument,
} from "@/lib/db/documents";

type DocRow = {
  id: string;
  pdf_path: string | null;
  signature_fields: unknown;
};

/**
 * Owner-authenticated download of the "signed copy" — the original PDF
 * with every captured signature drawn on it. We do NOT just sign-URL the
 * stored object because the stored PDF is the original; signatures live
 * in `signature_fields[i].signedData` and are stamped at request time.
 *
 * Auth: relies on the Supabase session cookie. The select runs through
 * RLS, so a user only gets back rows they own; non-owners 404.
 */
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("documents")
    .select("id, pdf_path, signature_fields")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const row = data as DocRow;
  // We only need the fields buildSignedPdfBytes inspects; everything else
  // can be left as defaults. Cast through a Partial since the real doc has
  // many more fields the helper doesn't read.
  const docLike = {
    pdfPath: row.pdf_path,
    signatureFields: Array.isArray(row.signature_fields)
      ? row.signature_fields
      : [],
  } as unknown as CrmDocument;
  const bytes = await buildSignedPdfBytes(docLike);
  if (!bytes) {
    return NextResponse.json(
      { error: "המסמך לא נמצא או חסר קובץ PDF" },
      { status: 404 },
    );
  }
  // Use a fresh random filename per download — exposing the document
  // title (which today equals the recipient's name) in the saved-file
  // listing is a privacy leak when multiple signed PDFs sit next to each
  // other on disk. 16 hex chars is 64 bits of entropy; collisions inside
  // a user's downloads folder are effectively impossible.
  const stem = randomBytes(8).toString("hex");
  return new Response(bytes as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${stem}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
