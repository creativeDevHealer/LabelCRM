/**
 * Payment-receipt PDF generation for billing invoices.
 *
 * Uses pdf-lib with the built-in Helvetica font. Standard PDF fonts are
 * WinAnsi-only (no Hebrew glyphs), so the receipt is intentionally in
 * English/Latin + numerals — a valid, printable proof-of-payment. A full
 * Hebrew tax invoice would require Tranzila's document API or an embedded
 * Hebrew font; this covers the "downloadable receipt" gap.
 *
 * Server-only.
 */

import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export type InvoicePdfInput = {
  invoiceId: string;
  planLabel: string;
  cadence: string;
  amount: number;
  currency: string;
  status: string;
  dateIso: string;
  transactionIndex: string | null;
  customerEmail: string | null;
};

const BRAND = "Label CRM";
const INK = rgb(0.06, 0.07, 0.09);
const MUTED = rgb(0.42, 0.45, 0.5);
const ACCENT = rgb(0.36, 0.3, 1);

export async function buildInvoicePdfBytes(
  input: InvoicePdfInput,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595.28, 841.89]); // A4 portrait
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const { width, height } = page.getSize();
  const left = 56;
  let y = height - 72;

  page.drawText(BRAND, { x: left, y, size: 22, font: bold, color: ACCENT });
  page.drawText("Payment Receipt", {
    x: left,
    y: y - 26,
    size: 13,
    font,
    color: MUTED,
  });
  y -= 70;

  page.drawLine({
    start: { x: left, y },
    end: { x: width - left, y },
    thickness: 1,
    color: rgb(0.9, 0.91, 0.94),
  });
  y -= 34;

  const currency = input.currency === "ILS" ? "ILS" : input.currency;
  const rows: [string, string][] = [
    ["Receipt no.", input.invoiceId.slice(0, 8).toUpperCase()],
    ["Date", formatDate(input.dateIso)],
    ["Plan", `${input.planLabel} (${cadenceLabel(input.cadence)})`],
    ["Status", statusLabel(input.status)],
    ["Billed to", input.customerEmail ?? "-"],
    [
      "Transaction",
      input.transactionIndex ? input.transactionIndex : "-",
    ],
  ];

  for (const [label, value] of rows) {
    page.drawText(label, { x: left, y, size: 11, font, color: MUTED });
    page.drawText(value, {
      x: left + 150,
      y,
      size: 11,
      font: bold,
      color: INK,
    });
    y -= 26;
  }

  y -= 16;
  page.drawLine({
    start: { x: left, y },
    end: { x: width - left, y },
    thickness: 1,
    color: rgb(0.9, 0.91, 0.94),
  });
  y -= 40;

  page.drawText("Total paid", { x: left, y, size: 14, font: bold, color: INK });
  const total = `${input.amount.toFixed(2)} ${currency}`;
  const totalWidth = bold.widthOfTextAtSize(total, 18);
  page.drawText(total, {
    x: width - left - totalWidth,
    y: y - 2,
    size: 18,
    font: bold,
    color: ACCENT,
  });

  page.drawText(
    "This is a computer-generated receipt. Payments are processed securely by Tranzila.",
    { x: left, y: 64, size: 9, font, color: MUTED },
  );

  return pdf.save();
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", {
    year: "numeric",
    month: "short",
    day: "2-digit",
  });
}

function cadenceLabel(c: string): string {
  return c === "yearly" ? "Yearly" : "Monthly";
}

function statusLabel(s: string): string {
  if (s === "complete" || s === "paid") return "Paid";
  if (s === "failed") return "Failed";
  return "Pending";
}
