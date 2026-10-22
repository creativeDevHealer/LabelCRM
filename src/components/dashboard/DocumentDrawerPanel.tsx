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
import {
  ActivityComposer,
  type MentionOption,
} from "@/components/dashboard/ActivityComposer";
import { renderActivityBody } from "@/lib/render-mentions";
import { ButtonSpinner } from "@/components/ui/Spinner";
import {
  SkeletonActivityList,
  SkeletonDrawerBody,
} from "@/components/ui/Skeleton";
import { ContactDrawer } from "@/components/dashboard/ContactsView";
import { useContactCustomFields } from "@/lib/use-contact-custom-fields";
import { fmtDate as sharedFmtDate } from "@/lib/dashboard-utils";
import { fmtDocDateTime } from "@/lib/document-dates";
import { DISPLAY_TIME_ZONE } from "@/lib/grouping";
import {
  DrawerResizeHandle,
  useDrawerResize,
} from "@/lib/use-drawer-resize";
import {
  SortableSection,
  useSectionOrder,
} from "@/lib/use-section-order";
import {
  updateContactAction,
  deleteContactsAction,
} from "@/app/dashboard/contacts/actions";
import { uploadContactDocumentAction } from "@/app/dashboard/contacts/children-actions";
import type { ContactInput } from "@/lib/db/contact-types";
import { createPortal } from "react-dom";
import { DatePicker } from "@/components/ui/DatePicker";
import { PasswordInput } from "@/components/ui/PasswordInput";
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
  documentSignatureFields,
  signatureFieldLabel,
} from "@/lib/db/document-types";
import {
  createDocumentActivityAction,
  deleteDocumentActivityAction,
  getDocumentActivitiesAction,
  signedPdfUrlAction,
  signedPdfUrlByDocIdAction,
  updateDocumentActivityAction,
} from "@/app/dashboard/documents/actions";
import { sendDocumentSignatureEmailAction } from "@/app/dashboard/documents/email-actions";
import { deletedMessage } from "@/lib/recycle-bin/types";

type Props = {
  document: CrmDocument;
  linkableContacts: Contact[];
  currentUser: string;
  onClose: () => void;
  onUpdate: (
    id: string,
    patch: Partial<DocumentInput>,
  ) => Promise<CrmDocument | null>;
  /** Runs the actual delete. When it returns a promise the confirm pill
   *  shows a busy state until it settles (the drawer unmounts on success). */
  onDelete: () => void | Promise<unknown>;
  onToast: (msg: string) => void;
  /** Wipe every captured signature on the document. The drawer requests
   *  this via the destructive button + double-confirm; the parent runs
   *  the action and logs the audit entry. */
  onResetSignatures: (id: string) => Promise<void>;
  /** What the activity composer's autocomplete + the body renderer
   *  resolve `@mentions` against. Built upstream from the available
   *  contacts + pipelines so clicked mentions navigate to real rows. */
  mentionOptions?: MentionOption[];
};

/** Accepts "YYYY-MM-DD" or a full ISO. Spec 8 §23 — the shared day rule: a
 *  timestamp shows its Israel day, not the UTC date its ISO string starts with. */
function fmtDate(iso: string | null): string {
  return sharedFmtDate(iso);
}

/** "DD.MM.YYYY HH:MM" — a zone-less picker value keeps its literal time, a
 *  stored instant shows Israel time (QA BUG-008; see lib/document-dates). */
const fmtDateWithTime = fmtDocDateTime;

const DOC_DATE_TIME_FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: DISPLAY_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "DD/MM/YYYY HH:MM" in Israel time on every machine — the same day
 *  `fmtDate` shows beside it. The delivery audit entries built from this used
 *  to carry whatever zone the sender's browser was in. Format unchanged. */
function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const p = Object.fromEntries(
    DOC_DATE_TIME_FMT.formatToParts(d).map((x) => [x.type, x.value]),
  );
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

/**
 * Spec 7.8 — formats one delivery into a deterministic, parseable
 * audit-trail entry. Stores every spec field:
 *
 *   Sender         → labelled line in body + activity.author column
 *   Recipient      → labelled line
 *   Email          → labelled line
 *   WhatsApp Number → labelled line ("טלפון/וואטסאפ")
 *   Delivery Method → first line, label/header
 *   Message Content → final block (full text the recipient sees)
 *   Timestamp      → server-stamped activity.occurredAt column
 *
 * The fields live as labelled lines inside the body string so a
 * future migration can parse the labels back into discrete columns
 * without losing data, AND the activity feed renders the entry as a
 * single readable audit block today.
 */
function formatAuditTrailEntry(opts: {
  sender: string;
  deliveryMethod: "email" | "whatsapp";
  recipient: string;
  email: string;
  phone: string;
  subject?: string;
  message: string;
}): string {
  const methodLabel =
    opts.deliveryMethod === "email" ? "מייל" : "וואטסאפ";
  const lines = [
    `נשלח באמצעות ${methodLabel}`,
    `שולח: ${opts.sender || "—"}`,
    `נמען: ${opts.recipient || "—"}`,
    `מייל: ${opts.email || "—"}`,
    `טלפון/וואטסאפ: ${opts.phone || "—"}`,
  ];
  if (opts.subject) lines.push(`נושא: ${opts.subject}`);
  lines.push("");
  lines.push("תוכן ההודעה:");
  lines.push(opts.message.trim());
  return lines.join("\n");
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
  onResetSignatures,
  mentionOptions = [],
}: Props) {
  const [pdfUrl, setPdfUrl] = React.useState<string | null>(null);
  const [activities, setActivities] = React.useState<DocumentActivity[]>([]);
  // True while the activities fetch is in flight on doc open. Drives
  // a SkeletonActivityList in the activity card so the section
  // doesn't briefly show "no activity yet" before data arrives.
  const [activitiesLoading, setActivitiesLoading] = React.useState(true);
  const [actErr, setActErr] = React.useState<string | null>(null);
  // User-controlled drawer width (resets to default per open).
  const { width: drawerWidth, startResize } = useDrawerResize();
  // User-customisable section order (drag-and-drop). Persisted to
  // localStorage so the layout survives reload + reopen.
  const { order: sectionOrder, reorder: reorderSection } = useSectionOrder(
    "labelcrm-document-drawer-section-order",
    ["recipients", "pipeline", "security", "main"],
  );
  // Spec 7.2 — inline password edit state. `passwordDraft` is the
  // unsaved value the user typed; commit happens on the Save button
  // (we don't write on every keystroke since the value gets hashed
  // server-side). `passwordVisible` flips the input between text/
  // password mode per spec 7.1.
  const [passwordDraft, setPasswordDraft] = React.useState("");
  const [passwordSubmitting, setPasswordSubmitting] = React.useState(false);
  const [passwordError, setPasswordError] = React.useState<string | null>(null);
  const [passwordSavedFlash, setPasswordSavedFlash] = React.useState(false);
  React.useEffect(() => {
    if (!passwordSavedFlash) return;
    const t = setTimeout(() => setPasswordSavedFlash(false), 1500);
    return () => clearTimeout(t);
  }, [passwordSavedFlash]);
  const submitPasswordPatch = async (patch: { password?: string }) => {
    setPasswordSubmitting(true);
    setPasswordError(null);
    try {
      await onUpdate(doc.id, patch);
      setPasswordDraft("");
      setPasswordSavedFlash(true);
    } catch (err) {
      setPasswordError(
        err instanceof Error ? err.message : "עדכון הסיסמה נכשל",
      );
    } finally {
      setPasswordSubmitting(false);
    }
  };
  // Ref to the scrollable activity list. After adding a new entry we
  // jump back to the top so the newest item is visible without the user
  // hunting for it. The list is sorted newest-first.
  const activityListRef = React.useRef<HTMLDivElement | null>(null);
  // Activity & documentation collapsed by default. When expanded, the
  // card caps at 60vh and the list scrolls inside it so the document
  // details above stay readable in the outer scroll area.
  // Activity & history is open by default per the collapsible-sections
  // spec ("Default open: Main Details, Activity & History").
  const [actExpanded, setActExpanded] = React.useState(true);
  // On every fresh drawer open, jump the activity feed to the bottom
  // so the newest entry is visible immediately (feed is rendered
  // oldest → newest). Reset when the doc changes so swapping the open
  // document re-runs the scroll.
  const didInitialActScrollRef = React.useRef(false);
  React.useEffect(() => {
    didInitialActScrollRef.current = false;
  }, [doc.id]);
  React.useEffect(() => {
    if (didInitialActScrollRef.current) return;
    if (!actExpanded) return;
    if (activities.length === 0) return;
    didInitialActScrollRef.current = true;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = activityListRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    });
  }, [activities, actExpanded]);
  // Clicked @-mention contact opens here as overlay so the user stays on
  // the documents page. Falls back to navigation when the contact isn't
  // in `linkableContacts` — see the renderActivityBody handler below.
  const [openLinkedContact, setOpenLinkedContact] =
    React.useState<Contact | null>(null);
  const contactUndoRef = React.useRef<(() => void) | null>(null);
  // Spec 8 §14 — the same custom fields the contacts page shows, loaded only
  // once a linked contact is actually opened.
  const contactCustomFields = useContactCustomFields(openLinkedContact !== null);
  const handleContactSave = (patch: Partial<ContactInput>) => {
    if (!openLinkedContact) return;
    const id = openLinkedContact.id;
    void updateContactAction(id, patch).then((res) => {
      if (res.error) {
        onToast(res.error);
        return;
      }
      if (res.data) setOpenLinkedContact(res.data);
    });
  };
  const handleContactDelete = () => {
    if (!openLinkedContact) return;
    const id = openLinkedContact.id;
    void deleteContactsAction([id]).then((res) => {
      if (res.error) {
        onToast(res.error);
        return;
      }
      setOpenLinkedContact(null);
      onToast(deletedMessage("contact"));
    });
  };
  const handleContactUpload = async (
    contactId: string,
    files: File[],
  ): Promise<boolean> => {
    let allOk = true;
    for (const f of files) {
      const fd = new FormData();
      fd.set("file", f);
      const r = await uploadContactDocumentAction(contactId, fd);
      if (r.error) {
        onToast(r.error);
        allOk = false;
      }
    }
    return allOk;
  };
  const [draft, setDraft] = React.useState("");
  const [actAt, setActAt] = React.useState(() => new Date().toISOString());
  const [editingActId, setEditingActId] = React.useState<string | null>(null);
  const [confirmDeleteActId, setConfirmDeleteActId] = React.useState<
    string | null
  >(null);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const confirmDeleteNow = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      await onDelete();
    } finally {
      // On success the parent closes (unmounts) the drawer; on failure the
      // pill returns so the user can retry or cancel.
      setDeleting(false);
    }
  };
  const [expiresAnchor, setExpiresAnchor] = React.useState<DOMRect | null>(null);
  const expiresBtnRef = React.useRef<HTMLButtonElement>(null);
  // Reset Signatures uses double confirmation. First state is the
  // "are you sure" dialog; second is the "really really sure" verifier.
  const [resetStep, setResetStep] = React.useState<0 | 1 | 2>(0);
  // Local edit buffers for the two notes fields. We commit on blur so
  // typing doesn't fire a server call per keystroke.
  const [internalNotesDraft, setInternalNotesDraft] = React.useState(doc.notes);
  const [emailNotesDraft, setEmailNotesDraft] = React.useState(doc.emailNotes);
  React.useEffect(() => {
     
    setInternalNotesDraft(doc.notes);
  }, [doc.id, doc.notes]);
  React.useEffect(() => {
     
    setEmailNotesDraft(doc.emailNotes);
  }, [doc.id, doc.emailNotes]);
  // PDF preview collapsed state. Persisted across mounts so the user's
  // choice survives navigating between documents and reloads — long lists
  // of fields above it benefit from the extra room when collapsed.
  const [pdfCollapsed, setPdfCollapsed] = React.useState(false);
  // Which PDF page is currently shown in the preview iframe. Drives both
  // the iframe's `#page=N` fragment and which signature fields' overlays
  // are rendered. Defaults to the first field's page so the user opens
  // focused on where the first signature lives.
  const sigFieldsForPreview = documentSignatureFields(doc);
  const [previewPage, setPreviewPage] = React.useState<number>(
    sigFieldsForPreview[0]?.page ?? 1,
  );
  React.useEffect(() => {
    try {
      const v = localStorage.getItem("doc-drawer-pdf-collapsed");
      if (v === "1") {
         
        setPdfCollapsed(true);
      }
    } catch {
      /* ignore */
    }
  }, []);
  const togglePdfCollapsed = () => {
    setPdfCollapsed((v) => {
      const next = !v;
      try {
        localStorage.setItem("doc-drawer-pdf-collapsed", next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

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
  //
  // Two-step lookup: try the row's `pdf_path` first; if that yields
  // nothing (null path or empty folder), fall back to a docId-based
  // lookup that just lists the doc's storage folder. The fallback covers
  // the case where the upload landed in storage but the row never got
  // its `pdf_path` written — otherwise the drawer would show "No PDF
  // file" even though the bytes are right there.
  const docIdForPdfFetch = doc.id;
  const pdfPathForFetch = doc.pdfPath;
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      let next: string | null = null;
      if (pdfPathForFetch) {
        next = (await signedPdfUrlAction(pdfPathForFetch)).url;
      }
      if (!next) {
        next = (await signedPdfUrlByDocIdAction(docIdForPdfFetch)).url;
      }
      if (!cancelled) setPdfUrl(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [docIdForPdfFetch, pdfPathForFetch]);

  React.useEffect(() => {
    let cancelled = false;
    setActivitiesLoading(true);
    getDocumentActivitiesAction(doc.id).then((rows) => {
      if (cancelled) return;
      setActivities(rows);
      setActivitiesLoading(false);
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
      // Intentionally NOT logged — copying the link is a private sender
      // action, not a customer-facing event. The table's Quick Actions
      // copy-link path follows the same rule.
    } catch {
      onToast("ההעתקה נכשלה");
    }
  };

  const sendEmail = async () => {
    if (!publicSignUrl) return;
    const subject = `חתימה דיגיטלית: ${doc.title || doc.docNumber}`;
    const messageBody = `שלום ${doc.recipientName || ""},\n\nנשלח אליך מסמך לחתימה.\nליחצו כאן לחתימה: ${publicSignUrl}\n`;

    // Spec 10.2 — try Resend first; fall back to mailto: when not
    // configured / disconnected. The server action returns a
    // pre-built mailto URL for the fallback so the client doesn't
    // duplicate the message formatting.
    const res = await sendDocumentSignatureEmailAction({
      to: doc.recipientEmail,
      recipientName: doc.recipientName,
      docTitle: doc.title,
      docNumber: doc.docNumber,
      signUrl: publicSignUrl,
    });
    if (!res.sent) {
      // Opens the user's local mail client with the message
      // pre-filled — same behavior as before the integration.
      window.location.assign(res.mailtoUrl);
    }
    // Spec 7.8 — full audit trail. Each delivery records sender,
    // recipient, contact channels, delivery method, message content,
    // timestamp. We embed the structured details in the activity body
    // (the existing activity feed reads as the audit trail surface).
    await markSent(
      formatAuditTrailEntry({
        sender: currentUser,
        deliveryMethod: "email",
        recipient: doc.recipientName,
        email: doc.recipientEmail,
        phone: doc.recipientPhone,
        subject,
        message: messageBody,
      }),
    );
  };

  const sendWhatsapp = async () => {
    if (!publicSignUrl) return;
    const messageBody = `שלום ${doc.recipientName || ""},\nנשלח אליך מסמך לחתימה: ${publicSignUrl}`;
    const phone = doc.recipientPhone.replace(/[^\d]/g, "");
    const url = phone
      ? `https://wa.me/${phone}?text=${encodeURIComponent(messageBody)}`
      : `https://wa.me/?text=${encodeURIComponent(messageBody)}`;
    window.open(url, "_blank", "noopener,noreferrer");
    await markSent(
      formatAuditTrailEntry({
        sender: currentUser,
        deliveryMethod: "whatsapp",
        recipient: doc.recipientName,
        email: doc.recipientEmail,
        phone: doc.recipientPhone,
        message: messageBody,
      }),
    );
  };

  const logAuto = async (body: string) => {
    // Spec 7.8 — audit entries must capture the SENDER (the user who
    // clicked Send), not a generic "אוטומציה" stamp — so the audit trail
    // reads "Aiden Lee sent this email". The author is no longer passed from
    // here: the server resolves it from the session, which gets the same
    // result without trusting the client for attribution.
    const res = await createDocumentActivityAction(doc.id, body);
    if (res.data) setActivities((prev) => [res.data!, ...prev]);
  };

  const markSent = async (body: string) => {
    if (doc.status === "טיוטה") {
      await onUpdate(doc.id, { status: "ממתין לחתימה" });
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
      actAt,
    ).then((r) => {
      if (r.error || !r.data) {
        setActErr(r.error ?? "הוספה נכשלה");
        return;
      }
      setActivities((p) => [r.data!, ...p]);
      setActAt(new Date().toISOString());
      // List renders chronologically (oldest → newest), so scroll to
      // the BOTTOM where the freshly-added entry now lives. Two nested
      // `requestAnimationFrame`s defer the scroll until React has
      // committed the new <li> — otherwise `scrollHeight` is read
      // before the new row exists and we land one row short.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const el = activityListRef.current;
          if (el) el.scrollTop = el.scrollHeight;
        });
      });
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
        style={{ width: drawerWidth }}
        // Spec 8 §22 — safe-area padding on the edges the drawer touches.
        className="drawer-anim-left absolute left-0 top-0 flex h-full max-w-full flex-col overflow-hidden bg-[var(--color-bg-soft)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pt-[env(safe-area-inset-top)] shadow-[8px_0_40px_rgba(15,17,21,0.25)]"
      >
        <DrawerResizeHandle onPointerDown={startResize} />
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
                    onClick={() => void confirmDeleteNow()}
                    disabled={deleting}
                    aria-busy={deleting}
                    className="inline-flex items-center gap-1.5 bg-[#FF2056] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#e01b4c] disabled:cursor-wait disabled:opacity-70"
                  >
                    {deleting ? "מוחק…" : "אישור מחיקה"}
                    <TrashGlyphSmall />
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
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

        {/* Scrollable body. `@container` lets the form grids inside
            respond to the drawer's own width (drag-resize), not the
            viewport. */}
        <div className="scrollbar-modern @container flex-1 space-y-4 overflow-y-auto px-5 py-5">
          {/* Whole-body skeleton while activities fetch on document
              open. Covers action row, section cards, and activity
              card — no real content shows mixed with skeleton. The
              loaded branch wraps in a `space-y-4` div so its
              children get the same vertical spacing as the parent
              would have given them directly. */}
          {activitiesLoading && (
            <SkeletonDrawerBody
              sections={4}
              quickActions={3}
              withHeader={false}
            />
          )}
          <div className={activitiesLoading ? "hidden" : "space-y-4"}>
          {/* Action row — three buttons. Stays single-row on narrow
              drawers via three equal columns; the columns naturally
              widen as the drawer grows. */}
          <div className="grid grid-cols-3 gap-3">
            <DrawerCommButton onClick={copyLink} label="העתק קישור" icon={<LinkGlyph />} />
            <DrawerCommButton onClick={sendEmail} label="שליחה במייל" icon={<MailIcon size={18} />} />
            <DrawerCommButton onClick={sendWhatsapp} label="שליחה בוואטסאפ" icon={<WhatsappGlyph />} />
          </div>

          {/* Reorderable sections — each section's JSX lives in the
              map below; the actual render order is driven by
              `sectionOrder`, persisted across reloads via localStorage.
              `SortableSection` adds drag-and-drop affordances around
              each entry: drag a header onto another section to swap. */}
          {(() => {
            const sectionContent: Record<string, React.ReactNode> = {
              recipients: (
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
              ),
              pipeline: (
                <DrawerSection
                  icon={<LayersIcon size={16} />}
                  title="פרויקט מקושר"
                >
                  <PipelineChipRow
                    value={doc.linkedPipeline}
                    onChange={(v) => onUpdate(doc.id, { linkedPipeline: v })}
                  />
                </DrawerSection>
              ),
              // Spec 7.2 — password edit lives inside the drawer in
              // its own collapsible section. Hashing happens
              // server-side via `updateDocumentAction`, so the input
              // is only a local draft until the user clicks "שמור".
              security: (
                <DrawerSection
                  icon={
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <rect x="3" y="11" width="18" height="11" rx="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                  }
                  title="אבטחה וסיסמה"
                >
                  <div className="space-y-3 text-right">
                    <div className="flex items-center justify-between gap-2 text-[13px] text-[var(--color-fg-muted)]">
                      <span>סטטוס:</span>
                      <span
                        className={[
                          "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-semibold",
                          doc.passwordSet
                            ? "bg-[#D1FADF] text-[#027A48]"
                            : "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]",
                        ].join(" ")}
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{
                            backgroundColor: doc.passwordSet
                              ? "#12B76A"
                              : "#94A3B8",
                          }}
                        />
                        {doc.passwordSet ? "מוגן בסיסמה" : "ללא הגנת סיסמה"}
                      </span>
                    </div>
                    <PasswordInput
                      value={passwordDraft}
                      onChange={(e) => setPasswordDraft(e.target.value)}
                      placeholder={
                        doc.passwordSet
                          ? "הזן סיסמה חדשה להחלפה"
                          : "הוסף סיסמה לחדש"
                      }
                      dir="rtl"
                      autoComplete="new-password"
                      disabled={passwordSubmitting}
                    />
                    {passwordError && (
                      <p className="text-[12px] text-[#FF2056]">
                        {passwordError}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={
                          passwordSubmitting || passwordDraft.trim().length === 0
                        }
                        aria-busy={passwordSubmitting || undefined}
                        onClick={() =>
                          void submitPasswordPatch({
                            password: passwordDraft.trim(),
                          })
                        }
                        className="relative inline-flex h-9 items-center justify-center rounded-lg bg-[var(--color-primary)] px-4 text-[12.5px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <span
                          className={passwordSubmitting ? "invisible" : ""}
                        >
                          שמור סיסמה
                        </span>
                        <ButtonSpinner loading={passwordSubmitting} size={14} />
                      </button>
                      {doc.passwordSet && (
                        <button
                          type="button"
                          disabled={passwordSubmitting}
                          aria-busy={passwordSubmitting || undefined}
                          onClick={() =>
                            void submitPasswordPatch({ password: "" })
                          }
                          className="relative inline-flex h-9 items-center justify-center rounded-lg border border-[var(--color-border)] bg-white px-4 text-[12.5px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <span
                            className={passwordSubmitting ? "invisible" : ""}
                          >
                            הסר הגנה
                          </span>
                          <ButtonSpinner loading={passwordSubmitting} size={14} />
                        </button>
                      )}
                      {passwordSavedFlash && (
                        <span className="text-[12px] font-medium text-[#027A48]">
                          ✓ נשמר
                        </span>
                      )}
                    </div>
                    <p className="text-[11.5px] text-[var(--color-fg-muted)]">
                      הסיסמה תידרש מהנמען בעמוד החתימה לפני פתיחת המסמך.
                    </p>
                  </div>
                </DrawerSection>
              ),
              // Main details — status, expiration, email body notes,
              // and internal notes all grouped under one section header.
              main: (
                <DrawerSection
                  icon={<LayersIcon size={16} />}
                  title="פרטים עיקריים"
                  defaultOpen
                >
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 @[480px]:grid-cols-2">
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
                    <div>
                      <label className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-[var(--color-fg-muted)]">
                        <MailIcon size={14} />
                        הערות בגוף ההודעה ללקוח
                      </label>
                      <textarea
                        value={emailNotesDraft}
                        onChange={(e) => setEmailNotesDraft(e.target.value)}
                        onBlur={() => {
                          if (emailNotesDraft !== doc.emailNotes) {
                            void onUpdate(doc.id, { emailNotes: emailNotesDraft });
                          }
                        }}
                        rows={3}
                        placeholder="טקסט שיופיע בהודעה ללקוח (לא במסמך עצמו)…"
                        className="w-full resize-none rounded-xl border border-[var(--color-border)] bg-white px-4 py-3 text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
                      />
                      <p className="mt-1.5 text-[11px] text-[var(--color-fg-muted)]">
                        ייכלל בגוף ההודעה שתישלח ללקוח יחד עם הקישור לחתימה.
                      </p>
                    </div>
                    <div>
                      <label className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-[var(--color-fg-muted)]">
                        <LayersIcon size={14} />
                        הערות פנימיות
                      </label>
                      <textarea
                        value={internalNotesDraft}
                        onChange={(e) => setInternalNotesDraft(e.target.value)}
                        onBlur={() => {
                          if (internalNotesDraft !== doc.notes) {
                            void onUpdate(doc.id, { notes: internalNotesDraft });
                          }
                        }}
                        rows={3}
                        placeholder="הערות לשימוש הצוות בלבד…"
                        className="w-full resize-none rounded-xl border border-[var(--color-border)] bg-white px-4 py-3 text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
                      />
                      <p className="mt-1.5 text-[11px] text-[var(--color-fg-muted)]">
                        הערות אלו לא יישלחו ללקוח ולא יוצגו במסמך.
                      </p>
                    </div>
                  </div>
                </DrawerSection>
              ),
            };
            return sectionOrder.map((key) => (
              <SortableSection
                key={key}
                sectionKey={key}
                onReorder={reorderSection}
              >
                {sectionContent[key]}
              </SortableSection>
            ));
          })()}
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

          {/* (Email body notes + internal notes moved into the
              "פרטים עיקריים" main details section above.) */}

          {/* Reset Signatures — destructive, double-confirmed. Only
              actionable when there's at least one captured signature. */}
          {(doc.signedAt ||
            doc.signatureFields.some((f) => !!f.signedData)) && (
            <button
              type="button"
              onClick={() => setResetStep(1)}
              className="inline-flex h-10 items-center justify-center gap-2 self-start rounded-xl border border-[#FF2056]/40 bg-white px-4 text-[13px] font-semibold text-[#FF2056] transition-colors hover:bg-[#FFE0E2]/40"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 12a9 9 0 1 0 3-6.7" />
                <path d="M3 4v5h5" />
              </svg>
              איפוס חתימות
            </button>
          )}

          {/* PDF preview. The chevron next to the title collapses the
              iframe + signed-at banner so the user can give the form
              fields and activity log the rest of the drawer height. The
              card's outer chrome (border + title row) stays visible so the
              affordance to expand it again is always reachable. */}
          <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white p-4">
            <div
              className={
                pdfCollapsed
                  ? "flex items-center justify-between"
                  : "mb-3 flex items-center justify-between"
              }
            >
              <button
                type="button"
                onClick={togglePdfCollapsed}
                aria-expanded={!pdfCollapsed}
                aria-controls="doc-drawer-pdf-body"
                className="inline-flex items-center gap-2 text-[13px] font-bold text-[var(--color-fg)] transition-colors hover:text-[var(--color-primary-strong)]"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className={pdfCollapsed ? "" : "rotate-180"}
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
                <span>תצוגה מקדימה</span>
              </button>
              {pdfUrl && (() => {
                // When the doc has any captured signatures, prefer the
                // signed-copy download (the original PDF with the
                // signatures stamped in). Otherwise fall through to the
                // raw storage signed URL — same behavior as before.
                const hasAnySignature =
                  doc.signatureFields.some((f) => !!f.signedData) ||
                  !!doc.signatureData;
                if (hasAnySignature) {
                  return (
                    <a
                      href={`/api/documents/${doc.id}/signed-pdf`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[12px] font-semibold text-[var(--color-primary-strong)] hover:underline"
                    >
                      הורד PDF חתום
                    </a>
                  );
                }
                return (
                  <a
                    href={pdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[12px] font-semibold text-[var(--color-primary-strong)] hover:underline"
                  >
                    הורד PDF
                  </a>
                );
              })()}
            </div>
            {!pdfCollapsed && (
              <div id="doc-drawer-pdf-body">
                {/* Page nav — only shown when the document has signature
                    fields beyond page 1 OR multiple distinct pages. Lets
                    the viewer flip between pages without scrolling. */}
                {pdfUrl && sigFieldsForPreview.some((f) => f.page > 1) && (
                  <div className="mb-2 flex items-center justify-between gap-2 text-[12px] text-[var(--color-fg-muted)]">
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewPage((p) => Math.max(1, p - 1))
                      }
                      disabled={previewPage <= 1}
                      aria-label="עמוד קודם"
                      className="grid h-7 w-7 place-items-center rounded-full transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                        <path d="m9 18 6-6-6-6" />
                      </svg>
                    </button>
                    <span className="font-medium" translate="no">
                      עמוד <span>{previewPage}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewPage((p) => p + 1)}
                      aria-label="עמוד הבא"
                      className="grid h-7 w-7 place-items-center rounded-full transition-colors hover:bg-[var(--color-bg-soft)]"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                        <path d="m15 18-6-6 6-6" />
                      </svg>
                    </button>
                  </div>
                )}
                <div
                  className="relative mx-auto overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-soft)]"
                  style={{ aspectRatio: "210 / 297" }}
                >
                  {pdfUrl ? (
                    // Single-page locked preview, same approach as the
                    // create-dialog editor:
                    //   - `zoom=page-fit` fits one page to the viewport.
                    //   - `pointer-events-none` absorbs wheel/keyboard so
                    //     the user can't scroll past the current page on
                    //     multi-page PDFs (Chrome ignores `scrollbar=0`
                    //     on some multi-page docs).
                    //   - `clipPath` hides the rightmost ~20px where the
                    //     scrollbar paints, without cropping page content
                    //     (the viewer fits the page into `iframe-width
                    //     minus scrollbar-width`).
                    //   - `key={previewPage}` remounts the iframe so the
                    //     `#page=N` change actually takes effect.
                    <iframe
                      key={previewPage}
                      src={`${pdfUrl}#page=${previewPage}&toolbar=0&navpanes=0&scrollbar=0&statusbar=0&zoom=page-fit`}
                      title="תצוגת מסמך"
                      className="pointer-events-none absolute inset-0 h-full w-full"
                      style={{ clipPath: "inset(0 20px 0 0)" }}
                    />
                  ) : (
                    <div className="absolute inset-0 grid place-items-center text-[13px] text-[var(--color-fg-muted)]">
                      אין קובץ PDF
                    </div>
                  )}
                  {/* Overlay each signature field that lives on the page
                      currently shown in the iframe. Fields with captured
                      signatures show their PNG; unsigned ones show the
                      field label. */}
                  {sigFieldsForPreview
                    .map((f, i) => ({ f, i }))
                    .filter(({ f }) => f.page === previewPage)
                    .map(({ f, i }) => (
                      <div
                        key={f.id}
                        className="pointer-events-none absolute rounded-md border-2 border-dashed border-[var(--color-primary)] bg-[var(--color-primary-bg)]/40"
                        style={{
                          left: `${f.x * 100}%`,
                          top: `${f.y * 100}%`,
                          width: `${f.w * 100}%`,
                          height: `${f.h * 100}%`,
                        }}
                      >
                        {f.signedData ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={f.signedData}
                            alt={signatureFieldLabel(i)}
                            className="h-full w-full object-contain p-1"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-center text-[10px] font-semibold leading-tight text-[var(--color-primary-strong)]">
                            {signatureFieldLabel(i)}
                          </div>
                        )}
                      </div>
                    ))}
                </div>
                {doc.signedAt && (
                  <div className="mt-3 flex items-center justify-center gap-2 rounded-xl bg-[#D1FADF]/40 px-3 py-2 text-[12px] font-semibold text-[#027A48]">
                    <CheckIcon size={14} />
                    נחתם ב-{fmtDateTime(doc.signedAt)}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Collapsible activity & documentation. Flows with the other
              detail sections (no longer pinned to the bottom). Default
              collapsed; expanding caps the card at 60vh with internal
              scroll so the document details above stay reachable via the
              outer drawer scroll. */}
          <div
            className={[
              "shrink-0 rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_1px_2px_rgba(15,17,21,0.04)]",
              actExpanded ? "flex h-[60vh] min-h-[300px] flex-col" : "",
            ].join(" ")}
          >
            <button
              type="button"
              onClick={() => setActExpanded((v) => !v)}
              aria-expanded={actExpanded}
              className="flex w-full shrink-0 items-center justify-between gap-2.5 px-4 py-3 text-right transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              <span className="flex items-center gap-2.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#E8E8FF] text-[var(--color-primary-strong)]">
                  <ChatBubbleGlyph />
                </span>
                <span className="flex items-center gap-2">
                  <h3 className="text-[15px] font-bold text-[var(--color-fg)]">
                    תיעוד והיסטוריית מסמך
                  </h3>
                  {activities.length > 0 && (
                    <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[var(--color-bg-soft)] px-1.5 text-[11px] font-bold text-[var(--color-fg-muted)]">
                      {activities.length}
                    </span>
                  )}
                </span>
              </span>
              <DocActivityChevronGlyph open={actExpanded} />
            </button>

            {actExpanded && (
            <>
            <div
              ref={activityListRef}
              className="scrollbar-modern min-h-0 flex-1 overflow-y-auto px-4 pb-2"
            >
              {actErr && (
                <p className="mb-3 rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px] font-medium text-[var(--color-fg)]">
                  {actErr}
                </p>
              )}
              {activitiesLoading ? (
                /* Skeleton placeholder during the open-time activity
                   fetch — prevents an empty "no activity" flash. */
                <SkeletonActivityList rows={3} className="pb-2" />
              ) : activities.length === 0 ? (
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
                  {/* Render chronologically (oldest first, newest last)
                      so the timeline reads as a natural chat-style
                      feed. The DB returns activities newest-first. */}
                  {[...activities].reverse().map((a) => {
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
                          {/* `whitespace-pre-wrap` preserves the line
                              breaks that audit-trail entries embed
                              (spec 7.8). Hand-typed activities don't
                              insert newlines so they read identically. */}
                          <p className="mt-2.5 whitespace-pre-wrap text-right text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
                            {renderActivityBody(a.body, mentionOptions, {
                              onContactClick: (id) => {
                                const found = linkableContacts.find(
                                  (c) => c.id === id,
                                );
                                if (!found) return false;
                                setOpenLinkedContact(found);
                                return true;
                              },
                            })}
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
                mentionOptions={mentionOptions}
                mentionHandlers={{
                  onContactClick: (id) => {
                    const found = linkableContacts.find((c) => c.id === id);
                    if (!found) return false;
                    setOpenLinkedContact(found);
                    return true;
                  },
                }}
              />
            </div>
            </>
            )}
          </div>
          {/* close the loading-hidden wrapper */}
          </div>
        </div>
      </aside>

      {/* Reset-Signatures double-confirm. Step 1 explains the action and
          its scope; step 2 reads back the count and asks for explicit
          confirmation by typing "אישור". Two steps for a destructive,
          unrecoverable action that affects external recipients. */}
      {resetStep === 1 && (
        <ResetSignaturesFirstConfirm
          signedCount={
            doc.signatureFields.filter((f) => !!f.signedData).length +
            (doc.signatureFields.length === 0 && doc.signedAt ? 1 : 0)
          }
          onCancel={() => setResetStep(0)}
          onContinue={() => setResetStep(2)}
        />
      )}
      {resetStep === 2 && (
        <ResetSignaturesSecondConfirm
          onCancel={() => setResetStep(0)}
          onConfirm={async () => {
            setResetStep(0);
            await onResetSignatures(doc.id);
          }}
        />
      )}

      {/* Linked-contact overlay — opened when a contact mention in the
          activity feed is clicked. Same full ContactDrawer used by the
          Contacts view; lets the user keep working on the document
          underneath. */}
      {openLinkedContact && (
        <ContactDrawer
          contact={openLinkedContact}
          allContacts={linkableContacts}
          customFields={contactCustomFields}
          onClose={() => setOpenLinkedContact(null)}
          onDelete={handleContactDelete}
          onSave={handleContactSave}
          onUploadFiles={handleContactUpload}
          undoRef={contactUndoRef}
          onSuccessToast={(msg) => onToast(msg)}
          onErrorToast={(msg) => onToast(msg)}
          childrenRefreshKey={0}
        />
      )}
    </div>
  );
}

/** First confirmation in the reset-signatures flow. Explains the scope
 *  (how many signatures will be wiped) and what the post-reset state
 *  looks like, then offers Cancel / Continue. */
function ResetSignaturesFirstConfirm({
  signedCount,
  onCancel,
  onContinue,
}: {
  signedCount: number;
  onCancel: () => void;
  onContinue: () => void;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex w-full max-w-[440px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="flex items-start gap-3 px-6 py-5">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#FFE0E2] text-[#FF2056]">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 9v4M12 17h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
            </svg>
          </span>
          <div className="min-w-0 flex-1 text-right">
            <h2 className="text-[17px] font-bold text-[var(--color-fg)]">
              איפוס חתימות
            </h2>
            <p className="mt-2 text-[13px] leading-6 text-[var(--color-fg-muted)]">
              פעולה זו תמחק {signedCount > 0 ? `${signedCount} חתימות שכבר נחתמו ` : ""}ותחזיר את המסמך למצב &quot;ממתין לחתימה&quot;. הקישור הקיים יישאר פעיל והנמען יוכל לחתום שוב.
            </p>
            <p className="mt-2 text-[12px] font-medium text-[#FF2056]">
              פעולה זו אינה ניתנת לביטול.
            </p>
          </div>
        </div>
        <div className="flex items-center justify-end gap-3 bg-[var(--color-bg-soft)]/60 px-6 py-4">
          <button
            type="button"
            onClick={onCancel}
            className="h-10 rounded-xl border border-[var(--color-border)] bg-white px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            ביטול
          </button>
          <button
            type="button"
            onClick={onContinue}
            className="h-10 rounded-xl bg-[#FF2056] px-4 text-[13px] font-semibold text-white transition-opacity hover:opacity-90"
          >
            המשך
          </button>
        </div>
      </div>
    </div>
  );
}

/** Second confirmation — type-to-confirm. Requires the user to type
 *  "אישור" (the Hebrew word for "confirmation") into a text input. This
 *  catches accidental double-clicks and forces a moment of intent. */
function ResetSignaturesSecondConfirm({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const REQUIRED = "אישור";
  const [typed, setTyped] = React.useState("");
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);
  const match = typed.trim() === REQUIRED;
  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex w-full max-w-[440px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="px-6 py-5 text-right">
          <h2 className="text-[17px] font-bold text-[var(--color-fg)]">
            אישור סופי
          </h2>
          <p className="mt-2 text-[13px] leading-6 text-[var(--color-fg-muted)]">
            כדי להמשיך הקלידו את המילה{" "}
            <span className="font-bold text-[var(--color-fg)]">{REQUIRED}</span>{" "}
            בתיבה למטה.
          </p>
          <input
            autoFocus
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={REQUIRED}
            className="mt-3 h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-right text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
          />
        </div>
        <div className="flex items-center justify-end gap-3 bg-[var(--color-bg-soft)]/60 px-6 py-4">
          <button
            type="button"
            onClick={onCancel}
            className="h-10 rounded-xl border border-[var(--color-border)] bg-white px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            ביטול
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={!match}
            className="h-10 rounded-xl bg-[#FF2056] px-4 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            איפוס חתימות
          </button>
        </div>
      </div>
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
  defaultOpen = false,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  badge?: number;
  /** Initial open state. `false` keeps the section collapsed until the
   *  user clicks the header, per the spec that "Main Details + Activity"
   *  are the only sections open by default. */
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <section className="rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_1px_2px_rgba(15,17,21,0.04)]">
      {/* Whole header row toggles the section. Icon sits in a soft
          lavender tile on the RTL start (visual right), title in the
          middle, chevron on the visual left — same chrome as the
          Contact drawer's DrawerSection so the surfaces are unified. */}
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((o) => !o);
          }
        }}
        className="flex w-full cursor-pointer select-none items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-[var(--color-bg-soft)]"
      >
        <div className="flex min-w-0 items-center gap-2.5 text-right">
          <span
            aria-hidden="true"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
          >
            {icon}
          </span>
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="truncate text-[15px] font-bold text-[var(--color-fg)]">
              {title}
            </h3>
            {typeof badge === "number" && (
              <span className="shrink-0 grid h-5 min-w-5 place-items-center rounded-full bg-[var(--color-bg-soft)] px-1.5 text-[11px] font-bold text-[var(--color-fg-muted)]">
                {badge}
              </span>
            )}
          </div>
        </div>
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
          className={[
            "shrink-0 text-[var(--color-fg-muted)] transition-transform",
            open ? "" : "rotate-180",
          ].join(" ")}
        >
          <path d="m6 15 6-6 6 6" />
        </svg>
      </div>
      {open && <div className="border-t border-[var(--color-border-soft)] p-4">{children}</div>}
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
                    {c.company && (
                      <span className="block truncate text-[11px] text-[var(--color-fg-muted)]">
                        {c.company}
                      </span>
                    )}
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
          placeholder="שם פרויקט…"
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

function DocActivityChevronGlyph({ open }: { open: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={[
        "shrink-0 text-[var(--color-fg-muted)] transition-transform",
        open ? "rotate-180" : "",
      ].join(" ")}
    >
      <path d="m6 9 6 6 6-6" />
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
