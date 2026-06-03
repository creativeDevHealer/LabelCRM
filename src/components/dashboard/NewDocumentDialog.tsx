"use client";

import * as React from "react";
import { CalendarIcon, XIcon } from "@/components/icons";
import { DatePicker } from "@/components/ui/DatePicker";
import { Dropdown } from "@/components/ui/Dropdown";
import type { Contact } from "@/lib/db/contact-types";
import {
  DEFAULT_SIGNATURE_BOX,
  type DocumentInput,
  type DocumentRecipient,
  type SignatureBox,
} from "@/lib/db/document-types";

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
  onClose: () => void;
  onSave: (
    input: DocumentInput,
    pdfFile: File | null,
    signatureBox: SignatureBox | null,
    sendImmediately: boolean,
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
export function NewDocumentDialog({ linkableContacts, onClose, onSave }: Props) {
  const [recipients, setRecipients] = React.useState<DocumentRecipient[]>([]);
  const [linkedPipeline, setLinkedPipeline] = React.useState("");
  const [expiresAt, setExpiresAt] = React.useState<string | null>(null);
  const [notes, setNotes] = React.useState("");
  const [pdfFile, setPdfFile] = React.useState<File | null>(null);
  const [signatureBox, setSignatureBox] = React.useState<SignatureBox>(
    DEFAULT_SIGNATURE_BOX,
  );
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
  };

  const submit = async (sendImmediately: boolean) => {
    if (recipients.length === 0) {
      setError("בחר לפחות נמען אחד לחתימה");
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
    };
    await onSave(input, pdfFile, pdfFile ? signatureBox : null, sendImmediately);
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
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-6 py-4">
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
        <div className="grid max-h-[calc(100vh-200px)] grid-cols-1 gap-0 overflow-y-auto py-6 md:grid-cols-2">
          {/* Form */}
          <div className="flex flex-col gap-4 px-6 md:border-l md:border-[var(--color-border-soft)] md:pl-8">
            <Field label="סוג מסמך">
              <Dropdown
                value="signature"
                onChange={() => {}}
                options={[{ value: "signature", label: "חתימה דיגיטלית" }]}
              />
            </Field>

            <Field label="אנשי קשר מקושרים (מופרד בפסיק)">
              <RecipientChipPicker
                contacts={linkableContacts}
                recipients={recipients}
                onChange={setRecipients}
              />
            </Field>

            <Field label="פייפליין מקושר (אופציונלי)">
              <PipelineChipInput
                value={linkedPipeline}
                onChange={setLinkedPipeline}
              />
            </Field>

            <Field label="תאריך יעד / פג תוקף">
              <button
                ref={dateBtnRef}
                type="button"
                onClick={() => {
                  const rect = dateBtnRef.current?.getBoundingClientRect();
                  if (rect) setDateAnchor(rect);
                }}
                className="flex h-11 w-full items-center justify-between rounded-xl border border-[var(--color-border)] bg-white px-4 text-[14px] outline-none transition-colors hover:border-[var(--color-fg-muted)]"
              >
                <CalendarIcon size={16} className="text-[var(--color-fg-subtle)]" />
                <span
                  className={
                    expiresAt
                      ? "text-[var(--color-fg)]"
                      : "text-[var(--color-fg-subtle)]"
                  }
                >
                  {expiresAt ? fmtExpiresWithTime(expiresAt) : "שנה / חודש / יום"}
                </span>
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

            <Field label="הערות נוספות למסמך">
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="הערות, תנאי תשלום, או מידע נוסף…"
                rows={3}
                className="w-full resize-none rounded-xl border border-[var(--color-border)] bg-white px-4 py-3 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
              />
            </Field>

            <FileDropZone file={pdfFile} onPick={onPickPdf} />
          </div>

          {/* Preview pane (RTL end = left). */}
          <div className="px-6 md:pr-8">
            <p className="mb-3 text-center text-[14px] font-semibold text-[var(--color-fg)]">
              הגדרת אזור חתימה
            </p>
            <SignatureBoxPreview
              pdfUrl={pdfUrl}
              box={signatureBox}
              onChange={setSignatureBox}
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--color-border-soft)] px-6 py-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => submit(true)}
              disabled={submitting}
              className="h-11 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              יצירה ושליחה
            </button>
            <button
              type="button"
              onClick={() => submit(false)}
              disabled={submitting}
              className="h-11 rounded-xl border border-[var(--color-border)] bg-white px-5 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-50"
            >
              יצירת מסמך טיוטה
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
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-[var(--color-fg)]">
        {label}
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
        hidden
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

/**
 * Preview canvas with a draggable + resizable signature-box overlay.
 *
 * Coordinates are stored as fractions of the canvas (0..1). The canvas
 * preserves a portrait A4 aspect so the placement maps to page 1 of the PDF
 * the recipient sees on /sign/<token>.
 */
function SignatureBoxPreview({
  pdfUrl,
  box,
  onChange,
}: {
  pdfUrl: string | null;
  box: SignatureBox;
  onChange: (box: SignatureBox) => void;
}) {
  const canvasRef = React.useRef<HTMLDivElement>(null);

  const startDrag = (e: React.PointerEvent, kind: "move" | "resize") => {
    e.preventDefault();
    e.stopPropagation();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const start = { ...box };
    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / rect.width;
      const dy = (ev.clientY - startY) / rect.height;
      if (kind === "move") {
        onChange({
          ...start,
          x: clamp(start.x + dx, 0, 1 - start.w),
          y: clamp(start.y + dy, 0, 1 - start.h),
        });
      } else {
        onChange({
          ...start,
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
    <div
      ref={canvasRef}
      className="relative mx-auto overflow-hidden rounded-xl border border-[var(--color-border)] bg-white"
      style={{ width: "100%", aspectRatio: "210 / 297" }}
    >
      {pdfUrl ? (
        // PDF.js / pdfjs-dist would render a sharper canvas, but the native
        // browser viewer is enough for placement preview without adding a
        // 2 MB dependency.
        <iframe
          src={`${pdfUrl}#toolbar=0&navpanes=0&scrollbar=0&zoom=page-fit`}
          title="תצוגה מקדימה"
          className="pointer-events-none absolute inset-0 h-full w-full"
        />
      ) : (
        <PlaceholderPagePreview />
      )}

      {/* Drag hint — only while the user hasn't uploaded a PDF yet. Once a
          real page is showing they know what they're dragging. */}
      {!pdfUrl && (
        <p className="pointer-events-none absolute inset-x-0 bottom-2 text-center text-[12px] text-[var(--color-fg-muted)]">
          יש לגרור למיקום הרצוי
        </p>
      )}

      {/* Signature box overlay — sits on top of either preview. */}
      <div
        onPointerDown={(e) => startDrag(e, "move")}
        className="absolute cursor-move rounded-lg border-2 border-dashed border-[var(--color-primary)] bg-[var(--color-primary-bg)]/70 backdrop-blur-[1px]"
        style={{
          left: `${box.x * 100}%`,
          top: `${box.y * 100}%`,
          width: `${box.w * 100}%`,
          height: `${box.h * 100}%`,
        }}
      >
        <div className="flex h-full w-full select-none items-center justify-center text-center text-[11px] font-semibold leading-tight text-[var(--color-primary-strong)]">
          כאן תופיע
          <br />
          החתימה
        </div>
        {/* Resize handle — bottom-left corner (RTL: physical bottom-left). */}
        <button
          type="button"
          onPointerDown={(e) => startDrag(e, "resize")}
          aria-label="שנה גודל"
          className="absolute bottom-[-6px] left-[-6px] h-3 w-3 cursor-nwse-resize rounded-full bg-[var(--color-primary)] ring-2 ring-white"
        />
      </div>
    </div>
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
              onClick={() => add(c)}
              className="flex w-full items-center gap-2 px-3 py-2 text-right text-[13px] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#9DD9B8] text-[10px] font-bold text-white">
                {avatarInitials(c.fullName)}
              </span>
              <span className="min-w-0 flex-1 text-right">
                <span className="block truncate font-semibold text-[var(--color-fg)]">
                  {c.fullName}
                </span>
                <span className="block truncate text-[11px] text-[var(--color-fg-muted)]">
                  {c.phone || c.email}
                </span>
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
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const [editing, setEditing] = React.useState(value.trim().length === 0);
  const inputRef = React.useRef<HTMLInputElement>(null);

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
    <input
      ref={inputRef}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => {
        if (value.trim()) setEditing(false);
      }}
      placeholder="שם הפרויקט או העסקה…"
      className="h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
    />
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

