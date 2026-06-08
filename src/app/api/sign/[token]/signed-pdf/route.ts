import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  buildSignedPdfBytes,
  getDocumentByToken,
} from "@/lib/db/documents";

/**
 * Public-by-token download of the signed copy. The recipient is
 * authenticated by holding the `sign_token`; the public-by-token RLS
 * policy already allows reading the row. We still gate the download on
 * the doc being fully signed (status="חתום") so an unauthenticated party
 * can't grab a half-signed copy — that case is OK for the owner, but the
 * recipient should only see the final signed PDF.
 */
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ token: string }> },
) {
  const { token } = await ctx.params;
  const doc = await getDocumentByToken(token);
  if (!doc) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  if (doc.status !== "חתום") {
    return NextResponse.json(
      { error: "המסמך טרם נחתם" },
      { status: 409 },
    );
  }
  const bytes = await buildSignedPdfBytes(doc);
  if (!bytes) {
    return NextResponse.json(
      { error: "המסמך לא נמצא או חסר קובץ PDF" },
      { status: 404 },
    );
  }
  // Random filename — see the owner route for rationale (the doc title
  // is the recipient's name and exposing it in the recipient's downloads
  // folder is unwanted).
  const stem = randomBytes(8).toString("hex");
  return new Response(bytes as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${stem}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
