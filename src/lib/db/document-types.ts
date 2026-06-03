/** Client-safe document types (no server imports). */

export type DocumentStatus =
  | "טיוטה"
  | "נשלח ללקוח"
  | "ממתין לחתימה"
  | "חתום";

export const DOCUMENT_STATUSES: DocumentStatus[] = [
  "טיוטה",
  "נשלח ללקוח",
  "ממתין לחתימה",
  "חתום",
];

/** Display config for each status pill (matches the design tokens). */
export const DOCUMENT_STATUS_CONFIG: Record<
  DocumentStatus,
  { bg: string; fg: string; dot: string }
> = {
  טיוטה: { bg: "#EAECF0", fg: "#475467", dot: "#98A2B3" },
  "נשלח ללקוח": { bg: "#E0EBFF", fg: "#1E40AF", dot: "#3B82F6" },
  "ממתין לחתימה": { bg: "#F3E8FF", fg: "#6B21A8", dot: "#A855F7" },
  חתום: { bg: "#D1FADF", fg: "#027A48", dot: "#12B76A" },
};

/** Signature placement on page 1 — fractions of page width/height. */
export type SignatureBox = {
  /** PDF page number, 1-indexed. Only page 1 is supported in v1. */
  page: number;
  /** Top-left x as a fraction of page width (0..1). */
  x: number;
  /** Top-left y as a fraction of page height (0..1). */
  y: number;
  /** Width as a fraction of page width (0..1). */
  w: number;
  /** Height as a fraction of page height (0..1). */
  h: number;
};

export const DEFAULT_SIGNATURE_BOX: SignatureBox = {
  page: 1,
  // Roughly centered along the bottom of page 1 to match the Figma reference.
  // The sender drags it elsewhere if a different spot is needed.
  x: 0.33,
  y: 0.78,
  w: 0.34,
  h: 0.08,
};

/** Single document addressee — multiple per document. */
export type DocumentRecipient = {
  contactId: string | null;
  name: string;
  email: string;
  phone: string;
  company: string;
};

export type CrmDocument = {
  id: string;
  docNumber: string;
  title: string;
  status: DocumentStatus;
  pdfPath: string | null;
  pdfName: string | null;
  /** Multi-recipient list. The first entry is treated as the "primary" for
   *  single-name display (e.g. activity log) and the sign token still applies
   *  to the document as a whole. */
  recipients: DocumentRecipient[];
  /** Legacy single-recipient fields — kept readable for older rows. New code
   *  should read `recipients` and treat these as a fallback only. */
  recipientContactId: string | null;
  recipientName: string;
  recipientEmail: string;
  recipientPhone: string;
  linkedPipeline: string;
  signatureBox: SignatureBox | null;
  notes: string;
  expiresAt: string | null;
  signToken: string | null;
  signatureData: string | null;
  signedAt: string | null;
  createdAt: string;
};

export type DocumentInput = {
  docNumber?: string;
  title?: string;
  status?: DocumentStatus;
  pdfPath?: string | null;
  pdfName?: string | null;
  recipients?: DocumentRecipient[];
  recipientContactId?: string | null;
  recipientName?: string;
  recipientEmail?: string;
  recipientPhone?: string;
  linkedPipeline?: string;
  signatureBox?: SignatureBox | null;
  notes?: string;
  expiresAt?: string | null;
  signToken?: string | null;
};

/** Pull a single-recipient view from the (possibly multi-) document. Falls
 *  back to the legacy snapshot columns when `recipients` is empty. */
export function primaryRecipient(
  doc: Pick<
    CrmDocument,
    | "recipients"
    | "recipientContactId"
    | "recipientName"
    | "recipientEmail"
    | "recipientPhone"
  >,
): DocumentRecipient | null {
  if (doc.recipients?.length) return doc.recipients[0];
  if (
    doc.recipientContactId ||
    doc.recipientName ||
    doc.recipientEmail ||
    doc.recipientPhone
  ) {
    return {
      contactId: doc.recipientContactId,
      name: doc.recipientName,
      email: doc.recipientEmail,
      phone: doc.recipientPhone,
      company: "",
    };
  }
  return null;
}

/** Normalize whatever-shape recipient list lives on the doc into the canonical
 *  array. Useful for code paths that still mostly think in single-recipient. */
export function documentRecipients(doc: CrmDocument): DocumentRecipient[] {
  if (doc.recipients?.length) return doc.recipients;
  const p = primaryRecipient(doc);
  return p ? [p] : [];
}

export type DocumentActivity = {
  id: string;
  author: string;
  role: string;
  body: string;
  occurredAt: string;
};

export type DocColKey =
  | "docNumber"
  | "status"
  | "recipient"
  | "linkedPipeline"
  | "expiresAt"
  | "createdAt";

export const DOCUMENT_COLUMNS: { key: DocColKey; label: string }[] = [
  { key: "docNumber", label: "מספר מסמך" },
  { key: "status", label: "סטטוס" },
  { key: "recipient", label: "נמען" },
  { key: "linkedPipeline", label: "פייפליין מקושר" },
  { key: "expiresAt", label: "תאריך פג תוקף" },
  { key: "createdAt", label: "תאריך יצירה" },
];

export const DOCUMENT_COLUMN_LABEL = Object.fromEntries(
  DOCUMENT_COLUMNS.map((c) => [c.key, c.label]),
) as Record<DocColKey, string>;

export function documentColumnValue(
  doc: CrmDocument,
  key: DocColKey,
  formatDate?: (iso: string | null) => string,
): string {
  switch (key) {
    case "docNumber":
      return doc.docNumber;
    case "status":
      return doc.status;
    case "recipient": {
      const list = documentRecipients(doc);
      return list.map((r) => r.name || r.email || r.phone).join(", ");
    }
    case "linkedPipeline":
      return doc.linkedPipeline;
    case "expiresAt":
      return formatDate ? formatDate(doc.expiresAt) : doc.expiresAt ?? "";
    case "createdAt":
      return formatDate ? formatDate(doc.createdAt) : doc.createdAt;
  }
}

/** Free-text search across user-visible document fields. */
export function documentMatchesTextSearch(
  doc: CrmDocument,
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const haystack = [
    doc.docNumber,
    doc.title,
    doc.status,
    doc.recipientName,
    doc.recipientEmail,
    doc.recipientPhone,
    ...documentRecipients(doc).flatMap((r) => [r.name, r.email, r.phone]),
    doc.linkedPipeline,
    doc.notes,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(q);
}
