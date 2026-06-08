/** Client-safe document types (no server imports). */

export type DocumentStatus =
  | "טיוטה"
  | "ממתין לחתימה"
  | "חתום";

export const DOCUMENT_STATUSES: DocumentStatus[] = [
  "טיוטה",
  "ממתין לחתימה",
  "חתום",
];

/** Display config for each status pill (matches the design tokens). */
export const DOCUMENT_STATUS_CONFIG: Record<
  DocumentStatus,
  { bg: string; fg: string; dot: string }
> = {
  טיוטה: { bg: "#EAECF0", fg: "#475467", dot: "#98A2B3" },
  "ממתין לחתימה": { bg: "#F3E8FF", fg: "#6B21A8", dot: "#A855F7" },
  חתום: { bg: "#D1FADF", fg: "#027A48", dot: "#12B76A" },
};

/** Signature placement on a single page — fractions of page width/height.
 *  Retained for backward compat with the legacy single-box model; new code
 *  reads `signatureFields` instead. */
export type SignatureBox = {
  /** PDF page number, 1-indexed. */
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

/** A single signature field on a document. Unlike `SignatureBox` which
 *  modeled the single-signer flow, a document can carry an arbitrary
 *  number of these, on different pages, each filled in independently by
 *  the recipient. */
export type SignatureField = {
  /** Stable id submitted by the signer. The client generates `sig-N`
   *  values but any non-empty string is fine. */
  id: string;
  /** 1-indexed PDF page the field sits on. */
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Captured signature as a data: URL, null until the recipient signs. */
  signedData: string | null;
  /** ISO timestamp the field was signed at, null until then. */
  signedAt: string | null;
};

/** Builder for the default signature field — caller assigns the id. */
export function makeDefaultSignatureField(id: string): SignatureField {
  return {
    id,
    ...DEFAULT_SIGNATURE_BOX,
    signedData: null,
    signedAt: null,
  };
}

/** Human label for a field — order-based (`חתימה #1`, `חתימה #2`, …). */
export function signatureFieldLabel(index: number): string {
  return `חתימה #${index + 1}`;
}

/** How the sender wants the sign link delivered when they hit
 *  "Create and Send" in the dialog. The sender's machine actually opens
 *  the chosen channel (mailto / wa.me) — the server doesn't send anything
 *  itself, it just marks the doc as sent. */
export type DocumentDeliveryMethod = "email" | "whatsapp";

export const DOCUMENT_DELIVERY_METHODS: {
  value: DocumentDeliveryMethod;
  label: string;
}[] = [
  { value: "email", label: "מייל" },
  { value: "whatsapp", label: "וואטסאפ" },
];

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
  /** Legacy single-field placement. Kept on the row so older docs render;
   *  new docs leave it null and use `signatureFields`. */
  signatureBox: SignatureBox | null;
  /** Canonical multi-field signature placements. Always an array; empty
   *  when the document doesn't request a signature yet. */
  signatureFields: SignatureField[];
  /** Internal notes for the sending team. Never shown to the recipient,
   *  never included in outgoing emails. */
  notes: string;
  /** Customer-facing message that goes into the email/WhatsApp body
   *  alongside the sign link. NEVER rendered inside the PDF or on the
   *  sign page itself — it's part of the delivery envelope only. */
  emailNotes: string;
  expiresAt: string | null;
  signToken: string | null;
  /** Timestamp the doc first moved out of draft (into "ממתין לחתימה").
   *  Stays set through re-sends so the table column shows the original
   *  send date. */
  sentAt: string | null;
  /** True iff a password is configured for this document. The hash itself
   *  is intentionally NOT exposed to clients — only the boolean. */
  passwordSet: boolean;
  /** Legacy single-signature payload. Only populated for older rows. */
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
  signatureFields?: SignatureField[];
  notes?: string;
  emailNotes?: string;
  expiresAt?: string | null;
  signToken?: string | null;
  sentAt?: string | null;
  /** Cleartext password for the public sign link. Hashed server-side
   *  before persistence. Pass an empty string to clear an existing
   *  password. `undefined` leaves the current password unchanged. */
  password?: string;
};

/**
 * Strip every field that is internal-only or sender-only before handing
 * the doc to a recipient-facing client component / public action result.
 * Belt-and-braces defense against accidentally exposing internal data:
 * the rendering layer might forget to omit a field, but everything that
 * passes through this helper is guaranteed safe to serialize to the
 * recipient's browser.
 *
 *   - `notes` (internal team notes) → blanked
 */
export function sanitizeDocumentForRecipient(doc: CrmDocument): CrmDocument {
  return { ...doc, notes: "" };
}

/** Number of signature fields that have a captured signature. */
export function documentSignedFieldCount(doc: CrmDocument): number {
  return documentSignatureFields(doc).filter((f) => !!f.signedData).length;
}

/** Total signature fields the doc requires. */
export function documentTotalFieldCount(doc: CrmDocument): number {
  return documentSignatureFields(doc).length;
}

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

/** Read the canonical signature-field list off a document. Falls back to
 *  synthesising a single field from the legacy `signatureBox` /
 *  `signatureData` columns when the array is empty so older rows keep
 *  rendering and signing correctly. */
export function documentSignatureFields(
  doc: Pick<
    CrmDocument,
    "signatureFields" | "signatureBox" | "signatureData" | "signedAt"
  >,
): SignatureField[] {
  if (doc.signatureFields && doc.signatureFields.length > 0) {
    return doc.signatureFields;
  }
  if (doc.signatureBox) {
    return [
      {
        id: "legacy",
        page: doc.signatureBox.page,
        x: doc.signatureBox.x,
        y: doc.signatureBox.y,
        w: doc.signatureBox.w,
        h: doc.signatureBox.h,
        signedData: doc.signatureData,
        signedAt: doc.signedAt,
      },
    ];
  }
  return [];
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
  | "sentAt"
  | "signedAt"
  | "signatureProgress"
  | "createdAt"
  | "actions";

export const DOCUMENT_COLUMNS: { key: DocColKey; label: string }[] = [
  { key: "docNumber", label: "מספר מסמך" },
  { key: "status", label: "סטטוס" },
  { key: "recipient", label: "נמען" },
  { key: "linkedPipeline", label: "פייפליין מקושר" },
  { key: "expiresAt", label: "תאריך פג תוקף" },
  { key: "sentAt", label: "תאריך שליחה" },
  { key: "signedAt", label: "תאריך חתימה" },
  { key: "signatureProgress", label: "חתימות" },
  { key: "createdAt", label: "תאריך יצירה" },
  { key: "actions", label: "פעולות" },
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
    case "sentAt":
      return formatDate ? formatDate(doc.sentAt) : doc.sentAt ?? "";
    case "signedAt":
      return formatDate ? formatDate(doc.signedAt) : doc.signedAt ?? "";
    case "signatureProgress": {
      const total = documentTotalFieldCount(doc);
      return total === 0 ? "" : String(total);
    }
    case "actions":
      return "";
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
