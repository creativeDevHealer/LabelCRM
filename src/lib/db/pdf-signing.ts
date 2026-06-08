/**
 * Server-side PDF signature embedder.
 *
 * Takes the original PDF bytes for a document plus the array of signature
 * fields (some of which carry `signedData` PNG data URLs) and returns a new
 * PDF where each captured signature is drawn at its declared page + box
 * position. Used by the download routes so an "I signed it" copy actually
 * has the ink in the file, not just in the dashboard overlay.
 *
 * Coordinate translation:
 *   - SignatureField stores `(x, y, w, h)` as fractions of the page in a
 *     TOP-LEFT origin system (matches HTML/CSS).
 *   - PDF user-space has a BOTTOM-LEFT origin, so the y axis is flipped:
 *     `pdfBottom = pageHeight - (y + h) * pageHeight`.
 *   - Page indices are 1-based in `SignatureField.page`; pdf-lib uses
 *     0-based array indices.
 */

import { PDFDocument } from "pdf-lib";
import type { SignatureField } from "@/lib/db/document-types";

export async function embedSignaturesInPdf(
  pdfBytes: Uint8Array | ArrayBuffer,
  fields: SignatureField[],
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();
  for (const f of fields) {
    if (!f.signedData) continue;
    const pageIdx = Math.max(0, Math.min(pages.length - 1, f.page - 1));
    const page = pages[pageIdx];
    const { width: pw, height: ph } = page.getSize();

    // Decode the data URL. The recipient client always exports PNG via
    // canvas.toDataURL("image/png"), so we don't need to sniff format.
    const commaIdx = f.signedData.indexOf(",");
    if (commaIdx < 0) continue;
    const base64 = f.signedData.slice(commaIdx + 1);
    let pngBytes: Uint8Array;
    try {
      pngBytes = Buffer.from(base64, "base64");
    } catch {
      continue;
    }
    if (pngBytes.byteLength === 0) continue;

    let img;
    try {
      img = await pdfDoc.embedPng(pngBytes);
    } catch {
      // Fall back to JPG in case a client ever sends one — pdf-lib only
      // accepts PNG or JPG, and PNG is the only format we currently emit.
      try {
        img = await pdfDoc.embedJpg(pngBytes);
      } catch {
        continue;
      }
    }

    const drawW = f.w * pw;
    const drawH = f.h * ph;
    const drawX = f.x * pw;
    // y is measured from the top in our model; pdf-lib measures from the
    // bottom. Convert.
    const drawY = ph - (f.y + f.h) * ph;
    page.drawImage(img, {
      x: drawX,
      y: drawY,
      width: drawW,
      height: drawH,
    });
  }
  return pdfDoc.save();
}
