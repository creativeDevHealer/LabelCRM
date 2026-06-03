"use client";

import * as React from "react";
import {
  CalendarIcon,
  CheckIcon,
  FileTextIcon,
  LayersIcon,
  MailIcon,
  XIcon,
} from "@/components/icons";
import { ActivityComposer } from "@/components/dashboard/ActivityComposer";
import { createPortal } from "react-dom";
import { DatePicker } from "@/components/ui/DatePicker";
import type { Contact } from "@/lib/db/contact-types";
import {
  type CrmDocument,
  type DocumentActivity,
  type DocumentInput,
  type DocumentRecipient,
  type DocumentStatus,
  DOCUMENT_STATUSES,
  DOCUMENT_STATUS_CONFIG,
  documentRecipients,
} from "@/lib/db/document-types";
import {
  createDocumentActivityAction,
  deleteDocumentActivityAction,
  getDocumentActivitiesAction,
  signedPdfUrlAction,
  updateDocumentActivityAction,
} from "@/app/dashboard/documents/actions";

type Props = {
  document: CrmDocument;
  linkableContacts: Contact[];
  currentUser: string;
  onClose: () => void;
  onUpdate: (
    id: string,
    patch: Partial<DocumentInput>,
  ) => Promise<CrmDocument | null>;
  onDelete: () => void;
  onToast: (msg: string) => void;
};

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  // Accept either "YYYY-MM-DD" or a full ISO; only parse the date portion.
  const [datePart] = iso.split("T");
  const d = new Date(datePart);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("he-IL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

/** Show "DD/MM/YYYY HH:MM" when the value carries a time, "DD/MM/YYYY" when
 * it's date-only. Mirrors Tasks/Contacts so date+time fields render the
 * same everywhere. */
function fmtDateWithTime(value: string | null): string {
  if (!value) return "—";
  const [datePart, timePart] = value.split("T");
  const date = fmtDate(datePart);
  return timePart ? `${date} ${timePart.slice(0, 5)}` : date;
}

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Right-edge slide-in drawer mirroring the contact/task drawer. Shows the
 * three top-row action buttons (copy link / email / whatsapp), the recipient
 * + linked-pipeline section, the PDF preview, and the activity log composer.
 */
export function DocumentDrawerPanel({
  document: doc,
  linkableContacts,
  currentUser,
  onClose,
  onUpdate,
  onDelete,
  onToast,
}: Props) {
  const [pdfUrl, setPdfUrl] = React.useState<string | null>(null);
  const [activities, setActivities] = React.useState<DocumentActivity[]>([]);
  const [actErr, setActErr] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState("");
  const [actAt, setActAt] = React.useState(() => new Date().toISOString());
  const [editingActId, setEditingActId] = React.useState<string | null>(null);
  const [confirmDeleteActId, setConfirmDeleteActId] = React.useState<
    string | null
  >(null);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [expiresAnchor, setExpiresAnchor] = React.useState<DOMRect | null>(null);
  const expiresBtnRef = React.useRef<HTMLButtonElement>(null);

  // Close on Escape — same pattern as Tasks/Contacts drawer.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Fetch a signed URL for the stored PDF. Always resolves inside an async
  // callback so we don't trip the "setState synchronously in effect" rule.
  React.useEffect(() => {
    let cancelled = false;
    const path = doc.pdfPath;
    (async () => {
      const next = path ? (await signedPdfUrlAction(path)).url : null;
      if (!cancelled) setPdfUrl(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [doc.pdfPath]);

  React.useEffect(() => {
    let cancelled = false;
    getDocumentActivitiesAction(doc.id).then((rows) => {
      if (!cancelled) setActivities(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [doc.id]);

  const publicSignUrl =
    typeof window !== "undefined" && doc.signToken
      ? `${window.location.origin}/sign/${doc.signToken}`
      : "";

  const copyLink = async () => {
    if (!publicSignUrl) return;
    try {
      await navigator.clipboard.writeText(publicSignUrl);
      onToast("הקישור הועתק");
      await logAuto(`קישור החתימה הועתק על ידי ${currentUser}.`);
    } catch {
      onToast("ההעתקה נכשלה");
    }
  };

  const sendEmail = async () => {
    if (!publicSignUrl) return;
    const subject = encodeURIComponent(`חתימה דיגיטלית: ${doc.title || doc.docNumber}`);
    const body = encodeURIComponent(
      `שלום ${doc.recipientName || ""},\n\nנשלח אליך מסמך לחתימה.\nליחצו כאן לחתימה: ${publicSignUrl}\n`,
    );
    window.location.assign(
      `mailto:${doc.recipientEmail}?subject=${subject}&body=${body}`,
    );
    await markSent("נשלח באמצעות מייל.");
  };

  const sendWhatsapp = async () => {
    if (!publicSignUrl) return;
    const text = encodeURIComponent(
      `שלום ${doc.recipientName || ""},\nנשלח אליך מסמך לחתימה: ${publicSignUrl}`,
    );
    const phone = doc.recipientPhone.replace(/[^\d]/g, "");
    const url = phone
      ? `https://wa.me/${phone}?text=${text}`
      : `https://wa.me/?text=${text}`;
    window.open(url, "_blank", "noopener,noreferrer");
    await markSent("נשלח באמצעות וואטסאפ.");
  };

  const logAuto = async (body: string) => {
    const res = await createDocumentActivityAction(
      doc.id,
      body,
      "אוטומציה",
      "מערכת",
    );
    if (res.data) setActivities((prev) => [res.data!, ...prev]);
  };

  const markSent = async (body: string) => {
    if (doc.status === "טיוטה") {
      await onUpdate(doc.id, { status: "נשלח ללקוח" });
    }
    await logAuto(body);
  };

  // Add an activity OR commit an edit when editingActId is set — mirrors
  // Tasks's drawer composer behavior.
  const addActivity = () => {
    const body = draft.trim();
    if (!body) return;
    if (editingActId) {
      void updateDocumentActivityAction(editingActId, {
        body,
        occurredAt: actAt,
      }).then((r) => {
        if (r.error || !r.data) {
          setActErr(r.error ?? "עדכון נכשל");
          return;
        }
        setActivities((p) =>
          p.map((a) => (a.id === editingActId ? r.data! : a)),
        );
        setEditingActId(null);
        setDraft("");
        setActAt(new Date().toISOString());
      });
      return;
    }
    setDraft("");
    void createDocumentActivityAction(
      doc.id,
      body,
      currentUser,
      "מנהל צוות",
      actAt,
    ).then((r) => {
      if (r.error || !r.data) {
        setActErr(r.error ?? "הוספה נכשלה");
        return;
      }
      setActivities((p) => [r.data!, ...p]);
      setActAt(new Date().toISOString());
    });
  };

  const removeActivity = async (id: string) => {
    setActivities((p) => p.filter((a) => a.id !== id));
    setConfirmDeleteActId(null);
    const res = await deleteDocumentActivityAction(id);
    if (res.error) onToast(res.error);
  };

  const attachFiles = (files: FileList) => {
    const names = Array.from(files)
      .map((f) => f.name)
      .join(", ");
    setDraft((d) => `${d}${d ? "\n" : ""}📎 ${names}\n`);
  };

  const cfg = DOCUMENT_STATUS_CONFIG[doc.status];

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-[70] bg-black/30 backdrop-blur-sm"
    >
      <aside
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="drawer-anim-left absolute left-0 top-0 flex h-full w-full max-w-[640px] flex-col overflow-hidden bg-[var(--color-bg-soft)] shadow-[8px_0_40px_rgba(15,17,21,0.25)]"
      >
        {/* Header — copy of Tasks' drawer header: brand icon, editable title
            with status pill + ID + created date row, and an RTL-end action
            cluster that swaps in an inline "אישור מחיקה / ביטול" pill when
            the trash button is clicked (double-confirm). */}
        <div className="shrink-0 bg-white px-5 pb-4 pt-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[var(--color-primary)] text-white">
                <FileTextIcon size={20} />
              </span>
              <div className="min-w-0 flex-1 text-right">
                <h2 className="truncate text-[19px] font-bold text-[var(--color-fg)]">
                  {doc.title || "מסמך חתימה"}
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--color-fg-muted)]">
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                    style={{ backgroundColor: cfg.bg, color: cfg.fg }}
                  >
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: cfg.dot }}
                    />
                    {doc.status}
                  </span>
                  <span className="text-[var(--color-fg-subtle)]">|</span>
                  <span className="text-[11px]">#{doc.docNumber}</span>
                  <span className="text-[var(--color-fg-subtle)]">|</span>
                  <span className="text-[11px]">
                    נוצר ב-{fmtDate(doc.createdAt)}
                  </span>
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {confirmDelete && (
                <div className="inline-flex h-9 items-stretch overflow-hidden whitespace-nowrap rounded-full border border-[#FF2056]">
                  <button
                    type="button"
                    onClick={onDelete}
                    className="inline-flex items-center gap-1.5 bg-[#FF2056] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#e01b4c]"
                  >
                    אישור מחיקה
                    <TrashGlyphSmall />
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="border-s border-[#FF2056] bg-white px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
                  >
                    ביטול
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label="מחק מסמך"
                className="grid h-9 w-9 place-items-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] transition-colors hover:text-[#FF2056]"
              >
                <TrashGlyphSmall />
              </button>
              <span className="h-6 w-px bg-[var(--color-border)]" />
              <button
                type="button"
                onClick={onClose}
                aria-label="סגור"
                className="grid h-9 w-9 place-items-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="scrollbar-modern flex-1 space-y-4 overflow-y-auto px-5 py-5">
          {/* Action row — three buttons */}
          <div className="grid grid-cols-3 gap-3">
            <DrawerCommButton onClick={copyLink} label="העתק קישור" icon={<LinkGlyph />} />
            <DrawerCommButton onClick={sendEmail} label="שליחה במייל" icon={<MailIcon size={18} />} />
            <DrawerCommButton onClick={sendWhatsapp} label="שליחה בוואטסאפ" icon={<WhatsappGlyph />} />
          </div>

          {/* Linked contacts — chip-style picker matching the design. */}
          <DrawerSection
            icon={<PersonGlyph />}
            title="אנשי קשר מקושרים"
          >
            <RecipientChipRow
              doc={doc}
              contacts={linkableContacts}
              onChange={async (next) => {
                await onUpdate(doc.id, { recipients: next });
              }}
            />
          </DrawerSection>

          {/* Linked pipeline — single-value chip with edit/delete. */}
          <DrawerSection
            icon={<LayersIcon size={16} />}
            title="פייפליין מקושר"
          >
            <PipelineChipRow
              value={doc.linkedPipeline}
              onChange={(v) => onUpdate(doc.id, { linkedPipeline: v })}
            />
          </DrawerSection>

          {/* Status + expiration on the same row. Status renders as a
              clickable pill (matches the table & Tasks' StatusCell);
              expiration carries an optional time component, same shape as
              tasks.due_date. */}
          <div className="grid grid-cols-2 gap-4">
            <DrawerMeta
              icon={<LayersIcon size={14} />}
              label="סטטוס"
              value={
                <DocStatusCell
                  status={doc.status}
                  onChange={(s) => onUpdate(doc.id, { status: s })}
                />
              }
            />
            <DrawerMeta
              icon={<CalendarIcon size={14} />}
              label="פג תוקף"
              value={
                <button
                  ref={expiresBtnRef}
                  type="button"
                  onClick={() => {
                    setExpiresAnchor(
                      expiresBtnRef.current?.getBoundingClientRect() ?? null,
                    );
                  }}
                  className={
                    doc.expiresAt
                      ? "font-bold text-[var(--color-fg)] hover:underline"
                      : "font-medium text-[var(--color-fg-subtle)] hover:underline"
                  }
                >
                  {doc.expiresAt ? fmtDateWithTime(doc.expiresAt) : "—"}
                </button>
              }
            />
          </div>
          {expiresAnchor && (
            <DatePicker
              value={(doc.expiresAt ?? "").split("T")[0] || null}
              time={((doc.expiresAt ?? "").split("T")[1] ?? "09:00").slice(0, 5)}
              initialWithTime={(doc.expiresAt ?? "").includes("T")}
              anchorRect={expiresAnchor}
              onChange={(d, t) => {
                if (d !== null) {
                  onUpdate(doc.id, { expiresAt: t ? `${d}T${t}` : d });
                }
              }}
              onClose={() => setExpiresAnchor(null)}
            />
          )}

          {/* PDF preview */}
          <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[13px] font-bold text-[var(--color-fg)]">
                תצוגה מקדימה
              </span>
              {pdfUrl && (
                <a
                  href={pdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[12px] font-semibold text-[var(--color-primary-strong)] hover:underline"
                >
                  הורד PDF
                </a>
              )}
            </div>
            <div
              className="relative mx-auto overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-soft)]"
              style={{ aspectRatio: "210 / 297" }}
            >
              {pdfUrl ? (
                <iframe
                  src={`${pdfUrl}#toolbar=0&navpanes=0&scrollbar=0&zoom=page-fit`}
                  title="תצוגת מסמך"
                  className="absolute inset-0 h-full w-full"
                />
              ) : (
                <div className="absolute inset-0 grid place-items-center text-[13px] text-[var(--color-fg-muted)]">
                  אין קובץ PDF
                </div>
              )}
              {doc.signatureBox && (
                <div
                  className="pointer-events-none absolute rounded-md border-2 border-dashed border-[var(--color-primary)] bg-[var(--color-primary-bg)]/40"
                  style={{
                    left: `${doc.signatureBox.x * 100}%`,
                    top: `${doc.signatureBox.y * 100}%`,
                    width: `${doc.signatureBox.w * 100}%`,
                    height: `${doc.signatureBox.h * 100}%`,
                  }}
                >
                  {doc.signatureData ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={doc.signatureData}
                      alt="חתימה"
                      className="h-full w-full object-contain p-1"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-center text-[10px] font-semibold text-[var(--color-primary-strong)]">
                      אזור חתימה
                    </div>
                  )}
                </div>
              )}
            </div>
            {doc.signedAt && (
              <div className="mt-3 flex items-center justify-center gap-2 rounded-xl bg-[#D1FADF]/40 px-3 py-2 text-[12px] font-semibold text-[#027A48]">
                <CheckIcon size={14} />
                נחתם ב-{fmtDateTime(doc.signedAt)}
              </div>
            )}
          </div>

          {/* Activity log — copy of Tasks' drawer pattern. Internally
              scrolls so the composer stays anchored at the bottom of the
              card. */}
          <div className="flex flex-col rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_1px_2px_rgba(15,17,21,0.04)]">
            <div className="flex shrink-0 items-center justify-start gap-2.5 px-4 pb-3 pt-4">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#E8E8FF] text-[var(--color-primary-strong)]">
                <ChatBubbleGlyph />
              </span>
              <h3 className="text-[15px] font-bold text-[var(--color-fg)]">
                תיעוד והיסטוריית מסמך
              </h3>
              {activities.length > 0 && (
                <span className="grid h-6 min-w-6 place-items-center rounded-full bg-[var(--color-bg-soft)] px-1.5 text-[12px] font-bold text-[var(--color-fg-muted)]">
                  {activities.length}
                </span>
              )}
            </div>

            <div className="min-h-0 flex-1 px-4 pb-2">
              {actErr && (
                <p className="mb-3 rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px] font-medium text-[var(--color-fg)]">
                  {actErr}
                </p>
              )}
              {activities.length === 0 ? (
                <p className="pb-4 text-center text-[13px] text-[var(--color-fg-subtle)]">
                  אין תיעוד עדיין
                </p>
              ) : (
                <div className="relative space-y-4">
                  {/* Vertical rail on the RTL-start side (physical right). */}
                  <div
                    aria-hidden
                    className="absolute bottom-3 right-[15px] top-3 w-px bg-[var(--color-border-soft)]"
                  />
                  {activities.map((a) => {
                    const isSystem =
                      a.author === "מערכת" ||
                      a.role === "מערכת" ||
                      a.author === "אוטומציה";
                    return (
                      <div key={a.id} className="relative pr-10">
                        <span className="absolute right-0 top-4 z-[1] grid h-8 w-8 place-items-center rounded-full border border-[var(--color-border-soft)] bg-white text-[var(--color-primary-strong)] shadow-[0_2px_6px_rgba(15,17,21,0.08)]">
                          {isSystem ? <GearGlyph /> : <ChatGlyphSmall />}
                        </span>
                        <div className="rounded-xl border border-[var(--color-border-soft)] bg-white px-4 py-3">
                          <div className="flex items-center justify-between gap-3">
                            <span className="flex min-w-0 items-center gap-2">
                              <span className="truncate text-[14px] font-bold text-[var(--color-fg)]">
                                {a.author || "—"}
                              </span>
                              {a.role && (
                                <span className="shrink-0 rounded-full bg-[#E8F0FF] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--color-primary-strong)]">
                                  {a.role}
                                </span>
                              )}
                            </span>
                            <span
                              dir="ltr"
                              className="inline-flex shrink-0 items-center gap-1 text-[12px] tabular-nums text-[var(--color-fg-subtle)]"
                            >
                              {fmtDateTime(a.occurredAt)}
                              <ClockTinyGlyph />
                            </span>
                          </div>
                          <p className="mt-2.5 text-right text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
                            {a.body}
                          </p>
                          <div
                            dir="ltr"
                            className="mt-3 flex items-center justify-start gap-2"
                          >
                            <button
                              type="button"
                              aria-label="מחיקה"
                              onClick={() => {
                                setConfirmDeleteActId(a.id);
                                setEditingActId(null);
                              }}
                              className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[var(--color-border-soft)] bg-[#EEF4FF] text-[var(--color-fg-muted)] transition-colors hover:border-[var(--color-border)] hover:text-[var(--color-fg)]"
                            >
                              <TrashTinyGlyph />
                            </button>
                            {confirmDeleteActId === a.id && (
                              <ActivityDeleteConfirm
                                onCancel={() => setConfirmDeleteActId(null)}
                                onConfirm={() => removeActivity(a.id)}
                              />
                            )}
                            <button
                              type="button"
                              aria-label="עריכה"
                              onClick={() => {
                                setConfirmDeleteActId(null);
                                setEditingActId(a.id);
                                setDraft(a.body);
                                setActAt(a.occurredAt);
                              }}
                              className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[var(--color-border-soft)] bg-[#EEF4FF] text-[var(--color-fg-muted)] transition-colors hover:border-[var(--color-border)] hover:text-[var(--color-fg)]"
                            >
                              <PencilTinyGlyph />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="shrink-0 border-t border-[var(--color-border-soft)] px-4 py-3">
              <ActivityComposer
                draft={draft}
                onDraftChange={setDraft}
                occurredAt={actAt}
                onOccurredAtChange={setActAt}
                onAttach={attachFiles}
                onSubmit={addActivity}
                submitLabel={editingActId ? "שמירת עריכה" : "הוספת תיעוד"}
              />
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}

function DrawerCommButton({
  onClick,
  label,
  icon,
}: {
  onClick: () => void;
  label: string;
  icon: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-center gap-2 rounded-2xl border border-[var(--color-border-soft)] bg-white px-3 py-3 text-[12px] font-semibold text-[var(--color-fg)] transition-colors hover:border-[var(--color-primary)] hover:bg-[var(--color-primary-bg)]"
    >
      <span className="grid h-10 w-10 place-items-center rounded-full bg-[var(--color-bg-soft)] text-[var(--color-primary-strong)]">
        {icon}
      </span>
      <span>{label}</span>
    </button>
  );
}

/* -------------------------------------------------------------------------
 * Section wrapper — icon + title + optional badge, then the children.
 * ----------------------------------------------------------------------- */
function DrawerSection({
  icon,
  title,
  badge,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  badge?: number;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-[var(--color-border-soft)]">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-[var(--color-fg-muted)]">{icon}</span>
          <h3 className="text-[13px] font-bold text-[var(--color-fg)]">
            {title}
          </h3>
        </div>
        {typeof badge === "number" && (
          <span className="grid h-6 min-w-6 place-items-center rounded-full bg-[var(--color-bg-soft)] px-1.5 text-[11px] font-bold text-[var(--color-fg-muted)]">
            {badge}
          </span>
        )}
      </div>
      {children}
    </section>
  );
}

/* -------------------------------------------------------------------------
 * Recipient chip row — multi-recipient picker. Each selected contact is shown
 * as a chip with a trash button; a "+ הוספה" affordance opens a searchable
 * panel where contacts can be toggled on/off.
 * ----------------------------------------------------------------------- */
function RecipientChipRow({
  doc,
  contacts,
  onChange,
}: {
  doc: CrmDocument;
  contacts: Contact[];
  onChange: (next: DocumentRecipient[]) => void;
}) {
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const recipients = documentRecipients(doc);
  const recipientIds = new Set(
    recipients.map((r) => r.contactId).filter((x): x is string => !!x),
  );
  const filtered = contacts
    .filter((c) => {
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.company.toLowerCase().includes(q) ||
        c.phone.includes(q) ||
        c.email.toLowerCase().includes(q)
      );
    })
    .slice(0, 40);

  const toggle = (c: Contact) => {
    if (recipientIds.has(c.id)) {
      onChange(recipients.filter((r) => r.contactId !== c.id));
    } else {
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
    }
  };

  const removeAt = (i: number) =>
    onChange(recipients.filter((_, idx) => idx !== i));

  return (
    <div className="relative">
      <div className="flex flex-wrap items-center gap-2">
        {recipients.map((r, i) => (
          <ContactChip
            key={`${r.contactId ?? i}-${i}`}
            name={r.name || r.email || r.phone || "—"}
            onEdit={() => setPickerOpen(true)}
            onDelete={() => removeAt(i)}
          />
        ))}
        <button
          type="button"
          onClick={() => setPickerOpen((o) => !o)}
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-[var(--color-primary)] bg-white px-3 py-1.5 text-[12px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-primary-bg)]"
        >
          <span className="text-[14px] leading-none">+</span>
          <span>הוספה</span>
        </button>
      </div>

      {pickerOpen && (
        <div className="absolute inset-x-0 top-full z-10 mt-2 overflow-hidden rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)]">
          <div className="flex items-center gap-2 border-b border-[var(--color-border-soft)] px-3 py-2">
            <SearchSmallGlyph />
            <input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="חיפוש איש קשר / יישות..."
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)]"
            />
            <button
              type="button"
              onClick={() => {
                setPickerOpen(false);
                setSearch("");
              }}
              aria-label="סגור"
              className="text-[var(--color-fg-subtle)] hover:text-[var(--color-fg)]"
            >
              <XIcon size={14} />
            </button>
          </div>
          <div className="max-h-[220px] overflow-y-auto py-1">
            {filtered.length === 0 && (
              <p className="px-3 py-4 text-center text-[12px] text-[var(--color-fg-muted)]">
                אין תוצאות
              </p>
            )}
            {filtered.map((c) => {
              const checked = recipientIds.has(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => toggle(c)}
                  className={[
                    "flex w-full items-center gap-2 px-3 py-2 text-right transition-colors hover:bg-[var(--color-bg-soft)]",
                    checked ? "bg-[var(--color-bg-soft)]/60" : "",
                  ].join(" ")}
                >
                  <span
                    aria-hidden="true"
                    className={[
                      "grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[4px] transition-colors",
                      checked
                        ? "bg-[var(--color-primary)] text-white"
                        : "border border-[var(--color-border)] bg-white",
                    ].join(" ")}
                  >
                    {checked && (
                      <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
                        <path
                          d="M2.5 6.3 4.8 8.6 9.5 3.4"
                          stroke="white"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </span>
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#9DD9B8] text-[11px] font-bold text-white">
                    {avatarInitials(c.fullName)}
                  </span>
                  <span className="min-w-0 flex-1 text-right">
                    <span className="block truncate text-[13px] font-semibold text-[var(--color-fg)]">
                      {c.fullName}
                    </span>
                    <span className="block truncate text-[11px] text-[var(--color-fg-muted)]">
                      {c.company ? `${c.company} · ` : ""}
                      {c.phone || c.email}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function ContactChip({
  name,
  onEdit,
  onDelete,
}: {
  name: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border-soft)] bg-white py-1 pl-1.5 pr-2 text-[12px] font-medium text-[var(--color-fg)]">
      <span className="grid h-5 w-5 place-items-center rounded-full bg-[#9DD9B8] text-[9px] font-bold text-white">
        {avatarInitials(name)}
      </span>
      <span>{name}</span>
      <button
        type="button"
        onClick={onEdit}
        aria-label="ערוך"
        className="text-[var(--color-fg-subtle)] transition-colors hover:text-[var(--color-fg)]"
      >
        <PencilTinyGlyph />
      </button>
      <button
        type="button"
        onClick={onDelete}
        aria-label="מחק"
        className="text-[var(--color-fg-subtle)] transition-colors hover:text-[#FF2056]"
      >
        <TrashTinyGlyph />
      </button>
    </span>
  );
}

function avatarInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return parts[0][0] + parts[1][0];
  return name.trim().slice(0, 2) || "?";
}

/* -------------------------------------------------------------------------
 * Pipeline chip row — same chip pattern as the recipient picker, but the
 * value is freeform text. Empty state shows just the "+ הוספה" affordance.
 * ----------------------------------------------------------------------- */
function PipelineChipRow({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(value);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const commit = () => {
    onChange(draft.trim());
    setEditing(false);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {value && !editing && (
        <PipelineChip
          label={value}
          onEdit={() => {
            setDraft(value);
            setEditing(true);
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
          onDelete={() => onChange("")}
        />
      )}
      {editing && (
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") {
              setDraft(value);
              setEditing(false);
            }
          }}
          placeholder="שם פייפליין…"
          className="h-8 min-w-[160px] rounded-full border border-[var(--color-primary)] bg-white px-3 text-[12px] outline-none placeholder:text-[var(--color-fg-subtle)]"
        />
      )}
      {!editing && (
        <button
          type="button"
          onClick={() => {
            setDraft(value);
            setEditing(true);
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-[var(--color-primary)] bg-white px-3 py-1.5 text-[12px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-primary-bg)]"
        >
          <span className="text-[14px] leading-none">+</span>
          <span>הוספה</span>
        </button>
      )}
    </div>
  );
}

function PipelineChip({
  label,
  onEdit,
  onDelete,
}: {
  label: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border-soft)] bg-white py-1 pl-1.5 pr-2 text-[12px] font-medium text-[var(--color-fg)]">
      <BriefcaseTinyGlyph />
      <span>{label}</span>
      <button
        type="button"
        onClick={onEdit}
        aria-label="ערוך"
        className="text-[var(--color-fg-subtle)] transition-colors hover:text-[var(--color-fg)]"
      >
        <PencilTinyGlyph />
      </button>
      <button
        type="button"
        onClick={onDelete}
        aria-label="מחק"
        className="text-[var(--color-fg-subtle)] transition-colors hover:text-[#FF2056]"
      >
        <TrashTinyGlyph />
      </button>
    </span>
  );
}

function LinkGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" />
      <path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />
    </svg>
  );
}

function WhatsappGlyph() {
  // WhatsApp brand mark — cleaner two-path version (outer outline + phone
  // glyph) so it renders sharply at small sizes. fill-rule=evenodd keeps the
  // bubble interior negative.
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0 0 12.04 2zm0 18.15c-1.48 0-2.93-.4-4.2-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.264 8.264 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.25-8.24 2.2 0 4.27.86 5.82 2.42a8.183 8.183 0 0 1 2.41 5.83c-.02 4.54-3.72 8.23-8.23 8.23zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.12-.17.25-.64.81-.78.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-2-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.12-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.25-.86.85-.86 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.14-1.18-.06-.11-.21-.17-.46-.29z"
      />
    </svg>
  );
}

function PersonGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  );
}

function ChatBubbleGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}


function ClockTinyGlyph() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function PencilTinyGlyph() {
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
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
    </svg>
  );
}

function TrashTinyGlyph() {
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
    >
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M19 6 18 20a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}

function BriefcaseTinyGlyph() {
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
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  );
}

function SearchSmallGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="text-[var(--color-fg-muted)]"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

function TrashGlyphSmall() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}

function ChatGlyphSmall() {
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
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}

function GearGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}

/* Inline confirm pill shown next to an activity's trash button — matches
 * Tasks' TaskActivityDeleteConfirm. */
function ActivityDeleteConfirm({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="inline-flex h-8 shrink-0 items-stretch overflow-hidden whitespace-nowrap rounded-full border border-[#FF2056]/35">
      <button
        type="button"
        onClick={onCancel}
        className="bg-white px-3.5 text-[12px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
      >
        ביטול
      </button>
      <button
        type="button"
        onClick={onConfirm}
        className="inline-flex items-center gap-1.5 bg-[#FF2056] px-3 text-[12px] font-semibold text-white transition-colors hover:bg-[#e01b4c]"
      >
        אישור מחיקה
        <TrashGlyphSmall />
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------
 * Drawer meta row — icon + label + value, mirrors Tasks' TaskDrawerMeta so
 * status / expiration line up with the rest of the meta-style fields.
 * ----------------------------------------------------------------------- */
function DrawerMeta({
  icon,
  label,
  value,
}: {
  icon?: React.ReactNode;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[#8E9AAF]">
        {icon && <span className="text-[#B8C4D4]">{icon}</span>}
        {label}
      </span>
      <span className="text-right text-[14px] text-[var(--color-fg)]">
        {value}
      </span>
    </div>
  );
}

/* -------------------------------------------------------------------------
 * Status pill cell — clicking the colored pill opens a portaled menu of all
 * statuses. Same UX as Tasks' StatusCell.
 * ----------------------------------------------------------------------- */
function DocStatusCell({
  status,
  onChange,
}: {
  status: DocumentStatus;
  onChange: (s: DocumentStatus) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState({ top: 0, left: 0 });

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setCoords({ top: rect.bottom + 6, left: rect.left });
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        !triggerRef.current?.contains(t) &&
        !menuRef.current?.contains(t)
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const cfg = DOCUMENT_STATUS_CONFIG[status];
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? setOpen(false) : openMenu())}
        className="cursor-pointer"
      >
        <span
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold"
          style={{ backgroundColor: cfg.bg, color: cfg.fg }}
        >
          {status}
          <svg
            width="10"
            height="10"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            dir="rtl"
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-[90] w-[200px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            {DOCUMENT_STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                role="menuitem"
                onClick={() => {
                  onChange(s);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span>{s}</span>
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: DOCUMENT_STATUS_CONFIG[s].dot }}
                />
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
