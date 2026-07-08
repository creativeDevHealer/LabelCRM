/**
 * Payment-document PDF generation for billing invoices.
 *
 * Renders a Hebrew (RTL) receipt / tax-invoice using an embedded Heebo font
 * (Hebrew + Latin + digits). pdf-lib does no bidi/shaping, so we handle RTL
 * ourselves: pure-Hebrew runs are reversed and right-aligned; numeric/Latin
 * values (amounts, dates, ids, emails) are drawn left-to-right. Hebrew has no
 * cursive joining, so per-run reversal renders correctly.
 *
 * The font is loaded from the bundled TTF (dev) with a CDN fallback (prod);
 * if neither is reachable we fall back to a plain English Helvetica receipt so
 * the download never 500s.
 *
 * ⚠ COMPLIANCE: a self-generated PDF is NOT a legally-valid Israeli חשבונית מס
 * on its own — that requires accounting software with sequential numbering and
 * (for larger amounts) Israel Tax Authority allocation numbers, or Tranzila's
 * invoice-document module. This produces a professional Hebrew receipt with a
 * VAT breakdown; enable BILLING_BUSINESS_TAX_ID to title it "חשבונית מס/קבלה".
 *
 * Server-only.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";

export type InvoicePdfInput = {
  invoiceId: string;
  /** Sequential tax-invoice number (e.g. 2026-00042). Falls back to invoiceId. */
  taxInvoiceNumber?: string | null;
  /** Israel Tax Authority allocation number when configured. */
  itaAllocationNumber?: string | null;
  planLabel: string;
  cadence: string;
  amount: number;
  currency: string;
  status: string;
  dateIso: string;
  transactionIndex: string | null;
  customerEmail: string | null;
};

const INK = rgb(0.06, 0.07, 0.09);
const MUTED = rgb(0.42, 0.45, 0.5);
const ACCENT = rgb(0.36, 0.3, 1);
const HAIRLINE = rgb(0.9, 0.91, 0.94);

const HEEBO_CDNS = [
  "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/heebo/Heebo%5Bwght%5D.ttf",
  "https://raw.githubusercontent.com/google/fonts/main/ofl/heebo/Heebo%5Bwght%5D.ttf",
];

let fontBytesCache: Uint8Array | null | undefined;

async function loadHebrewFontBytes(): Promise<Uint8Array | null> {
  if (fontBytesCache !== undefined) return fontBytesCache;
  // 1) Bundled copy (present in dev / when file tracing includes it).
  try {
    const p = path.join(process.cwd(), "src/lib/billing/fonts/Heebo.ttf");
    const buf = await readFile(p);
    fontBytesCache = new Uint8Array(buf);
    return fontBytesCache;
  } catch {
    /* fall through to CDN */
  }
  // 2) CDN fallback (the app already makes outbound HTTPS calls). Prod
  //    serverless bundles usually won't ship the src/ TTF, so this is the
  //    normal path in production.
  for (const url of HEEBO_CDNS) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        fontBytesCache = new Uint8Array(await res.arrayBuffer());
        return fontBytesCache;
      }
    } catch {
      /* try next */
    }
  }
  fontBytesCache = null;
  return null;
}

import { taxInvoiceCompliant } from "@/lib/billing/tax-invoice";

function businessConfig() {
  return {
    name: process.env.BILLING_BUSINESS_NAME?.trim() || "Label",
    taxId: process.env.BILLING_BUSINESS_TAX_ID?.trim() || "",
    address: process.env.BILLING_BUSINESS_ADDRESS?.trim() || "",
    vatRate: (() => {
      const raw = Number(process.env.BILLING_VAT_RATE?.trim());
      return Number.isFinite(raw) && raw >= 0 ? raw : 18;
    })(),
  };
}

/* ---------------- RTL helpers ---------------- */

const HEBREW_RE = /[\u0590-\u05FF]/;
const LATIN_DIGIT_RE = /[A-Za-z0-9]/;

/** Reverse code points so a pure-Hebrew run renders right-to-left in a
 *  LTR text drawer. Only applied to runs with no Latin/digits. */
function visual(s: string): string {
  if (HEBREW_RE.test(s) && !LATIN_DIGIT_RE.test(s)) {
    return [...s].reverse().join("");
  }
  return s;
}

function fmtDateHe(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("he-IL", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

function cadenceHe(c: string): string {
  return c === "yearly" ? "שנתי" : "חודשי";
}

function statusHe(s: string): string {
  if (s === "complete" || s === "paid") return "שולם";
  if (s === "failed") return "נכשל";
  return "ממתין";
}

function money(n: number, currency: string): string {
  const sym = currency === "ILS" ? "₪" : currency;
  return `${n.toFixed(2)} ${sym}`;
}

/* ---------------- Hebrew renderer ---------------- */

async function buildHebrewPdf(
  input: InvoicePdfInput,
  fontBytes: Uint8Array,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(fontBytes, { subset: true });
  const page = pdf.addPage([595.28, 841.89]); // A4
  const { width, height } = page.getSize();

  const biz = businessConfig();
  const rightMargin = width - 56;
  const leftMargin = 56;
  let y = height - 64;

  const drawRight = (
    text: string,
    yy: number,
    size: number,
    color = INK,
  ) => {
    const t = visual(text);
    const w = font.widthOfTextAtSize(t, size);
    page.drawText(t, { x: rightMargin - w, y: yy, size, font, color });
  };
  const drawLeft = (
    text: string,
    yy: number,
    size: number,
    color = INK,
  ) => {
    page.drawText(visual(text), { x: leftMargin, y: yy, size, font, color });
  };
  const hairline = (yy: number) => {
    page.drawLine({
      start: { x: leftMargin, y: yy },
      end: { x: rightMargin, y: yy },
      thickness: 1,
      color: HAIRLINE,
    });
  };

  const isTaxInvoice = taxInvoiceCompliant();

  // Header — brand (accent) on the right, document title under it.
  drawRight(biz.name, y, 22, ACCENT);
  y -= 26;
  drawRight(isTaxInvoice ? "חשבונית מס / קבלה" : "קבלה", y, 13, MUTED);
  y -= 18;
  if (biz.taxId) {
    drawRight(`עוסק מורשה ${biz.taxId}`, y, 10, MUTED);
    y -= 14;
  }
  const ita = input.itaAllocationNumber?.trim();
  if (ita) {
    drawRight(`הקצאה ${ita}`, y, 10, MUTED);
    y -= 14;
  } else if (biz.taxId && !isTaxInvoice) {
    drawRight(
      "מסמך זה אינו חשבונית מס — חסר מספר הקצאה מרשות המסים",
      y,
      9,
      MUTED,
    );
    y -= 14;
  }
  if (biz.address) {
    drawRight(biz.address, y, 10, MUTED);
    y -= 14;
  }

  y -= 12;
  hairline(y);
  y -= 30;

  // Detail rows: Hebrew label on the right, value on the left.
  const docNumber =
    input.taxInvoiceNumber?.trim() ||
    input.invoiceId.slice(0, 8).toUpperCase();
  const rows: [string, string][] = [
    ["מספר מסמך", docNumber],
    ["תאריך", fmtDateHe(input.dateIso)],
    ["מסלול", `${input.planLabel} · ${cadenceHe(input.cadence)}`],
    ["סטטוס", statusHe(input.status)],
    ["לקוח", input.customerEmail ?? "-"],
    ["אסמכתא", input.transactionIndex || "-"],
  ];
  for (const [label, value] of rows) {
    drawRight(label, y, 11, MUTED);
    drawLeft(value, y, 11, INK);
    y -= 26;
  }

  y -= 10;
  hairline(y);
  y -= 30;

  // Totals (with VAT breakdown when a tax id + rate are configured).
  const gross = input.amount;
  if (isTaxInvoice && biz.vatRate > 0) {
    const net = gross / (1 + biz.vatRate / 100);
    const vat = gross - net;
    drawRight("סכום לפני מע\u201dמ", y, 11, MUTED);
    drawLeft(money(net, input.currency), y, 11, INK);
    y -= 22;
    drawRight(`מע\u201dמ ${biz.vatRate}%`, y, 11, MUTED);
    drawLeft(money(vat, input.currency), y, 11, INK);
    y -= 28;
  }

  drawRight("סה\u201dכ לתשלום", y, 14, INK);
  page.drawText(money(gross, input.currency), {
    x: leftMargin,
    y: y - 2,
    size: 18,
    font,
    color: ACCENT,
  });

  // Footer.
  drawRight(
    "מסמך זה הופק אוטומטית. התשלום בוצע באמצעות Tranzila.",
    64,
    9,
    MUTED,
  );

  return pdf.save();
}

/* ---------------- English fallback (font unavailable) ---------------- */

async function buildEnglishPdf(input: InvoicePdfInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page: PDFPage = pdf.addPage([595.28, 841.89]);
  const font: PDFFont = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const { width, height } = page.getSize();
  const left = 56;
  let y = height - 72;

  const biz = businessConfig();
  page.drawText(biz.name, { x: left, y, size: 22, font: bold, color: ACCENT });
  page.drawText("Payment Receipt", { x: left, y: y - 26, size: 13, font, color: MUTED });
  y -= 70;
  page.drawLine({ start: { x: left, y }, end: { x: width - left, y }, thickness: 1, color: HAIRLINE });
  y -= 34;

  const rows: [string, string][] = [
    ["Receipt no.", input.invoiceId.slice(0, 8).toUpperCase()],
    ["Date", new Date(input.dateIso).toLocaleDateString("en-GB")],
    ["Plan", `${input.planLabel} (${input.cadence})`],
    ["Status", input.status === "complete" ? "Paid" : input.status],
    ["Billed to", input.customerEmail ?? "-"],
    ["Transaction", input.transactionIndex ?? "-"],
  ];
  for (const [label, value] of rows) {
    page.drawText(label, { x: left, y, size: 11, font, color: MUTED });
    page.drawText(value, { x: left + 150, y, size: 11, font: bold, color: INK });
    y -= 26;
  }
  y -= 16;
  page.drawLine({ start: { x: left, y }, end: { x: width - left, y }, thickness: 1, color: HAIRLINE });
  y -= 40;
  page.drawText("Total paid", { x: left, y, size: 14, font: bold, color: INK });
  const total = money(input.amount, input.currency).replace("₪", input.currency === "ILS" ? "ILS" : input.currency);
  const tw = bold.widthOfTextAtSize(total, 18);
  page.drawText(total, { x: width - left - tw, y: y - 2, size: 18, font: bold, color: ACCENT });
  page.drawText(
    "Computer-generated receipt. Payments processed securely by Tranzila.",
    { x: left, y: 64, size: 9, font, color: MUTED },
  );
  return pdf.save();
}

export async function buildInvoicePdfBytes(
  input: InvoicePdfInput,
): Promise<Uint8Array> {
  const fontBytes = await loadHebrewFontBytes();
  if (fontBytes) {
    try {
      return await buildHebrewPdf(input, fontBytes);
    } catch {
      // If Hebrew rendering fails for any reason, fall back rather than 500.
    }
  }
  return buildEnglishPdf(input);
}
