"use client";

import * as React from "react";
import { CalendarIcon, SpinnerIcon, XIcon } from "@/components/icons";
import { DatePicker } from "@/components/ui/DatePicker";
import { Dropdown } from "@/components/ui/Dropdown";
import { PasswordInput } from "@/components/ui/PasswordInput";
import type { Contact } from "@/lib/db/contact-types";
import {
  DOCUMENT_DELIVERY_METHODS,
  makeDefaultSignatureField,
  signatureFieldLabel,
  type DocumentDeliveryMethod,
  type DocumentInput,
  type DocumentRecipient,
  type SignatureField,
} from "@/lib/db/document-types";
import { HIDDEN_FILE_INPUT_CLS } from "@/components/ui/useFileDrop";

const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB — matches the design copy.

/** Format "YYYY-MM-DD[THH:MM]" for the expiration trigger label. */
function fmtExpiresWithTime(value: string): string {
  const [datePart, timePart] = value.split("T");
  const d = new Date(datePart);
  if (Number.isNaN(d.getTime())) return value;
  const date = d.toLocaleDateString("he-IL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  return timePart ? `${date} ${timePart.slice(0, 5)}` : date;
}

type Props = {
  linkableContacts: Contact[];
  /** Pipeline items offered by the "linked project" field. */
  opportunities?: { id: string; title: string; contactId: string | null }[];
  /** Pre-add a recipient by contact id when the dialog opens. Used by
   *  the contact drawer's "Create Document" quick action. */
  initialRecipientId?: string;
  /** Hide the "Linked Contacts" picker. Set by callers that already
   *  know the recipient (e.g. the contact drawer's quick action — the
   *  recipient is implicitly this contact). The value still flows
   *  through `initialRecipientId`. */
  hideRecipients?: boolean;
  onClose: () => void;
  onSave: (
    input: DocumentInput,
    pdfFile: File | null,
    signatureFields: SignatureField[],
    sendImmediately: boolean,
    deliveryMethod: DocumentDeliveryMethod,
  ) => void | Promise<void>;
};

/**
 * "מסמך חדש" — create a digital-signature document. Two-pane modal:
 *  - LEFT: PDF preview with a draggable, resizable signature-box overlay.
 *  - RIGHT: form (recipient, linked pipeline, expiration, notes, file upload).
 *
 * The signature box stores its position as fractions of the preview pane so
 * the placement carries 1:1 to the same-aspect view shown to the recipient.
 * Page 1 only in v1 — a multi-page picker would land in this same overlay.
 */
export function NewDocumentDialog({
  linkableContacts,
  opportunities = [],
  initialRecipientId,
  hideRecipients = false,
  onClose,
  onSave,
}: Props) {
  const [recipients, setRecipients] = React.useState<DocumentRecipient[]>(
    () => {
      if (!initialRecipientId) return [];
      const c = linkableContacts.find((x) => x.id === initialRecipientId);
      if (!c) return [];
      return [
        {
          contactId: c.id,
          name: c.fullName,
          email: c.email,
          phone: c.phone,
          company: c.company,
        },
      ];
    },
  );
  const [linkedPipeline, setLinkedPipeline] = React.useState("");
  // Spec 7.7 — Default expiry is 30 days from creation. ISO yyyy-mm-dd
  // so the existing DatePicker renders the right initial selection.
  const defaultExpiresAt = React.useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().slice(0, 10);
  }, []);
  const [expiresAt, setExpiresAt] = React.useState<string | null>(
    defaultExpiresAt,
  );
  const [notes, setNotes] = React.useState("");
  const [emailNotes, setEmailNotes] = React.useState("");
  const [pdfFile, setPdfFile] = React.useState<File | null>(null);
  // Spec 7.6 — signature placement is only meaningful AFTER a PDF is
  // uploaded. Start with an empty fields array; the first default
  // field gets seeded by the `pdfFile` effect below once a file is
  // chosen. The toolbar "+ הוספה לעמוד N" button is also disabled
  // while `!pdfUrl`, and the canvas placeholder reads as
  // "upload first" — so the user can't accidentally place a field
  // they'd lose when an actual PDF arrives.
  const [signatureFields, setSignatureFields] = React.useState<
    SignatureField[]
  >([]);
  const [activeFieldIdx, setActiveFieldIdx] = React.useState(0);
  // Optional password protection. Toggled via a checkbox; the input only
  // renders when the toggle is on. The submit handler trims whitespace and
  // refuses a toggle-on / empty-password combination.
  const [passwordEnabled, setPasswordEnabled] = React.useState(false);
  const [password, setPassword] = React.useState("");
  // Delivery channel for the sign link. Used only when the user clicks
  // "Create and Send" — drafts skip delivery entirely. The parent reads
  // this off the onSave call and fires the right client-side action.
  const [deliveryMethod, setDeliveryMethod] =
    React.useState<DocumentDeliveryMethod>("email");
  const [dateAnchor, setDateAnchor] = React.useState<DOMRect | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const dateBtnRef = React.useRef<HTMLButtonElement>(null);

  // Derive the preview URL from the file. Lives until the file is swapped or
  // the modal unmounts — the cleanup runs in both cases.
  const pdfUrl = React.useMemo(
    () => (pdfFile ? URL.createObjectURL(pdfFile) : null),
    [pdfFile],
  );
  React.useEffect(() => {
    if (!pdfUrl) return;
    return () => URL.revokeObjectURL(pdfUrl);
  }, [pdfUrl]);

  // Best-effort page-count detection so the page nav can clamp at the last
  // page. We avoid pulling in pdfjs-dist (~2MB) and instead inspect the raw
  // PDF bytes: the root /Pages dict has a /Count N entry, and each page
  // object is marked /Type /Page (with trailing space — /Pages also matches
  // /Type /Pages, so we exclude it). Falls back to null if neither hint is
  // found (encrypted / heavily-compressed PDFs), in which case the nav
  // stays unbounded — same behavior as before.
  const [pdfPageCount, setPdfPageCount] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!pdfFile) {
       
      setPdfPageCount(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const buf = await pdfFile.arrayBuffer();
        // PDF structure markers are ASCII even when the content streams are
        // binary; latin1 decoding preserves byte values 1:1.
        const text = new TextDecoder("latin1").decode(new Uint8Array(buf));
        // A naive `/Count N` scan over the whole file overcounts because
        // outline trees, structure trees, and form-field arrays each have
        // their own /Count and they're often larger than the page count.
        // Restrict to /Count entries that appear inside a /Type /Pages
        // dict — only the page tree's nodes have that pair. Take the max
        // value across matches: each intermediate node holds the count of
        // its subtree, and the root holds the document-wide total.
        let max = 0;
        const pagesRe = /\/Type\s*\/Pages\b/g;
        let m: RegExpExecArray | null;
        while ((m = pagesRe.exec(text))) {
          const windowEnd = Math.min(m.index + 1000, text.length);
          const window = text.substring(m.index, windowEnd);
          const cm = /\/Count\s+(\d+)/.exec(window);
          if (cm) {
            const n = Number(cm[1]);
            if (Number.isFinite(n) && n > max) max = n;
          }
        }
        if (max === 0) {
          // Fallback: count /Type /Page declarations. `(?![A-Za-z])` keeps
          // us from matching /Type /Pages (the page-tree node type).
          const pageRe = /\/Type\s*\/Page(?![A-Za-z])/g;
          let count = 0;
          while (pageRe.exec(text)) count += 1;
          max = count;
        }
        if (!cancelled) setPdfPageCount(max > 0 ? max : null);
      } catch {
        if (!cancelled) setPdfPageCount(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pdfFile]);

  const onPickPdf = (file: File | null) => {
    if (!file) return;
    if (file.type !== "application/pdf") {
      setError("רק קבצי PDF נתמכים");
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setError("הקובץ גדול מ-10MB");
      return;
    }
    setError(null);
    setPdfFile(file);
    // Spec 7.6 — seed one default signature field on first upload so
    // the user doesn't have to think about field management to send a
    // single-signature doc. Only fires when the fields array is still
    // empty (re-uploading shouldn't clobber custom placements).
    setSignatureFields((prev) =>
      prev.length === 0 ? [makeDefaultSignatureField("sig-1")] : prev,
    );
    setActiveFieldIdx(0);
  };

  const submit = async (sendImmediately: boolean) => {
    // Spec 7.7 — required fields are File Upload, Linked Contact,
    // Expiry Date. Check all three before any network call.
    if (!pdfFile) {
      setError("יש להעלות קובץ PDF לפני שמירה");
      return;
    }
    if (recipients.length === 0) {
      setError("יש לבחור איש קשר מקושר לחתימה");
      return;
    }
    if (!expiresAt) {
      setError("יש לבחור תאריך פג תוקף");
      return;
    }
    const trimmedPassword = password.trim();
    if (passwordEnabled && !trimmedPassword) {
      setError("יש להזין סיסמה או לבטל את אבטחת המסמך");
      return;
    }
    setSubmitting(true);
    const primary = recipients[0];
    const input: DocumentInput = {
      title: primary.name,
      recipients,
      linkedPipeline: linkedPipeline.trim(),
      expiresAt: expiresAt || null,
      notes: notes.trim(),
      emailNotes: emailNotes.trim(),
      // Only send a `password` key when the toggle is on. `undefined`
      // means "leave alone" downstream; an empty string would clear it.
      ...(passwordEnabled ? { password: trimmedPassword } : {}),
    };
    await onSave(
      input,
      pdfFile,
      pdfFile ? signatureFields : [],
      sendImmediately,
      deliveryMethod,
    );
    setSubmitting(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex w-full max-w-[1100px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        {/* Header — title at RTL start (right), X at RTL end (left). */}
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
          <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
            הפקת מסמך חדש
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            <XIcon size={18} />
          </button>
        </div>

        {/* Body — two columns. Source order = RTL grid order:
              first child  → RTL start (right) = form
              second child → RTL end   (left)  = preview
            A 1px divider on the form's inner (physical-left) edge separates
            the two halves. */}
        <div className="grid max-h-[calc(100dvh-200px)] grid-cols-1 gap-0 overflow-y-auto py-6 md:grid-cols-2">
          {/* Form */}
          <div className="flex flex-col gap-4 px-4 sm:px-6 md:border-l md:border-[var(--color-border-soft)] md:pl-8">
            <Field label="סוג מסמך">
              <Dropdown
                value="signature"
                onChange={() => {}}
                options={[{ value: "signature", label: "חתימה דיגיטלית" }]}
              />
            </Field>

            {/* Recipients picker hidden when the caller already knows
                the target (e.g. contact drawer's quick action — the
                recipient is implicit from the surface the dialog
                opened from). The seeded recipient still ships with the
                payload. */}
            {!hideRecipients && (
              <Field
                label="איש קשר מקושר"
                required
                tooltip="בחר לפחות איש קשר אחד שיחתום על המסמך. ניתן להזין יותר מאחד מופרדים בפסיק."
              >
                <RecipientChipPicker
                  contacts={linkableContacts}
                  recipients={recipients}
                  onChange={setRecipients}
                />
              </Field>
            )}

            <Field label="פרויקט מקושר (אופציונלי)">
              <PipelineChipInput
                value={linkedPipeline}
                onChange={setLinkedPipeline}
                projects={opportunities}
                preferredContactIds={recipients
                  .map((r) => r.contactId)
                  .filter((id): id is string => !!id)}
              />
            </Field>

            <Field
              label="תאריך פג תוקף"
              required
              tooltip="לאחר תאריך זה הנמען לא יוכל לחתום על המסמך. ברירת מחדל: 30 ימים מהיום."
            >
              {/* Source order with `dir="rtl"` (inherited): first flex
                  child lands on the RTL start (right), last on the RTL end
                  (left). Order [span, icon] keeps the placeholder text
                  right-aligned and the calendar icon on the left. */}
              <button
                ref={dateBtnRef}
                type="button"
                onClick={() => {
                  const rect = dateBtnRef.current?.getBoundingClientRect();
                  if (rect) setDateAnchor(rect);
                }}
                className="flex h-11 w-full items-center justify-between rounded-xl border border-[var(--color-border)] bg-white px-4 text-[14px] outline-none transition-colors hover:border-[var(--color-fg-muted)]"
              >
                <span
                  className={
                    expiresAt
                      ? "text-[var(--color-fg)]"
                      : "text-[var(--color-fg-subtle)]"
                  }
                >
                  {expiresAt ? fmtExpiresWithTime(expiresAt) : "שנה / חודש / יום"}
                </span>
                <CalendarIcon size={16} className="text-[var(--color-fg-subtle)]" />
              </button>
              {dateAnchor && (
                <DatePicker
                  value={(expiresAt ?? "").split("T")[0] || null}
                  time={((expiresAt ?? "").split("T")[1] ?? "09:00").slice(0, 5)}
                  initialWithTime={(expiresAt ?? "").includes("T")}
                  anchorRect={dateAnchor}
                  onChange={(d, t) => {
                    if (d === null) {
                      setExpiresAt(null);
                    } else {
                      setExpiresAt(t ? `${d}T${t}` : d);
                    }
                  }}
                  onClose={() => setDateAnchor(null)}
                />
              )}
            </Field>

            {/* Customer-facing message — goes into the outgoing email /
                WhatsApp body alongside the sign link. NEVER rendered
                inside the PDF or on the sign page. */}
            <Field
              label="הערות בגוף ההודעה ללקוח"
              tooltip="טקסט זה ייכלל בגוף ההודעה שתישלח ללקוח (במייל / וואטסאפ) יחד עם הקישור לחתימה."
            >
              <textarea
                value={emailNotes}
                onChange={(e) => setEmailNotes(e.target.value)}
                placeholder="לדוגמא: שלום, מצורף מסמך לחתימה. נשמח לקבל את חתימתך עד יום ראשון."
                rows={3}
                className="w-full resize-none rounded-xl border border-[var(--color-border)] bg-white px-4 py-3 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
              />
            </Field>

            {/* Internal notes — for the sending team only. Never shown to
                the recipient, never sent in any outgoing message. The
                helper text below is explicit so the sender doesn't mistake
                this for the customer-facing body above. */}
            <Field
              label="הערות פנימיות"
              tooltip="הערות פנימיות לצוות בלבד. לא יישלחו ללקוח ולא יוצגו במסמך."
            >
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="הערות לשימוש הצוות בלבד…"
                rows={3}
                className="w-full resize-none rounded-xl border border-[var(--color-border)] bg-white px-4 py-3 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
              />
              <p className="mt-1.5 text-[12px] text-[var(--color-fg-muted)]">
                הערות אלו לא יישלחו ללקוח.
              </p>
            </Field>

            {/* Password protection — toggle + input. When the toggle is on
                the input is required (validated at submit). The recipient
                will be prompted for this exact password on the sign page.
                Source order [checkbox, lock-icon, label] with `dir="rtl"`
                flex-row places the checkbox on the RTL start (right),
                lock icon just to its left, then the label. */}
            <div className="flex flex-col gap-2">
              <label className="flex cursor-pointer items-center gap-2 text-[13px] font-medium text-[var(--color-fg)]">
                <input
                  type="checkbox"
                  checked={passwordEnabled}
                  onChange={(e) => {
                    setPasswordEnabled(e.target.checked);
                    if (!e.target.checked) setPassword("");
                  }}
                  className="h-4 w-4 rounded border-[var(--color-border)] accent-[var(--color-primary)]"
                />
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="11" width="18" height="11" rx="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
                <span>הגנה בסיסמה</span>
              </label>
              {passwordEnabled && (
                <PasswordInput
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="הזן סיסמה"
                  dir="rtl"
                  autoComplete="new-password"
                />
              )}
              {passwordEnabled && (
                <p className="text-[12px] text-[var(--color-fg-muted)]">
                  הנמען יידרש להזין סיסמה זו לפני פתיחת המסמך.
                </p>
              )}
            </div>

            {/* Spec 7.7 — File upload is required. Wrap the drop zone
                in a Field so the asterisk + label match the other
                required rows above. */}
            <Field
              label="קובץ PDF"
              required
              tooltip="קובץ ה-PDF הוא חובה לחתימה דיגיטלית. מקסימום 10MB."
            >
              <FileDropZone file={pdfFile} onPick={onPickPdf} />
            </Field>
          </div>

          {/* Preview pane (RTL end = left). */}
          <div className="px-4 sm:px-6 md:pr-8">
            <p className="mb-3 text-center text-[14px] font-semibold text-[var(--color-fg)]">
              הגדרת אזור חתימה
            </p>
            <SignatureFieldsEditor
              pdfUrl={pdfUrl}
              fields={signatureFields}
              onChange={setSignatureFields}
              activeIdx={activeFieldIdx}
              onActiveChange={setActiveFieldIdx}
              pageCount={pdfPageCount}
            />
          </div>
        </div>

        {/* Footer — two rows. The first row picks the delivery channel
            for the sign link; the choice only takes effect when "Create
            and Send" is clicked (drafts skip delivery). The "Send" button
            label rewrites to reflect the chosen channel so the user sees
            what's about to happen. */}
        <div className="flex flex-col gap-3 border-t border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] font-medium text-[var(--color-fg-muted)]">
              אופן השליחה:
            </span>
            {DOCUMENT_DELIVERY_METHODS.map((m) => {
              const active = deliveryMethod === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => setDeliveryMethod(m.value)}
                  className={[
                    "rounded-full border px-3 py-1 text-[12px] font-medium transition-colors",
                    active
                      ? "border-[var(--color-primary)] bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
                      : "border-[var(--color-border)] bg-white text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]",
                  ].join(" ")}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => submit(true)}
                disabled={submitting}
                aria-busy={submitting || undefined}
                className="relative h-11 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <span className={submitting ? "invisible" : ""}>
                  {deliveryMethodSendLabel(deliveryMethod)}
                </span>
                {submitting && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 grid place-items-center"
                  >
                    <SpinnerIcon size={18} />
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => submit(false)}
                disabled={submitting}
                aria-busy={submitting || undefined}
                className="relative h-11 rounded-xl border border-[var(--color-border)] bg-white px-5 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-50"
              >
                <span className={submitting ? "invisible" : ""}>
                  יצירת מסמך טיוטה
                </span>
                {submitting && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 grid place-items-center"
                  >
                    <SpinnerIcon size={18} />
                  </span>
                )}
              </button>
            </div>
            <div className="flex items-center gap-4">
              {error && (
                <span className="text-[13px] font-medium text-[#FF2056]">
                  {error}
                </span>
              )}
              <button
                type="button"
                onClick={onClose}
                className="text-[14px] font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
              >
                ביטול
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Label for the primary send button — reflects the chosen delivery
 *  channel so the click target reads as the action it actually performs. */
function deliveryMethodSendLabel(method: DocumentDeliveryMethod): string {
  switch (method) {
    case "email":
      return "שליחה במייל";
    case "whatsapp":
      return "שליחה בוואטסאפ";
  }
}

function Field({
  label,
  tooltip,
  required = false,
  children,
}: {
  label: string;
  /** Optional hover hint rendered as a small info bubble next to the label.
   *  Uses CSS-only hover (`group-hover`) — no JS state, no portal — so it
   *  stays cheap and accessible: the icon also carries the same text on
   *  its `aria-label` so screen readers expose it. */
  tooltip?: string;
  /** Spec 7.7 — paint a red asterisk after the label and mark the
   *  underlying control aria-required. The submit handler still does
   *  the actual blocking check; the asterisk is the user-facing
   *  affordance that says "this is required". */
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center gap-1.5 text-[13px] font-medium text-[var(--color-fg)]">
        <span>
          {label}
          {required && (
            <span
              aria-hidden="true"
              className="ms-1 text-[var(--color-error,#FF2056)]"
            >
              *
            </span>
          )}
        </span>
        {tooltip && (
          <span className="group relative inline-flex">
            <span
              aria-label={tooltip}
              className="grid h-4 w-4 cursor-help place-items-center rounded-full bg-[var(--color-bg-soft)] text-[10px] font-bold text-[var(--color-fg-muted)] transition-colors group-hover:bg-[var(--color-primary-bg)] group-hover:text-[var(--color-primary-strong)]"
            >
              ?
            </span>
            {/* Bubble appears on hover. start-0 anchors it to the RTL
                start (right) so it doesn't run off the dialog edge on
                narrow viewports. */}
            <span
              role="tooltip"
              className="pointer-events-none absolute top-full z-10 mt-2 w-max max-w-[260px] rounded-lg bg-[var(--color-fg)] px-3 py-2 text-[12px] font-medium leading-snug text-white opacity-0 shadow-[0_4px_14px_rgba(15,17,21,0.18)] transition-opacity group-hover:opacity-100"
              style={{ insetInlineStart: 0 }}
            >
              {tooltip}
            </span>
          </span>
        )}
      </span>
      {children}
    </label>
  );
}

function FileDropZone({
  file,
  onPick,
}: {
  file: File | null;
  onPick: (file: File | null) => void;
}) {
  const [dragging, setDragging] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const f = e.dataTransfer.files?.[0];
        if (f) onPick(f);
      }}
      onClick={() => inputRef.current?.click()}
      className={[
        "flex cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors",
        dragging
          ? "border-[var(--color-primary)] bg-[var(--color-primary-bg)]"
          : "border-[var(--color-border)] bg-[var(--color-bg-soft)]/40 hover:border-[var(--color-fg-muted)]",
      ].join(" ")}
    >
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf"
        tabIndex={-1}
        className={HIDDEN_FILE_INPUT_CLS}
        onChange={(e) => onPick(e.target.files?.[0] ?? null)}
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/assets/upload-document.svg"
        alt=""
        width={64}
        height={64}
        className="select-none"
        draggable={false}
      />
      {file ? (
        <>
          <span className="text-[13px] font-semibold text-[var(--color-fg)]">
            {file.name}
          </span>
          <span className="text-[12px] text-[var(--color-fg-muted)]">
            {(file.size / 1024).toFixed(0)} KB · לחץ להחלפה
          </span>
        </>
      ) : (
        <>
          <span className="text-[13px] font-semibold text-[var(--color-fg)]">
            גרור קובץ לכאן או לחץ להעלאה
          </span>
          <span className="text-[12px] text-[var(--color-fg-muted)]">
            נתמכים קבצי PDF בלבד (עד 10MB)
          </span>
        </>
      )}
    </div>
  );
}

/** Allocate the next stable signature-field id from the existing list. We
 *  scan for the largest numeric suffix on `sig-N` ids and bump it. New
 *  fields keep their id forever (even after removals/reorders) so the
 *  signing client's per-field state isn't disturbed by sender edits. */
function nextSigId(fields: SignatureField[]): string {
  let max = 0;
  for (const f of fields) {
    const m = /^sig-(\d+)$/.exec(f.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `sig-${max + 1}`;
}

/**
 * Multi-field signature editor. Each field is a per-page rectangle. The
 * active field is the one being dragged/resized; clicking another chip
 * (or another field's outline on the canvas) switches focus. Adding a
 * field drops it on the currently-visible page so the user can move it
 * into position immediately.
 *
 * Coordinates are stored as fractions (0..1) of the page rect — same
 * mapping the /sign/<token> page uses, so placement carries 1:1.
 */
function SignatureFieldsEditor({
  pdfUrl,
  fields,
  onChange,
  activeIdx,
  onActiveChange,
  pageCount,
}: {
  pdfUrl: string | null;
  fields: SignatureField[];
  onChange: (fields: SignatureField[]) => void;
  activeIdx: number;
  onActiveChange: (idx: number) => void;
  /** Total pages, or null if detection failed (then the next button stays
   *  unbounded). */
  pageCount: number | null;
}) {
  const canvasRef = React.useRef<HTMLDivElement>(null);
  const activeField = fields[activeIdx] ?? fields[0] ?? null;
  // Page currently shown in the iframe; defaults to the active field's
  // page so the editor opens focused on the right page on first render.
  const [currentPage, setCurrentPage] = React.useState<number>(
    activeField?.page && activeField.page > 0 ? activeField.page : 1,
  );

  const goToPage = (next: number) => {
    if (next < 1) return;
    if (pageCount != null && next > pageCount) return;
    setCurrentPage(next);
  };
  const atLastPage = pageCount != null && currentPage >= pageCount;
  const onPageFields = fields
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => f.page === currentPage);

  // Helpers to update a specific field by index immutably.
  const patchField = (idx: number, patch: Partial<SignatureField>) => {
    onChange(
      fields.map((f, i) => (i === idx ? { ...f, ...patch } : f)),
    );
  };
  const removeField = (idx: number) => {
    if (fields.length <= 1) return;
    const next = fields.filter((_, i) => i !== idx);
    onChange(next);
    // Keep the active index pointing at something valid.
    if (activeIdx >= next.length) onActiveChange(next.length - 1);
    else if (idx < activeIdx) onActiveChange(activeIdx - 1);
  };
  const addField = () => {
    const id = nextSigId(fields);
    // Stagger new fields slightly so two fields on the same page don't
    // sit exactly on top of each other. We offset by ~6% horizontally
    // and ~10% vertically per same-page sibling, capped inside the page.
    const samePageCount = fields.filter((f) => f.page === currentPage).length;
    const offset = samePageCount * 0.06;
    const base = makeDefaultSignatureField(id);
    const newField: SignatureField = {
      ...base,
      page: currentPage,
      x: clamp(base.x + offset, 0, 1 - base.w),
      y: clamp(base.y - offset, 0, 1 - base.h),
    };
    onChange([...fields, newField]);
    onActiveChange(fields.length);
  };

  // Selecting a field also flips the iframe to that field's page.
  const selectField = (idx: number) => {
    onActiveChange(idx);
    const targetPage = fields[idx]?.page ?? 1;
    if (targetPage !== currentPage) setCurrentPage(targetPage);
  };

  // Clamp current page if pageCount detection finishes and our current
  // page is past the end; also clamp the per-field pages so nothing is
  // persisted to a page that doesn't exist.
  React.useEffect(() => {
    if (pageCount == null) return;
    if (currentPage > pageCount) {
       
      setCurrentPage(pageCount);
    }
    const overflow = fields.some((f) => f.page > pageCount);
    if (overflow) {
      onChange(
        fields.map((f) => (f.page > pageCount ? { ...f, page: pageCount } : f)),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageCount]);

  const startDrag = (
    e: React.PointerEvent,
    idx: number,
    kind: "move" | "resize",
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Switch focus to the field the user grabbed.
    if (idx !== activeIdx) onActiveChange(idx);
    const rect = canvas.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const start = { ...fields[idx] };
    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / rect.width;
      const dy = (ev.clientY - startY) / rect.height;
      if (kind === "move") {
        patchField(idx, {
          x: clamp(start.x + dx, 0, 1 - start.w),
          y: clamp(start.y + dy, 0, 1 - start.h),
        });
      } else {
        patchField(idx, {
          w: clamp(start.w + dx, 0.08, 1 - start.x),
          h: clamp(start.h + dy, 0.04, 1 - start.y),
        });
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <>
      {/* Page navigation — prev/next around the page indicator. */}
      {pdfUrl && (
        <div className="mb-2 flex items-center justify-between gap-2 text-[12px] text-[var(--color-fg-muted)]">
          <button
            type="button"
            onClick={() => goToPage(currentPage - 1)}
            disabled={currentPage <= 1}
            aria-label="עמוד קודם"
            className="grid h-7 w-7 place-items-center rounded-full transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="m9 18 6-6-6-6" />
            </svg>
          </button>
          <span className="font-medium" translate="no">
            עמוד <span>{currentPage}</span>
            {pageCount != null && (
              <span className="text-[var(--color-fg-subtle)]"> / {pageCount}</span>
            )}
          </span>
          <button
            type="button"
            onClick={() => goToPage(currentPage + 1)}
            disabled={atLastPage}
            aria-label="עמוד הבא"
            className="grid h-7 w-7 place-items-center rounded-full transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button>
        </div>
      )}

      {/* Field-management strip — one chip per field plus an "add" button. */}
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        {fields.map((f, i) => {
          const isActive = i === activeIdx;
          return (
            <div
              key={f.id}
              className={[
                "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition-colors",
                isActive
                  ? "border-[var(--color-primary)] bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
                  : "border-[var(--color-border)] bg-white text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]",
              ].join(" ")}
            >
              <button
                type="button"
                onClick={() => selectField(i)}
                className="cursor-pointer font-semibold"
              >
                {signatureFieldLabel(i)}{" "}
                <span className="font-normal opacity-70" translate="no">
                  · עמוד {f.page}
                </span>
              </button>
              {fields.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeField(i)}
                  aria-label={`הסר ${signatureFieldLabel(i)}`}
                  className="grid h-4 w-4 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-white hover:text-[#FF2056]"
                >
                  <XIcon size={10} />
                </button>
              )}
            </div>
          );
        })}
        {/* Spec 7.6 — signature placement requires an uploaded PDF.
            The button stays visible for affordance discoverability,
            but is disabled until a PDF is loaded. Hover title explains
            why it's grayed out. */}
        <button
          type="button"
          onClick={addField}
          disabled={!pdfUrl}
          title={!pdfUrl ? "יש להעלות קובץ PDF כדי להוסיף שדות חתימה" : undefined}
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-[var(--color-primary)] bg-white px-2.5 py-1 text-[11px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-primary-bg)] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-white"
        >
          <span className="text-[13px] leading-none">+</span>
          <span translate="no">הוספה לעמוד {currentPage}</span>
        </button>
      </div>

      <div
        ref={canvasRef}
        className="relative mx-auto overflow-hidden rounded-xl border border-[var(--color-border)] bg-white"
        style={{ width: "100%", aspectRatio: "210 / 297" }}
      >
        {pdfUrl ? (
          // Locked single-page view.
          //   - `zoom=page-fit` fits one page to the viewport.
          //   - `pointer-events-none` absorbs wheel/keyboard so the user
          //     can't scroll past the current page on multi-page PDFs
          //     (`scrollbar=0` alone is ignored by some Chrome versions).
          //   - `clipPath: inset(0 20px 0 0)` clips the rightmost ~20px,
          //     which is where Chrome's PDF viewer paints its scrollbar
          //     on multi-page docs. The PDF viewer fits the page into
          //     `iframe-width minus scrollbar-width`, so clipping the
          //     scrollbar zone never crops actual page content.
          //   - `key={currentPage}` remounts the iframe so `#page=N`
          //     navigation actually takes effect (browsers ignore hash
          //     updates on a live iframe).
          //   - Sibling overlay handlers stopPropagation, so drags on the
          //     signature boxes never reach this iframe.
          <iframe
            key={currentPage}
            src={`${pdfUrl}#page=${currentPage}&toolbar=0&navpanes=0&scrollbar=0&statusbar=0&zoom=page-fit`}
            title="תצוגה מקדימה"
            className="pointer-events-none absolute inset-0 h-full w-full"
            style={{ clipPath: "inset(0 20px 0 0)" }}
          />
        ) : (
          <PlaceholderPagePreview />
        )}

        {/* Spec 7.6 — until a PDF is uploaded, the placeholder reads
            as an explicit "upload first" prompt instead of dragging
            instructions that don't apply yet. */}
        {!pdfUrl && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-center text-[var(--color-fg-muted)]">
            <svg
              width="32"
              height="32"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <line x1="12" y1="18" x2="12" y2="12" />
              <polyline points="9 15 12 12 15 15" />
            </svg>
            <p className="text-[13px] font-semibold">
              יש להעלות קובץ PDF תחילה
            </p>
            <p className="px-6 text-[12px]">
              הוספת שדות חתימה תיפתח אחרי שיועלה קובץ.
            </p>
          </div>
        )}

        {/* Nudge when the user navigated to a page that has no fields yet
            — clarifies that adding a field will land on THIS page, so the
            per-page placement is discoverable. */}
        {pdfUrl && onPageFields.length === 0 && (
          <div
            className="pointer-events-none absolute inset-x-6 top-1/2 -translate-y-1/2 rounded-xl bg-white/85 px-4 py-3 text-center text-[12px] font-medium text-[var(--color-fg-muted)] shadow-[0_4px_12px_rgba(15,17,21,0.08)] backdrop-blur-sm"
            translate="no"
          >
            אין מקומות חתימה בעמוד {currentPage}. לחצו &quot;הוספה לעמוד {currentPage}&quot;
            כדי לסמן מיקום בעמוד זה.
          </div>
        )}

        {/* Spec 7.6 — signature-field overlays only render when a PDF
            is actually present. Without this guard a seeded field
            ghosts on top of the "upload first" placeholder. */}
        {pdfUrl && onPageFields.map(({ f, i }) => {
          const isActive = i === activeIdx;
          return (
            <div
              key={f.id}
              onPointerDown={(e) => startDrag(e, i, "move")}
              className={[
                "absolute rounded-lg border-2 border-dashed transition-colors",
                isActive
                  ? "cursor-move border-[var(--color-primary)] bg-[var(--color-primary-bg)]/70 backdrop-blur-[1px]"
                  : "cursor-pointer border-[var(--color-fg-subtle)] bg-white/30 hover:bg-[var(--color-primary-bg)]/40",
              ].join(" ")}
              style={{
                left: `${f.x * 100}%`,
                top: `${f.y * 100}%`,
                width: `${f.w * 100}%`,
                height: `${f.h * 100}%`,
              }}
            >
              <div className="flex h-full w-full select-none flex-col items-center justify-center text-center text-[10px] font-semibold leading-tight text-[var(--color-primary-strong)]">
                <span>
                  {signatureFieldLabel(i)}{" "}
                  <span className="font-normal opacity-70" translate="no">
                    · עמוד {f.page}
                  </span>
                </span>
                {isActive && (
                  <span className="text-[9px] font-normal opacity-70">
                    כאן תופיע החתימה
                  </span>
                )}
              </div>
              {isActive && (
                <button
                  type="button"
                  onPointerDown={(e) => startDrag(e, i, "resize")}
                  aria-label="שנה גודל"
                  className="absolute bottom-[-6px] left-[-6px] h-3 w-3 cursor-nwse-resize rounded-full bg-[var(--color-primary)] ring-2 ring-white"
                />
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

function PlaceholderPagePreview() {
  // Header (logo on the RTL-start side = left, badge on RTL-end = right) and a
  // few mock text bars in varying widths. Matches the Figma reference for
  // the dialog's signature-area preview.
  return (
    <div className="absolute inset-0 flex flex-col gap-3 px-8 py-8">
      <div dir="ltr" className="mb-4 flex items-center justify-between">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/assets/logo.svg"
          alt="Label"
          width={88}
          height={22}
          className="select-none"
          draggable={false}
        />
        <span className="h-5 w-20 rounded bg-[var(--color-bg-soft)]" />
      </div>
      <span className="h-2 w-4/5 self-center rounded bg-[var(--color-bg-soft)]" />
      <span className="h-2 w-11/12 self-center rounded bg-[var(--color-bg-soft)]" />
      <span className="h-2 w-3/4 self-center rounded bg-[var(--color-bg-soft)]" />
      <span className="h-2 w-5/6 self-center rounded bg-[var(--color-bg-soft)]" />
      <span className="h-2 w-2/3 self-center rounded bg-[var(--color-bg-soft)]" />
    </div>
  );
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/* -------------------------------------------------------------------------
 * Recipient chip picker — multi-recipient. Each selected contact is shown as
 * a chip with an × to remove it. Typing in the input filters the suggestion
 * list below; clicking a suggestion appends it to the recipients array.
 * ----------------------------------------------------------------------- */
function RecipientChipPicker({
  contacts,
  recipients,
  onChange,
}: {
  contacts: Contact[];
  recipients: DocumentRecipient[];
  onChange: (next: DocumentRecipient[]) => void;
}) {
  const [query, setQuery] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const selectedIds = new Set(
    recipients.map((r) => r.contactId).filter((x): x is string => !!x),
  );

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [open]);

  const filtered = contacts
    .filter((c) => {
      if (selectedIds.has(c.id)) return false;
      if (!query.trim()) return true;
      const q = query.toLowerCase();
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.company.toLowerCase().includes(q) ||
        c.phone.includes(q) ||
        c.email.toLowerCase().includes(q)
      );
    })
    .slice(0, 30);

  const add = (c: Contact) => {
    onChange([
      ...recipients,
      {
        contactId: c.id,
        name: c.fullName,
        email: c.email,
        phone: c.phone,
        company: c.company,
      },
    ]);
    setQuery("");
    inputRef.current?.focus();
  };

  const removeAt = (i: number) =>
    onChange(recipients.filter((_, idx) => idx !== i));

  return (
    <div ref={wrapRef} className="relative">
      <div
        onClick={() => {
          inputRef.current?.focus();
          setOpen(true);
        }}
        className="flex min-h-[44px] w-full flex-wrap items-center gap-1.5 rounded-xl border border-[var(--color-border)] bg-white px-3 py-2 text-[14px] focus-within:border-[var(--color-primary)]"
      >
        {recipients.map((r, i) => (
          <span
            key={`${r.contactId ?? i}-${i}`}
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-bg-soft)] py-1 pl-1.5 pr-2 text-[12px] font-medium text-[var(--color-fg)]"
          >
            <span className="grid h-5 w-5 place-items-center rounded-full bg-[#9DD9B8] text-[10px] font-bold text-white">
              {avatarInitials(r.name || r.email || r.phone)}
            </span>
            <span>{r.name || r.email || r.phone}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                removeAt(i);
              }}
              aria-label="הסר"
              className="grid h-4 w-4 place-items-center rounded-full text-[var(--color-fg-subtle)] transition-colors hover:bg-white hover:text-[var(--color-fg)]"
            >
              <XIcon size={11} />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder={
            recipients.length === 0 ? "למשל: דנה לוי, רוני כהן..." : ""
          }
          className="min-w-[120px] flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)]"
        />
      </div>
      {open && filtered.length > 0 && (
        <div className="absolute inset-x-0 top-full z-10 mt-1 max-h-[220px] overflow-y-auto rounded-xl border border-[var(--color-border)] bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)]">
          {filtered.map((c) => (
            <button
              key={c.id}
              type="button"
              // Selection fires on pointer-down, not click. A click on a menu
              // item first blurs the search input, and any handler that closes
              // the menu on blur/outside-press unmounts this button before the
              // click event can land — so the row highlights and nothing
              // happens. preventDefault keeps focus in the input for the next
              // recipient.
              onPointerDown={(e) => {
                e.preventDefault();
                add(c);
              }}
              className="flex w-full items-center gap-2 px-3 py-2 text-right text-[13px] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#9DD9B8] text-[10px] font-bold text-white">
                {avatarInitials(c.fullName)}
              </span>
              <span className="min-w-0 flex-1 text-right">
                <span className="block truncate font-semibold text-[var(--color-fg)]">
                  {c.fullName}
                </span>
                {c.phone && (
                  <span
                    dir="ltr"
                    className="block truncate text-right text-[11px] text-[var(--color-fg-muted)]"
                  >
                    {c.phone}
                  </span>
                )}
                {c.email && (
                  <span
                    dir="ltr"
                    className="block truncate text-right text-[11px] text-[var(--color-fg-muted)]"
                  >
                    {c.email}
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function avatarInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return parts[0][0] + parts[1][0];
  return name.trim().slice(0, 2) || "?";
}

/* -------------------------------------------------------------------------
 * Pipeline chip input — when the field has text, it renders as a chip
 * prefixed with a small link-chain icon (matches the design's
 * "פייפליין מקושר" field). Empty state shows a plain placeholder.
 * ----------------------------------------------------------------------- */
function PipelineChipInput({
  value,
  onChange,
  projects = [],
  preferredContactIds = [],
}: {
  value: string;
  onChange: (v: string) => void;
  /** Projects to offer. Typing a name that isn't in the list still works —
   *  the field stores a title string, so a free-text value is never lost. */
  projects?: { id: string; title: string; contactId: string | null }[];
  /** Projects belonging to the chosen recipients float to the top: when you
   *  are sending a document to someone, the project it concerns is almost
   *  always one of theirs. */
  preferredContactIds?: string[];
}) {
  const [editing, setEditing] = React.useState(value.trim().length === 0);
  const [open, setOpen] = React.useState(false);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [open]);

  const preferredKey = preferredContactIds.join(",");
  const preferred = React.useMemo(
    () => new Set(preferredKey ? preferredKey.split(",") : []),
    [preferredKey],
  );
  const suggestions = React.useMemo(() => {
    const q = value.trim().toLowerCase();
    const matches = projects.filter(
      (p) => !q || p.title.toLowerCase().includes(q),
    );
    // Stable partition — the recipient's own projects first, rest after.
    return [
      ...matches.filter((p) => p.contactId && preferred.has(p.contactId)),
      ...matches.filter((p) => !p.contactId || !preferred.has(p.contactId)),
    ].slice(0, 20);
  }, [projects, value, preferred]);

  if (!editing && value.trim()) {
    return (
      <div
        onClick={() => {
          setEditing(true);
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
        className="flex min-h-[44px] w-full cursor-text flex-wrap items-center gap-1.5 rounded-xl border border-[var(--color-border)] bg-white px-3 py-2 text-[14px] hover:border-[var(--color-fg-muted)]"
      >
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-bg-soft)] py-1 pl-1.5 pr-2 text-[12px] font-medium text-[var(--color-fg)]">
          <LinkChainGlyph />
          <span>{value}</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange("");
              setEditing(true);
            }}
            aria-label="הסר"
            className="grid h-4 w-4 place-items-center rounded-full text-[var(--color-fg-subtle)] transition-colors hover:bg-white hover:text-[var(--color-fg)]"
          >
            <XIcon size={11} />
          </button>
        </span>
      </div>
    );
  }

  return (
    <div ref={wrapRef} className="relative">
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          // Only collapse to a chip once the menu is gone, otherwise picking
          // an option would race the blur.
          if (!open && value.trim()) setEditing(false);
        }}
        placeholder="בחר פרויקט או הקלד שם…"
        className="h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
      />
      {open && suggestions.length > 0 && (
        <div className="absolute inset-x-0 top-full z-10 mt-1 max-h-[220px] overflow-y-auto rounded-xl border border-[var(--color-border)] bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)]">
          {suggestions.map((p) => (
            <button
              key={p.id}
              type="button"
              // Same reason as the recipient menu: click loses the race
              // against blur, pointer-down does not.
              onPointerDown={(e) => {
                e.preventDefault();
                onChange(p.title);
                setOpen(false);
                setEditing(false);
              }}
              className="flex w-full items-center gap-2 px-3 py-2 text-right text-[13px] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              <LinkChainGlyph />
              <span className="min-w-0 flex-1 truncate font-medium text-[var(--color-fg)]">
                {p.title}
              </span>
              {p.contactId && preferred.has(p.contactId) && (
                <span className="shrink-0 rounded-full bg-[var(--color-primary-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--color-primary-strong)]">
                  של הנמען
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function LinkChainGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="text-[var(--color-fg-muted)]"
    >
      <path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" />
      <path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />
    </svg>
  );
}

