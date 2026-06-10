import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import {
  buildSignedPdfBytes,
  getDocumentByToken,
} from "@/lib/db/documents";

/**
 * Public-by-token download of the signed copy. The recipient is
 * authenticated by holding the `sign_token`; the public-by-token RLS
 * policy already allows reading the row. Two gates:
 *   1. doc.status === "חתום" — only the fully-signed PDF is offered
 *      to the recipient.
 *   2. If the doc has a password, the request MUST carry the
 *      `doc_unlock_<token>` cookie set by `unlockDocumentAction`.
 *      Without it, the SignGate UI was bypassed and the bytes
 *      shouldn't be released.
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
  // Password gate. Mirrors what `/sign/<token>/page.tsx` enforces in
  // the UI; without this check the recipient could skip the SignGate
  // entirely by fetching this URL directly.
  if (doc.passwordSet) {
    const jar = await cookies();
    if (jar.get(`doc_unlock_${token}`)?.value !== "1") {
      return NextResponse.json(
        { error: "המסמך נעול בסיסמה" },
        { status: 401 },
      );
    }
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
