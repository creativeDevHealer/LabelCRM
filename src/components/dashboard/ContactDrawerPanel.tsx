"use client";

import * as React from "react";
import {
  SortableSection,
  useSectionOrder,
} from "@/lib/use-section-order";
import { CheckIcon, LayersIcon } from "@/components/icons";
import {
  ActivityComposer,
  type MentionOption,
} from "@/components/dashboard/ActivityComposer";
import { renderActivityBody } from "@/lib/render-mentions";
import {
  SkeletonActivityList,
  SkeletonDrawerBody,
  SkeletonEntityList,
} from "@/components/ui/Skeleton";
import {
  ALLOWED_ATTACHMENT_ACCEPT,
  downloadAttachmentAs,
  validateAttachmentFile,
} from "@/lib/allowed-attachments";
import type { Contact, ContactInput } from "@/lib/db/contact-types";
import type { Task, TaskInput } from "@/lib/db/task-types";
import type { CustomFieldDef } from "@/lib/contacts-view-prefs";
import {
  ContactAddressForm,
  ContactBankDetailsForm,
  ContactCustomFieldsForm,
  ContactMarketingForm,
  MainContactDetailsForm,
} from "@/components/dashboard/ContactDetailsForm";
import type {
  ContactActivity,
  ContactChildren,
  ContactDocument,
} from "@/lib/db/contact-children";
import { UNDO_MS } from "@/lib/use-delayed-delete";
import {
  getContactChildrenAction,
  createContactProcessAction,
  createContactMeetingAction,
  createContactActivityAction,
  updateContactActivityAction,
  deleteContactActivityAction,
  uploadContactDocumentAction,
  deleteContactProcessRowAction,
  deleteContactMeetingRowAction,
  deleteContactLinkedProcessRowAction,
  deleteContactDocumentRowAction,
  signContactDocumentUrlAction,
} from "@/app/dashboard/contacts/children-actions";
import {
  createTaskAction,
  updateTaskAction,
} from "@/app/dashboard/tasks/actions";
import {
  lazyCalendarEvents,
  lazyDocuments,
  lazyProjectItems,
  lazyTasks,
} from "@/lib/crm-lazy-lists";
import { useLazyList } from "@/lib/lazy-list";
import {
  TaskFormDialog,
  TaskDrawer,
  loadTaskCustomFields,
} from "@/components/dashboard/TasksView";
import { NewPipelineItemDialog } from "@/components/dashboard/NewPipelineItemDialog";
import { NewEventDialog } from "@/components/dashboard/NewEventDialog";
import { NewDocumentDialog } from "@/components/dashboard/NewDocumentDialog";
import { PipelineItemDrawer } from "@/components/dashboard/PipelineItemDrawer";
import { DocumentDrawerPanel } from "@/components/dashboard/DocumentDrawerPanel";
import {
  createPipelineItemAction,
  updatePipelineItemAction,
} from "@/app/dashboard/pipeline/actions";
import {
  createCalendarEventAction,
  listCalendarsAction,
  listContactLinkedEventsAction,
  updateCalendarEventAction,
} from "@/app/dashboard/calendar/actions";
import {
  createDocumentAction,
  listContactDocumentsAction,
  updateDocumentAction,
} from "@/app/dashboard/documents/actions";
import type { CrmDocument } from "@/lib/db/documents";
import type { CalendarEvent } from "@/lib/db/calendar-types";
import type { Pipeline } from "@/lib/db/pipeline-types";
import { projectPickerSubtitle } from "@/lib/db/pipeline-types";
import type { Calendar as CalendarT } from "@/lib/db/calendar-types";

/** Compact byte-count formatter: 1024 → "1 KB", 1500000 → "1.4 MB". */
function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/* ===========================================================================
 * Rich-preview chip helpers — small pills used inside `EntityCard.meta`
 * to render the metadata each entity type carries.
 *
 *   - `MetaPill`         neutral soft pill (date, contact name)
 *   - `MetaStatusPill`   coloured pill (per-entity status)
 *   - `MetaSeparator`    inline "·" between fields
 *
 * Kept inline so the per-section render code reads as a list of "what
 * this entity type shows" instead of forcing the reader to flip back
 * and forth to a component file. The pills intentionally look the same
 * across sections so the preview chrome is one consistent visual
 * language.
 * ========================================================================= */
function MetaPill({ children, dir }: { children: React.ReactNode; dir?: "ltr" | "rtl" }) {
  return (
    <span
      dir={dir}
      className="inline-flex items-center gap-1 rounded-full bg-[var(--color-bg-soft)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--color-fg)]"
    >
      {children}
    </span>
  );
}

function MetaStatusPill({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: "neutral" | "primary" | "success" | "warning" | "danger";
}) {
  const styles: Record<string, string> = {
    neutral: "bg-[var(--color-bg-soft)] text-[var(--color-fg)]",
    primary: "bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]",
    success: "bg-[#DCFCE7] text-[#15803D]",
    warning: "bg-[#FEF3C7] text-[#A16207]",
    danger: "bg-[#FEE2E2] text-[#B91C1C]",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold ${styles[tone] ?? styles.neutral}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />
      {label}
    </span>
  );
}

/** Date-only `DD/MM/YYYY` formatter — used by the rich entity-preview
 *  pills so a long timestamp doesn't blow out the card width. */
function fmtDateOnly(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** Two-people glyph for participant-count pills. */
function ParticipantsCountGlyph() {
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
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

/** Tiny round avatar showing a single initial — used in entity-card
 *  meta pills next to the assignee/contact name. */
function PersonInitialGlyph({ initial }: { initial: string }) {
  const ch = initial?.trim().charAt(0).toUpperCase() || "·";
  return (
    <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-[var(--color-primary-bg)] text-[9px] font-bold text-[var(--color-primary-strong)]">
      {ch}
    </span>
  );
}

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function DrawerSection({
  title,
  count,
  icon,
  iconBg,
  defaultOpen = false,
  alwaysOpen = false,
  emptyCta,
  attachAction,
  children,
}: {
  title: string;
  count?: number;
  icon: React.ReactNode;
  iconBg: string;
  defaultOpen?: boolean;
  /** Hides the collapse chevron and pins the section open. Used by
   *  "Main Details" which the spec says must always be visible. */
  alwaysOpen?: boolean;
  /** "+ Label" pill rendered next to the chevron. Same styled pill is
   *  used regardless of whether the section is empty or not — the user
   *  always has the same affordance to add a new item. */
  emptyCta?: { label: string; onClick: () => void };
  /** Secondary action: "Attach existing" — opens a search picker so
   *  the user can link an already-existing record (task / process /
   *  meeting / signature) instead of creating a fresh one. Rendered
   *  as a small link icon button to the visual right of the "+ Create"
   *  pill. Sections that don't logically support attaching to an
   *  existing record (e.g. "Main Details") simply omit this prop. */
  attachAction?: { label: string; onClick: () => void };
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(alwaysOpen || defaultOpen);
  const isOpen = alwaysOpen || open;

  const toggle = () => {
    if (alwaysOpen) return;
    setOpen((o) => !o);
  };

  // The whole header row is the toggle target, but the row ALSO holds its
  // own buttons ("+ add" pill, "attach existing"). It used to be a
  // role="button" div wrapping those — a button inside a button (QA
  // BUG-012), which screen readers and a11y checkers flag and which
  // swallows the inner controls' semantics. Now the toggle is a real
  // <button> stretched over the row (absolute inset-0) and the action
  // buttons are SIBLINGS layered above it (relative z-10). Same look, same
  // whole-row click target, no nesting.
  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_1px_2px_rgba(15,17,21,0.04)]">
      <div
        className={[
          "relative flex w-full select-none items-center justify-between gap-3 px-4 py-3.5 transition-colors",
          alwaysOpen ? "" : "cursor-pointer hover:bg-[var(--color-bg-soft)]",
        ].join(" ")}
      >
        {!alwaysOpen && (
          <button
            type="button"
            aria-expanded={isOpen}
            aria-label={count !== undefined ? `${title} (${count})` : title}
            onClick={toggle}
            className="absolute inset-0 z-0 cursor-pointer rounded-t-2xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-primary)]"
          />
        )}
        {/* RTL start: icon + title + count */}
        <div className="flex min-w-0 items-center gap-2.5 text-right">
          <span
            aria-hidden="true"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-[var(--color-primary-strong)]"
            style={{ backgroundColor: iconBg }}
          >
            {icon}
          </span>
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[15px] font-bold text-[var(--color-fg)]">
              {title}
            </span>
            {count !== undefined && (
              <span className="shrink-0 text-[15px] font-bold text-[var(--color-fg)]">
                ({count})
              </span>
            )}
          </div>
        </div>

        {/* RTL end: add pill + chevron. Everything not positioned here sits
            under the stretched toggle, so a click on it toggles; the real
            action buttons are raised with `relative z-10` to take their own
            clicks. */}
        <div className="flex shrink-0 items-center gap-2">
          {emptyCta && (
            <button
              type="button"
              onClick={(e) => {
                // Don't let the click bubble up and toggle the section.
                e.stopPropagation();
                setOpen(true);
                emptyCta.onClick();
              }}
              className="relative z-10 inline-flex items-center gap-1 rounded-full bg-[var(--color-primary-bg)] px-2.5 py-1 text-[12px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-primary)] hover:text-white"
            >
              <span aria-hidden="true">+</span>
              <span>{emptyCta.label}</span>
            </button>
          )}
          {attachAction && (
            <button
              type="button"
              title={attachAction.label}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(true);
                attachAction.onClick();
              }}
              // Text-labelled secondary action so it reads
              // unambiguously as "attach existing", not as a vague
              // chain icon that users were mistaking for an unlink
              // affordance. Ghost / bordered chrome distinguishes it
              // from the filled primary "+ create" pill to its right.
              className="relative z-10 inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--color-border)] bg-white px-2.5 py-1 text-[12px] font-semibold text-[var(--color-fg-muted)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary-strong)]"
            >
              <LinkChainGlyph />
              <span>צרף קיים</span>
            </button>
          )}
          {!alwaysOpen && (
            <span
              aria-hidden="true"
              className="grid h-7 w-7 place-items-center rounded-lg text-[var(--color-fg-muted)]"
            >
              <ChevronGlyph open={open} />
            </span>
          )}
        </div>
      </div>
      {isOpen && (
        <div className="border-t border-[var(--color-border-soft)] px-4 pb-4 pt-3">
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * Single item card used by every section inside the contact drawer
 * (Tasks / Processes / Quotes / Documents / Meetings). Same surface, same
 * action affordances — making the section list look uniform regardless of
 * what kind of entity sits inside it.
 *
 * When `onClick` is provided the card renders as a role="button" div with
 * Enter/Space keyboard activation. A real `<button>` isn't used because
 * EntityCard renders its own settings + chevron buttons inside; nesting
 * <button>s is invalid HTML.
 */
function EntityCard({
  title,
  subtitle,
  meta,
  onClick,
  onUnlink,
  openHref,
  onOpen,
  onDownload,
}: {
  title: string;
  /** Single-line muted subtitle. Use this for legacy callers — for
   *  rich previews use `meta`, which renders below the title in its
   *  own block and supports JSX (pills, mixed colors, multi-row). */
  subtitle?: string;
  /** Rich preview block — rendered between the title and the inline
   *  actions. Use for status pills, due dates, assignees, etc. */
  meta?: React.ReactNode;
  onClick?: () => void;
  /** Called when the user clicks the inline-end unlink button. The card
   *  is expected to vanish from the section after a successful unlink —
   *  the caller handles the refetch / optimistic remove. When omitted
   *  the button is hidden (since there's nothing to unlink from). */
  onUnlink?: () => void;
  /** Spec 8 — file attachments expose Open + Download. When set, the
   *  card renders an eye-icon button that opens the URL in a new
   *  tab. */
  openHref?: string;
  /** Spec 8 — file attachments expose Open + Download. When set, the
   *  card renders an eye-icon button that fires this callback instead
   *  of using a static href. Use for resources behind signed URLs. */
  onOpen?: () => void;
  /** Spec 8 — file attachments expose Open + Download. When set, the
   *  card renders a download-icon button that triggers a save-as. */
  onDownload?: () => void;
}) {
  const interactive = !!onClick;
  const baseCls =
    "flex items-center gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-3";
  const interactiveCls = interactive
    ? "cursor-pointer transition-colors hover:bg-[var(--color-bg-soft)]"
    : "";
  const handleKey = (e: React.KeyboardEvent) => {
    if (!onClick) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onClick();
    }
  };

  return (
    <div
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={onClick}
      onKeyDown={interactive ? handleKey : undefined}
      className={`${baseCls} ${interactiveCls}`}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-right">
        <span className="truncate text-[14px] font-bold text-[var(--color-primary-strong)]">
          {title}
        </span>
        {meta ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--color-fg-muted)]">
            {meta}
          </div>
        ) : subtitle ? (
          <span className="truncate text-[12px] text-[var(--color-fg-muted)]">
            {subtitle}
          </span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5 text-[var(--color-fg-subtle)]">
        {/* Spec 8 — Open action. New tab so the contact drawer stays
            put behind the file viewer. Two variants:
              - openHref (static URL — fast, popup-blocker safe)
              - onOpen (callback — for signed URLs fetched on click) */}
        {openHref && (
          <a
            href={openHref}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="פתח קובץ"
            title="פתח"
            onClick={(e) => e.stopPropagation()}
            className="grid h-7 w-7 place-items-center rounded-lg transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
          >
            <EyeTinyGlyph />
          </a>
        )}
        {!openHref && onOpen && (
          <button
            type="button"
            aria-label="פתח קובץ"
            title="פתח"
            onClick={(e) => {
              e.stopPropagation();
              onOpen();
            }}
            className="grid h-7 w-7 place-items-center rounded-lg transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
          >
            <EyeTinyGlyph />
          </button>
        )}
        {/* Spec 8 — Download action. Forces a save-as instead of the
            browser's default open-inline for PDFs/images. */}
        {onDownload && (
          <button
            type="button"
            aria-label="הורד קובץ"
            title="הורד"
            onClick={(e) => {
              e.stopPropagation();
              onDownload();
            }}
            className="grid h-7 w-7 place-items-center rounded-lg transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
          >
            <DownloadTinyGlyph />
          </button>
        )}
        {onUnlink && (
          <button
            type="button"
            aria-label="נתק קישור"
            onClick={(e) => {
              // Stop propagation so the card-level onClick (open detail)
              // doesn't fire alongside the detach action.
              e.stopPropagation();
              onUnlink();
            }}
            className="grid h-7 w-7 place-items-center rounded-lg transition-colors hover:bg-[#FFE0E2] hover:text-[#FF2056]"
          >
            <UnlinkGlyph />
          </button>
        )}
        {/* No chevron here.
            It was decoration, not a control — a plain <span>, so it was never
            clickable, while the whole row already is (role="button",
            cursor-pointer, hover background). Worse, a chevron reads as
            "navigate" or "expand" when the row actually opens an edit panel,
            and it rendered even on non-interactive cards where nothing
            happens on click at all. The remaining icons are real actions. */}
      </div>
    </div>
  );
}

function LinkedProcessChip({
  name,
  onUnlink,
}: {
  name: string;
  onUnlink?: () => void;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--color-fg)]">
      {name}
      {onUnlink && (
        <button
          type="button"
          aria-label="נתק קישור"
          onClick={onUnlink}
          className="text-[var(--color-fg-subtle)] hover:text-[#FF2056]"
        >
          <UnlinkGlyph />
        </button>
      )}
    </span>
  );
}

type Props = {
  contact: Contact;
  onEdit: () => void;
  customFields?: CustomFieldDef[];
  onSave: (patch: Partial<ContactInput>) => void;
  mentionOptions?: MentionOption[];
  undoRef: React.MutableRefObject<(() => void) | null>;
  onSuccessToast: (message: string, undoable?: boolean) => void;
  onErrorToast: (message: string) => void;
  childrenRefreshKey?: number;
  /** Existing records the user can attach-existing into the contact's
   *  sections. The drawer doesn't fetch them itself — the parent page
   *  already has them in memory for filtering / mentions / etc. */
  tasks?: Task[];
  opportunities?: import("@/lib/db/pipeline-types").PipelineItem[];
  /** Called when a contact @-mention in the activity feed is clicked.
   *  Receives the mentioned contact's id. Returning `true` cancels the
   *  default navigation so the parent can swap the open contact in
   *  place (single-stack behavior). */
  onMentionContactClick?: (id: string) => boolean | void;
  /** Used by the inline "Add Opportunity" / "Create Document" quick
   *  actions so we don't have to navigate away from the contact drawer.
   *  When `allContacts` is empty the document and pipeline dialogs fall
   *  back to a single-element list containing just this contact. */
  allContacts?: Contact[];
  pipelines?: Pipeline[];
};

export function ContactDrawerPanel({
  contact,
  onEdit,
  customFields = [],
  onSave,
  mentionOptions = [],
  allContacts = [],
  pipelines = [],
  tasks = [],
  opportunities = [],
  undoRef,
  onSuccessToast,
  onErrorToast,
  childrenRefreshKey = 0,
  onMentionContactClick,
}: Props) {
  const [data, setData] = React.useState<ContactChildren | null>(null);
  const [loadErr, setLoadErr] = React.useState<string | null>(null);
  // "task" now opens the full task creation dialog (taskDialogOpen) instead
  // of the inline prompt, so the create flow matches the Tasks Board.
  const [prompt, setPrompt] = React.useState<
    "process" | "meeting" | "linked" | null
  >(null);
  const [taskDialogOpen, setTaskDialogOpen] = React.useState(false);
  // The other three quick actions (opportunity / meeting / document) now
  // open inline modals instead of navigating the user to another module.
  // Each modal closes itself on save and we call `reload()` after so the
  // contact's section lists pick up the newly-linked entity.
  const [pipelineDialogOpen, setPipelineDialogOpen] = React.useState(false);
  const [pipelineForDialog, setPipelineForDialog] =
    React.useState<Pipeline | null>(null);
  const [meetingDialogOpen, setMeetingDialogOpen] = React.useState(false);
  const [calendarsForDialog, setCalendarsForDialog] = React.useState<
    CalendarT[]
  >([]);
  const [documentDialogOpen, setDocumentDialogOpen] = React.useState(false);
  // Attach-existing picker — one shared dialog drives all four entity
  // types. The `kind` decides which list to show + which server action
  // to call on pick. `null` means the picker is closed.
  const [attachKind, setAttachKind] = React.useState<
    "task" | "process" | "meeting" | "signature" | null
  >(null);

  // Open-related-entity drawer overlays (3.6 spec). Clicking any
  // entity card inside the contact drawer opens the related drawer
  // ON TOP of this one; closing it returns the user to the contact
  // drawer without any page navigation. Only one related drawer is
  // ever stacked at a time — opening a second one swaps the first.
  const [openChildTaskId, setOpenChildTaskId] = React.useState<string | null>(
    null,
  );
  const [openChildPipelineItemId, setOpenChildPipelineItemId] =
    React.useState<string | null>(null);
  const [openChildDocumentId, setOpenChildDocumentId] = React.useState<
    string | null
  >(null);
  // Spec 8 §21 — THIS contact's meetings + signature documents (two small
  // filtered reads, not the team's whole calendar and document list),
  // refetched on every open and after every attach / unlink so the sections
  // and their counts stay current. See `reloadLinked` below.
  const [linkedMeetings, setLinkedMeetings] = React.useState<CalendarEvent[]>(
    [],
  );
  const [linkedDocuments, setLinkedDocuments] = React.useState<CrmDocument[]>(
    [],
  );

  // Live lists of tasks + pipeline items. Spec 8 §21 — they come from the
  // shared browser cache (lib/crm-lazy-lists) instead of two full fetches on
  // every drawer open: the first open in a visit loads them (the host's
  // `tasks` / `opportunities`, if any, show meanwhile), later opens reuse
  // them at once, and every attach / create / unlink below — or a host's
  // `childrenRefreshKey` bump — refetches them.
  const cachedTasks = useLazyList(lazyTasks);
  const liveTasks = cachedTasks ?? tasks;
  const refreshLiveTasks = React.useCallback(() => {
    void lazyTasks.refresh();
  }, []);
  const cachedOpportunities = useLazyList(lazyProjectItems);
  const liveOpportunities = cachedOpportunities ?? opportunities;
  const refreshLiveOpportunities = React.useCallback(() => {
    void lazyProjectItems.refresh();
  }, []);

  // Fetch this contact's linked events + documents on drawer open so the
  // section counts and the related-entity overlay lookups reflect
  // cross-module attachments, not just the legacy `contact_*` children
  // tables. Only the newest request may write — a quick switch between
  // contacts must not show the previous one's rows.
  const linkedSeq = React.useRef(0);
  const reloadLinked = React.useCallback(() => {
    const seq = ++linkedSeq.current;
    void Promise.all([
      listContactLinkedEventsAction(contact.fullName),
      listContactDocumentsAction(contact.id),
    ]).then(([evs, docs]) => {
      if (seq !== linkedSeq.current) return;
      setLinkedMeetings(evs);
      setLinkedDocuments(docs);
    });
    // What's attached changed (or may have), so the pickers' full lists —
    // whose document recipients an attach builds on — refetch next time.
    lazyCalendarEvents.markStale();
    lazyDocuments.markStale();
  }, [contact.id, contact.fullName]);
  React.useEffect(() => {
    reloadLinked();
  }, [reloadLinked, childrenRefreshKey]);
  // The attach pickers' FULL lists — loaded only while that picker is open,
  // and shared across drawers (lib/crm-lazy-lists).
  const pickerMeetings = useLazyList(
    lazyCalendarEvents,
    attachKind === "meeting",
  );
  const pickerDocuments = useLazyList(
    lazyDocuments,
    attachKind === "signature",
  );
  // A host's refresh bump (not the initial value) refetches tasks + items.
  const seenRefreshKey = React.useRef(childrenRefreshKey);
  React.useEffect(() => {
    if (seenRefreshKey.current === childrenRefreshKey) return;
    seenRefreshKey.current = childrenRefreshKey;
    refreshLiveOpportunities();
    refreshLiveTasks();
  }, [childrenRefreshKey, refreshLiveOpportunities, refreshLiveTasks]);
  // User-defined task custom fields live in localStorage (the Tasks
  // Board owns them). We hydrate once on mount so the "New Task" quick
  // action shows the same custom-fields block as the Tasks Board does.
  const [taskCustomFields, setTaskCustomFields] = React.useState<
    CustomFieldDef[]
  >([]);
  React.useEffect(() => {
    setTaskCustomFields(loadTaskCustomFields());
  }, []);
  const [promptValue, setPromptValue] = React.useState("");
  const [promptSubtitle, setPromptSubtitle] = React.useState("");
  const [actDraft, setActDraft] = React.useState("");
  // Activity & history is open by default per the collapsible-sections
  // spec: "Default open: Main Details, Activity & History". When open
  // the list scrolls inside its own bounded area (max-h-[60vh]) so the
  // details above aren't shoved off-screen.
  const [actExpanded, setActExpanded] = React.useState(true);

  // User-customisable section order (drag-and-drop). The default order
  // matches the original hard-coded layout; once the user drags any
  // section the new order is persisted to localStorage and survives
  // reload. Activity & history is NOT reorderable — it lives outside
  // the sortable list and is always pinned at the bottom.
  const { order: sectionOrder, reorder: reorderSection } = useSectionOrder(
    "labelcrm-contact-drawer-section-order",
    [
      "main",
      "custom",
      "address",
      "bank",
      "marketing",
      "tasks",
      "processes",
      "quotes",
      "documents",
      "meetings",
    ],
  );
  // Ref to the scrollable activity list inside the activity card. The
  // list is rendered chronologically (oldest → newest), so after
  // adding/updating an entry we scroll to the BOTTOM where the newest
  // item now lives — same gesture as a chat log.
  //
  // The scroll is deferred via two nested `requestAnimationFrame`s so
  // it runs AFTER React has committed the new <li> to the DOM. Calling
  // `scrollHeight` straight away reads the pre-commit height (no new
  // item yet) and stops one row short of the bottom.
  const activityListRef = React.useRef<HTMLDivElement | null>(null);
  const resetActivityScroll = () => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = activityListRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    });
  };
  // On every fresh drawer open, jump the activity feed to the bottom
  // so the newest entry is visible immediately (the feed is rendered
  // chronologically, oldest → newest, so "newest" lives at the
  // bottom). Triggers when activities arrive for the first time AND
  // the activity card is expanded — closed cards have no DOM to
  // measure, so we wait for them to open. Reset on contact change so
  // swapping the open contact re-runs the scroll for the new feed.
  const didInitialActivityScrollRef = React.useRef(false);
  React.useEffect(() => {
    didInitialActivityScrollRef.current = false;
  }, [contact.id]);
  React.useEffect(() => {
    if (didInitialActivityScrollRef.current) return;
    if (!actExpanded) return;
    if ((data?.activities.length ?? 0) === 0) return;
    didInitialActivityScrollRef.current = true;
    resetActivityScroll();
  }, [data, actExpanded]);
  const [actAt, setActAt] = React.useState(() => new Date().toISOString());
  const [editingActId, setEditingActId] = React.useState<string | null>(null);
  const [confirmDeleteActId, setConfirmDeleteActId] = React.useState<
    string | null
  >(null);
  const [dragOver, setDragOver] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const pendingActivityDeleteRef = React.useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const activityUndoTokenRef = React.useRef(0);

  const restoreActivity = React.useCallback((activity: ContactActivity) => {
    setData((prev) => {
      if (!prev) return prev;
      if (prev.activities.some((a) => a.id === activity.id)) return prev;
      const activities = [...prev.activities, activity].sort(
        (a, b) =>
          new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
      );
      return { ...prev, activities };
    });
  }, []);

  // The delete waiting out its undo window. QA BUG-007 (same pattern as
  // tasks): a second delete, or the drawer closing, used to CLEAR this timer,
  // so the earlier delete was never sent. Now both send it at once instead —
  // a pending delete is only ever committed or undone, never dropped.
  const pendingActivityCommitRef = React.useRef<(() => void) | null>(null);
  const flushPendingActivityDelete = React.useCallback(() => {
    if (pendingActivityDeleteRef.current) {
      clearTimeout(pendingActivityDeleteRef.current);
      pendingActivityDeleteRef.current = null;
    }
    const commit = pendingActivityCommitRef.current;
    pendingActivityCommitRef.current = null;
    commit?.();
  }, []);

  const deleteActivity = React.useCallback(
    (activity: ContactActivity) => {
      flushPendingActivityDelete();
      setData((prev) =>
        prev
          ? {
              ...prev,
              activities: prev.activities.filter((a) => a.id !== activity.id),
            }
          : null,
      );
      setConfirmDeleteActId(null);
      onSuccessToast("הפעולה בוצעה בהצלחה", true);

      const token = ++activityUndoTokenRef.current;
      pendingActivityCommitRef.current = () => {
        if (activityUndoTokenRef.current === token) undoRef.current = null;
        void deleteContactActivityAction(activity.id)
          .then((res) => {
            if (res.error) {
              restoreActivity(activity);
              onErrorToast(res.error);
            }
          })
          .catch(() => {
            restoreActivity(activity);
            onErrorToast("מחיקת התיעוד נכשלה. נסו שוב.");
          });
      };
      pendingActivityDeleteRef.current = setTimeout(
        flushPendingActivityDelete,
        UNDO_MS,
      );

      undoRef.current = () => {
        if (activityUndoTokenRef.current !== token) return;
        if (pendingActivityDeleteRef.current) {
          clearTimeout(pendingActivityDeleteRef.current);
          pendingActivityDeleteRef.current = null;
        }
        pendingActivityCommitRef.current = null;
        restoreActivity(activity);
        undoRef.current = null;
      };
    },
    [
      flushPendingActivityDelete,
      onSuccessToast,
      onErrorToast,
      restoreActivity,
      undoRef,
    ],
  );

  // Closing the drawer sends a pending delete now rather than dropping it.
  React.useEffect(
    () => () => {
      activityUndoTokenRef.current += 1;
      flushPendingActivityDelete();
    },
    [flushPendingActivityDelete],
  );

  const reloadSeq = React.useRef(0);

  const reload = React.useCallback(() => {
    const seq = ++reloadSeq.current;
    void getContactChildrenAction(contact.id).then((d) => {
      if (seq !== reloadSeq.current) return;
      setData(d);
      setLoadErr(null);
    });
  }, [contact.id]);

  React.useEffect(() => {
    reloadSeq.current += 1;
    setData(null);
    reload();
  }, [contact.id, childrenRefreshKey, reload]);

  const appendDocument = React.useCallback((doc: ContactDocument) => {
    setData((prev) => {
      const base: ContactChildren = prev ?? {
        tasks: [],
        processes: [],
        linkedProcesses: [],
        documents: [],
        activities: [],
        meetings: [],
      };
      if (base.documents.some((d) => d.id === doc.id)) return base;
      return { ...base, documents: [doc, ...base.documents] };
    });
  }, []);

  const uploadFiles = async (files: FileList | File[]) => {
    // Failures are reported through the error toast, NOT `setLoadErr`: the
    // reload below resolves with `setLoadErr(null)`, so an inline error set
    // here was wiped a moment later — which is why a failed upload (e.g. a
    // Hebrew filename) looked like nothing happened at all.
    const failures: string[] = [];
    let anyError = false;
    for (const f of Array.from(files)) {
      // Spec 8 — type/size guard runs after the input has handed the
      // file off. accept= alone isn't enough (drag-and-drop ignores
      // it; some webviews bypass it).
      const reject = validateAttachmentFile(f);
      if (reject) {
        failures.push(`"${f.name}": ${reject}`);
        continue;
      }
      const fd = new FormData();
      fd.set("file", f);
      let r: Awaited<ReturnType<typeof uploadContactDocumentAction>>;
      try {
        r = await uploadContactDocumentAction(contact.id, fd);
      } catch {
        // Network drop / request body over the platform limit — the
        // action never answered.
        r = { error: "העלאת הקובץ נכשלה. נסו שוב." };
      }
      if (r.error || !r.data) {
        failures.push(`"${f.name}": ${r.error ?? "העלאת הקובץ נכשלה"}`);
        anyError = true;
      } else {
        appendDocument(r.data);
      }
    }
    if (failures.length === 1) {
      onErrorToast(`לא ניתן להעלות את הקובץ ${failures[0]}`);
    } else if (failures.length > 1) {
      onErrorToast(`${failures.length} קבצים לא הועלו. ${failures[0]}`);
    }
    // Only refetch if a server call went wrong — successful uploads are
    // already reflected via the optimistic `appendDocument` patches above.
    // Skipping the reload keeps scroll position and avoids the flash of
    // stale data.
    if (anyError) reload();
  };

  const submitPrompt = async () => {
    const v = promptValue.trim();
    if (!v || !prompt) return;
    const kind = prompt;
    const detail = promptSubtitle;
    setPrompt(null);
    setPromptValue("");
    setPromptSubtitle("");
    if (kind === "process") {
      const r = await createContactProcessAction(contact.id, v, detail);
      if (r.error) {
        setLoadErr(r.error);
        reload();
        return;
      }
      const created = r.data;
      if (created) {
        setData((prev) => {
          const base: ContactChildren = prev ?? {
            tasks: [],
            processes: [],
            linkedProcesses: [],
            documents: [],
            activities: [],
            meetings: [],
          };
          return { ...base, processes: [created, ...base.processes] };
        });
      }
    } else if (kind === "linked") {
      // Linked processes are stored as a comma-separated string on
      // `contact.linkedProcesses`. Append the new name to the
      // existing list (deduping the same name) and persist via the
      // normal contact save path. No row insert needed — these are
      // free-text references, not full process records.
      const current = (contact.linkedProcesses ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (!current.some((n) => n.toLowerCase() === v.toLowerCase())) {
        const next = [...current, v].join(", ");
        onSave({ linkedProcesses: next });
        onSuccessToast("פרויקט מקושר נוסף", false);
      }
      return;
    } else if (kind === "meeting") {
      const r = await createContactMeetingAction(contact.id, v, detail);
      if (r.error) {
        setLoadErr(r.error);
        reload();
        return;
      }
      const created = r.data;
      if (created) {
        setData((prev) => {
          const base: ContactChildren = prev ?? {
            tasks: [],
            processes: [],
            linkedProcesses: [],
            documents: [],
            activities: [],
            meetings: [],
          };
          return { ...base, meetings: [created, ...base.meetings] };
        });
      }
    }
  };

  const submitNewTask = async (input: TaskInput) => {
    setTaskDialogOpen(false);
    const r = await createTaskAction(input);
    if (r.error) {
      setLoadErr(r.error);
      return;
    }
    onSuccessToast("הפעולה בוצעה בהצלחה");
    // Created task lives in the global tasks domain; the contact-children
    // view derives its task list from a server-side join, so we still need
    // to refetch to surface the new row here. Also refresh the live
    // task list so the overlay-drawer lookup finds the new row.
    refreshLiveTasks();
    reload();
  };

  const addActivity = async () => {
    const body = actDraft.trim();
    if (!body) return;
    if (editingActId) {
      const editingId = editingActId;
      const r = await updateContactActivityAction(editingId, {
        body,
        occurredAt: actAt,
      });
      if (r.error) {
        setLoadErr(r.error);
        reload();
        return;
      }
      setEditingActId(null);
      setActDraft("");
      const updated = r.data;
      if (updated) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                activities: prev.activities.map((a) =>
                  a.id === editingId ? updated : a,
                ),
              }
            : prev,
        );
      }
      return;
    }
    // Author/role are no longer sent — the server resolves them from the
    // session. They used to be hardcoded here, which is why every note showed
    // "אדיר · מנהל צוות".
    const r = await createContactActivityAction(contact.id, body, actAt);
    if (r.error) {
      setLoadErr(r.error);
      reload();
      return;
    }
    setActDraft("");
    setActAt(new Date().toISOString());
    const created = r.data;
    if (created) {
      setData((prev) => {
        const base: ContactChildren = prev ?? {
          tasks: [],
          processes: [],
          linkedProcesses: [],
          documents: [],
          activities: [],
          meetings: [],
        };
        const activities = [created, ...base.activities].sort(
          (a, b) =>
            new Date(b.occurredAt).getTime() -
            new Date(a.occurredAt).getTime(),
        );
        return { ...base, activities };
      });
      resetActivityScroll();
    }
  };

  const linkedFromContact =
    contact.linkedProcesses && contact.linkedProcesses !== "-"
      ? contact.linkedProcesses.split(",").map((s) => s.trim()).filter(Boolean)
      : [];

  // Build a unified linked-processes list that carries enough info to
  // distinguish row-based entries (have an id; unlink = delete row) from
  // contact-string entries (no id; unlink = rewrite contact.linkedProcesses
  // minus this name). De-duped by name so a single name appearing in both
  // sources doesn't render twice.
  type LinkedEntry =
    | { kind: "row"; id: string; name: string }
    | { kind: "string"; name: string };
  const linkedEntries: LinkedEntry[] = (() => {
    const seen = new Set<string>();
    const out: LinkedEntry[] = [];
    for (const p of data?.linkedProcesses ?? []) {
      if (seen.has(p.name)) continue;
      seen.add(p.name);
      out.push({ kind: "row", id: p.id, name: p.name });
    }
    for (const n of linkedFromContact) {
      if (seen.has(n)) continue;
      seen.add(n);
      out.push({ kind: "string", name: n });
    }
    return out;
  })();

  const documents = data?.documents ?? [];
  const fileCount = documents.length;

  // Cross-module attached records — pipeline items, calendar events,
  // and documents whose recipients include this contact. Each of
  // these lives in a different table than the legacy contact_X
  // children, so the counts have to come from filtering the wider
  // lists (passed via props or lazy-fetched).
  // Match by both contactId AND contactName — legacy pipeline_items
  // created before the contact picker existed only set the name field,
  // so an id-only check would miss them.
  const opportunityMatches = (
    o: import("@/lib/db/pipeline-types").PipelineItem,
  ) =>
    o.contactId === contact.id ||
    (!!o.contactName && o.contactName.trim() === contact.fullName.trim());
  const attachedOpportunityCount =
    liveOpportunities.filter(opportunityMatches).length;
  const attachedMeetingCount = linkedMeetings.filter(
    (m) => m.linkedEntity === contact.fullName,
  ).length;
  const attachedSignatureCount = linkedDocuments.filter((d) =>
    d.recipients?.some((r) => r.contactId === contact.id),
  ).length;

  const counts = {
    tasks: data?.tasks.length ?? 0,
    // Combine legacy `contact_processes` rows with pipeline items
    // attached via the new "Attach existing" / "Add a process" flows.
    processes: (data?.processes.length ?? 0) + attachedOpportunityCount,
    quotes: attachedSignatureCount,
    files: fileCount,
    // Combine legacy `contact_meetings` rows with calendar events
    // linked via the new attach flow.
    meetings: (data?.meetings.length ?? 0) + attachedMeetingCount,
  };

  // Whole-body skeleton while the children/activities fetch is in
  // flight. Per spec: every drawer's body — quick action row,
  // section cards, AND activity log — appears as skeleton
  // placeholders during loading. The user never sees real content
  // alongside skeleton (no half-loaded look). The parent's drawer
  // chrome (resize handle, close button) stays interactive.
  if (data === null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="scrollbar-modern flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pe-1">
          <SkeletonDrawerBody
            sections={5}
            quickActions={4}
            withHeader={false}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* Single outer scroll container — details flow naturally with the
          collapsible activity card at the bottom. When activity is
          collapsed the details get the whole drawer; when expanded the
          card caps at 60vh and scrolls internally so details above stay
          reachable by scrolling the outer container. */}
      <div className="scrollbar-modern @container flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pe-1">
      <div className="space-y-3">
      {loadErr && (
        <p className="rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px]">{loadErr}</p>
      )}

      {/* Quick actions — every action opens the corresponding module's
          FULL creation modal INSIDE the contact drawer; nothing
          navigates the user away from the contact view. The actions
          either reuse a module's existing dialog component or (for
          calendars) lazy-fetch the dependency data before opening. */}
      {/* Dev Corrections §3 — the "הוסף הזדמנות" quick action was removed
          (deliberately NOT replaced with a projects equivalent); the
          projects section below still offers its own add CTA. */}
      <div className="grid grid-cols-3 gap-2">
        {[
          {
            label: "משימה חדשה",
            icon: <CheckIcon size={18} />,
            action: () => setTaskDialogOpen(true),
          },
          {
            label: "תאום פגישה",
            icon: <CalGlyph />,
            action: () => {
              // Calendars list isn't supplied as a prop (contacts page
              // doesn't normally need it) — lazy-fetch on first click.
              if (calendarsForDialog.length > 0) {
                setMeetingDialogOpen(true);
                return;
              }
              void listCalendarsAction().then((cals) => {
                setCalendarsForDialog(cals);
                setMeetingDialogOpen(true);
              });
            },
          },
          {
            label: "הפק מסמך",
            icon: <FileTextGlyph />,
            action: () => setDocumentDialogOpen(true),
          },
        ].map((a) => (
          <button
            key={a.label}
            type="button"
            onClick={a.action}
            className="flex flex-col items-center gap-2 rounded-2xl border border-[var(--color-border-soft)] bg-white px-1 py-3.5 shadow-[0_1px_2px_rgba(15,17,21,0.04)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#EEF2FF] text-[var(--color-primary-strong)]">
              {a.icon}
            </span>
            <span className="text-center text-[11px] font-semibold leading-tight text-[var(--color-fg)]">
              {a.label}
            </span>
          </button>
        ))}
      </div>

      {/* User-customisable section order: render each DrawerSection
          inside a SortableSection wrapper so the user can drag any
          section header and drop it onto another to swap positions.
          The map below holds each section's JSX; the actual render
          order comes from `sectionOrder`, which is persisted to
          localStorage and re-applied across sessions. */}
      {(() => {
        const sectionContent: Record<string, React.ReactNode> = {
          main: (
            <DrawerSection
              title="פרטים עיקריים"
              icon={<DetailsGlyph />}
              iconBg="#E8F0FF"
              defaultOpen
            >
              <MainContactDetailsForm
                contact={contact}
                onSave={onSave}
                // The real links, not the legacy `linkedProcesses` string.
                linkedProjects={liveOpportunities
                  .filter(opportunityMatches)
                  .map((o) => ({ id: o.id, title: o.title }))}
                onLinkProject={() => setAttachKind("process")}
              />
            </DrawerSection>
          ),

          custom: (
            <DrawerSection
              title="שדות מותאמים אישית"
              icon={<DetailsGlyph />}
              iconBg="#FFF4D6"
            >
              <ContactCustomFieldsForm
                contact={contact}
                customFields={customFields}
                onSave={onSave}
              />
            </DrawerSection>
          ),
          address: (
            <DrawerSection
              title="כתובת"
              icon={<MapPinGlyph />}
              iconBg="#FEE4E2"
            >
              <ContactAddressForm contact={contact} onSave={onSave} />
            </DrawerSection>
          ),
          bank: (
            <DrawerSection
              title="פרטי חשבון בנק"
              icon={<BankGlyph />}
              iconBg="#D1FADF"
            >
              <ContactBankDetailsForm contact={contact} onSave={onSave} />
            </DrawerSection>
          ),
          marketing: (
            <DrawerSection
              title="שיווק"
              icon={<MegaphoneGlyph />}
              iconBg="#FDE2F3"
            >
              <ContactMarketingForm contact={contact} onSave={onSave} />
            </DrawerSection>
          ),
          tasks: (
            <DrawerSection
              title="משימות"
              count={counts.tasks}
              icon={<CheckIcon size={16} />}
              iconBg="#DEF56A"
              emptyCta={{
                label: "הוסף משימה",
                onClick: () => setTaskDialogOpen(true),
              }}
              attachAction={{
                label: "צרף משימה קיימת",
                onClick: () => setAttachKind("task"),
              }}
            >
        <div className="space-y-2">
          {/* Loading state — async children fetch in flight. */}
          {data === null && <SkeletonEntityList rows={2} />}
          {data?.tasks.map((t) => {
            // Resolve to the rich Task row from props so we can show
            // status / due date / assignee. The legacy ContactTask
            // type from getContactChildren only carries title +
            // done — when the task isn't in the parent's `tasks`
            // prop (e.g. just-created via the contact drawer and
            // the page hasn't refetched yet) we fall back to a
            // sensible default per field so the preview still reads
            // as informative rather than as an empty card.
            const rich = liveTasks.find((x) => x.id === t.id);
            const statusLabel = rich?.status || (t.done ? "הושלם" : "פתוח");
            const dueIso = rich?.dueDate ?? null;
            const assignee = rich?.assignee?.trim() || "אני";
            return (
              <EntityCard
                key={t.id}
                title={t.title}
                onClick={() => setOpenChildTaskId(t.id)}
                meta={
                  <>
                    <MetaStatusPill
                      label={statusLabel}
                      tone={
                        statusLabel === "הושלם"
                          ? "success"
                          : statusLabel === "בתהליך"
                            ? "primary"
                            : statusLabel === "בוטל"
                              ? "danger"
                              : "neutral"
                      }
                    />
                    {dueIso && (
                      <MetaPill>
                        <CalGlyph />
                        <span dir="ltr">{fmtDateOnly(dueIso)}</span>
                      </MetaPill>
                    )}
                    <MetaPill>
                      <PersonInitialGlyph initial={assignee[0]} />
                      <span>{assignee}</span>
                    </MetaPill>
                  </>
                }
                onUnlink={() => {
                  setData((prev) =>
                    prev
                      ? { ...prev, tasks: prev.tasks.filter((x) => x.id !== t.id) }
                      : prev,
                  );
                  void updateTaskAction(t.id, {
                    linkedContactId: null,
                    linkedEntity: "",
                    linkedEntityType: "",
                  }).then((res) => {
                    if (res.error) {
                      setLoadErr(res.error);
                      reload();
                      return;
                    }
                    onSuccessToast("המשימה נותקה מאיש הקשר", true);
                    refreshLiveTasks();
                  });
                }}
              />
            );
          })}
          {counts.tasks === 0 && (
            <EmptyDashedCta
              label="הוספת משימה ראשונה"
              onClick={() => setTaskDialogOpen(true)}
            />
          )}
        </div>
            </DrawerSection>
          ),
          processes: (
            <DrawerSection
              title="פרויקטים"
              count={counts.processes}
              icon={<LayersIcon size={16} />}
              iconBg="#E8E8FF"
              emptyCta={{
                label: "הוסף פרויקט",
                onClick: () => {
                  // Open the full NewPipelineItemDialog (same modal
                  // the "+ הוסף הזדמנות" quick action uses) instead
                  // of the legacy inline prompt.
                  if (pipelines.length === 0) return;
                  setPipelineForDialog(pipelines[0]);
                  setPipelineDialogOpen(true);
                },
              }}
              attachAction={{
                label: "צרף פרויקט קיים",
                onClick: () => setAttachKind("process"),
              }}
            >
        <div className="space-y-3">
          {/* Skeleton while async children fetch — shown ABOVE the
              empty-state check so we don't briefly render the
              "add first process" CTA before knowing whether there
              are any. */}
          {data === null && <SkeletonEntityList rows={2} />}
          {data !== null && counts.processes === 0 ? (
            // Empty-state CTA opens the full NewPipelineItemDialog
            // (same modal the "+ הוסף תהליך" section pill uses), not
            // the legacy inline `setPrompt` flow.
            <EmptyDashedCta
              label="הוספת פרויקט ראשון"
              onClick={() => {
                if (pipelines.length === 0) {
                  onErrorToast(
                    "אין פרויקט מוגדר. יש להגדיר פרויקט במודול הפרויקטים תחילה",
                  );
                  return;
                }
                setPipelineForDialog(pipelines[0]);
                setPipelineDialogOpen(true);
              }}
            />
          ) : (
            data?.processes.map((p) => (
              // Legacy contact_processes row — uses the rich-preview
              // structure for visual consistency with the cross-module
              // pipeline-item cards below. Status / stage data isn't
              // available for these rows (they predate the pipelines
              // module), so we surface what we have: a subtitle pill
              // and the contact's own initial.
              <EntityCard
                key={p.id}
                title={p.title}
                meta={
                  <>
                    {p.subtitle && <MetaPill>{p.subtitle}</MetaPill>}
                    <MetaPill>
                      <PersonInitialGlyph initial={contact.fullName[0]} />
                      <span>{contact.fullName}</span>
                    </MetaPill>
                  </>
                }
                onUnlink={() => {
                  setData((prev) =>
                    prev
                      ? {
                          ...prev,
                          processes: prev.processes.filter(
                            (x) => x.id !== p.id,
                          ),
                        }
                      : prev,
                  );
                  void deleteContactProcessRowAction(p.id).then((res) => {
                    if (res.error) {
                      setLoadErr(res.error);
                      reload();
                      return;
                    }
                    onSuccessToast("הפרויקט נותק מאיש הקשר", true);
                  });
                }}
              />
            ))
          )}

          {/* Cross-module: pipeline items whose contact_id matches.
              Rendered alongside the legacy contact_processes rows
              with the full rich preview (status / stage / contact). */}
          {liveOpportunities
            .filter(opportunityMatches)
            .map((p) => (
              <EntityCard
                key={p.id}
                title={p.title}
                onClick={() => setOpenChildPipelineItemId(p.id)}
                meta={
                  <>
                    {/* Spec 5.3 — only the kanban-stage label is shown
                        now. The separate statusKey pill was the
                        duplicate concept the refactor removed. */}
                    {p.stageKey && (
                      <MetaStatusPill label={p.stageKey} tone="primary" />
                    )}
                    {(p.contactName || contact.fullName) && (
                      <MetaPill>
                        <PersonInitialGlyph
                          initial={(p.contactName || contact.fullName)[0]}
                        />
                        <span>{p.contactName || contact.fullName}</span>
                      </MetaPill>
                    )}
                  </>
                }
                onUnlink={() => {
                  // Clear EVERY denormalized contact field, not just
                  // the id. `pipeline_items` stores both `contact_id`
                  // and `contact_name` (plus phone/email); the filter
                  // that decides "is this attached?" matches by either
                  // id or name, so leaving the name behind would keep
                  // the unlinked row pinned to the list.
                  void updatePipelineItemAction(p.id, {
                    contactId: null,
                    contactName: "",
                    contactPhone: "",
                    contactEmail: "",
                  }).then((res) => {
                    if (res.error) {
                      setLoadErr(res.error);
                      return;
                    }
                    onSuccessToast("הפרויקט נותק מאיש הקשר", true);
                    refreshLiveOpportunities();
                    reload();
                  });
                }}
              />
            ))}

          {/* Read-only display + unlink for string/row-based project links.
              The heading and the "אין פרויקטים מקושרים" empty state were
              removed: this sub-block sits directly under the section's own
              "פרויקטים (n)" header, so both were restating it — and on a
              contact with no string links the pair rendered as a stray empty
              section under a list that already had projects in it.
              Adding a link stays with the section header's CTA pill and its
              Attach-existing control. */}
          {linkedEntries.length > 0 && (
            <div>
              <div className="flex flex-wrap gap-2">
                {linkedEntries.map((entry) => (
                  <LinkedProcessChip
                    key={`${entry.kind}-${entry.name}`}
                    name={entry.name}
                    onUnlink={() => {
                      if (entry.kind === "row") {
                        // DB-backed link: optimistically remove + delete row.
                        setData((prev) =>
                          prev
                            ? {
                                ...prev,
                                linkedProcesses: prev.linkedProcesses.filter(
                                  (x) => x.id !== entry.id,
                                ),
                              }
                            : prev,
                        );
                        void deleteContactLinkedProcessRowAction(
                          entry.id,
                        ).then((res) => {
                          if (res.error) {
                            setLoadErr(res.error);
                            reload();
                            return;
                          }
                          onSuccessToast("הפרויקט נותק מאיש הקשר", true);
                        });
                      } else {
                        // String-based link: rewrite contact.linkedProcesses
                        // without this name and save back.
                        const next = linkedFromContact
                          .filter((n) => n !== entry.name)
                          .join(", ");
                        onSave({ linkedProcesses: next });
                        onSuccessToast("הפרויקט נותק מאיש הקשר", true);
                      }
                    }}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
            </DrawerSection>
          ),
          quotes: (
            // "Digital signature" — replaces the legacy "price quotes"
            // section. Storage key in localStorage stays as "quotes"
            // so existing users' section-order customisation doesn't
            // reset; only the rendered chrome changes.
            <DrawerSection
              title="חתימה דיגיטלית"
              count={counts.quotes}
              icon={<SignatureGlyph />}
              iconBg="#E8E8FF"
              emptyCta={{
                label: "צור מסמך חתימה",
                onClick: () => setDocumentDialogOpen(true),
              }}
              attachAction={{
                label: "צרף מסמך קיים",
                // The picker loads the team's documents itself, on open.
                onClick: () => setAttachKind("signature"),
              }}
            >
              {/* Skeleton while children + linked-documents fetch. */}
              {data === null && <SkeletonEntityList rows={2} />}
              {data !== null && counts.quotes === 0 ? (
                // Empty-state CTA — matches the affordance every
                // other section offers when its list is empty.
                // Opens the full NewDocumentDialog (same modal the
                // section's primary "+ צור מסמך חתימה" pill uses),
                // with this contact pre-added as a recipient.
                <EmptyDashedCta
                  label="צור מסמך חתימה ראשון"
                  onClick={() => setDocumentDialogOpen(true)}
                />
              ) : (
                <div className="space-y-2">
                  {linkedDocuments
                    .filter((d) =>
                      d.recipients?.some((r) => r.contactId === contact.id),
                    )
                    .map((d) => (
                      <EntityCard
                        key={d.id}
                        title={d.docNumber}
                        onClick={() => setOpenChildDocumentId(d.id)}
                        meta={
                          <>
                            {d.status && (
                              <MetaStatusPill
                                label={d.status}
                                tone={
                                  d.status === "חתום"
                                    ? "success"
                                    : d.status === "ממתין לחתימה"
                                      ? "primary"
                                      : "neutral"
                                }
                              />
                            )}
                            {d.expiresAt && (
                              <MetaPill>
                                <CalGlyph />
                                <span dir="ltr">
                                  {fmtDateOnly(d.expiresAt)}
                                </span>
                              </MetaPill>
                            )}
                            <MetaPill>
                              <PersonInitialGlyph
                                initial={contact.fullName[0]}
                              />
                              <span>{contact.fullName}</span>
                            </MetaPill>
                          </>
                        }
                        onUnlink={() => {
                          // Detach: drop this contact from the doc's
                          // recipients list (server action), then
                          // reload so the section count updates.
                          const nextRecipients = (d.recipients ?? []).filter(
                            (r) => r.contactId !== contact.id,
                          );
                          void updateDocumentAction(d.id, {
                            recipients: nextRecipients,
                          }).then((res) => {
                            if (res.error) {
                              setLoadErr(res.error);
                              return;
                            }
                            onSuccessToast("המסמך נותק מאיש הקשר", true);
                            reload();
                            reloadLinked();
                          });
                        }}
                      />
                    ))}
                </div>
              )}
            </DrawerSection>
          ),
          documents: (
            <DrawerSection
              title="מסמכים וקבצים"
              count={counts.files}
              icon={<PaperclipGlyph />}
              iconBg="#F3F4F6"
              emptyCta={{
                label: "הוסף קובץ",
                onClick: () => fileRef.current?.click(),
              }}
            >
              <div className="space-y-3">
                {documents.map((d) => {
            // Uploaded file (contact_documents row, not a signature
            // doc). Rich preview shows size + created date as
            // separate pills + the contact's own name, so the card
            // looks consistent with every other section.
            const sizeLbl =
              d.sizeBytes > 0 ? formatFileSize(d.sizeBytes) : "";
            return (
              <EntityCard
                key={d.id}
                title={
                  d.fileName || d.filePath.split("/").pop() || "קובץ"
                }
                meta={
                  <>
                    {sizeLbl && <MetaPill>{sizeLbl}</MetaPill>}
                    {d.createdAt && (
                      <MetaPill>
                        <CalGlyph />
                        <span dir="ltr">{fmtDateOnly(d.createdAt)}</span>
                      </MetaPill>
                    )}
                    <MetaPill>
                      <PersonInitialGlyph initial={contact.fullName[0]} />
                      <span>{contact.fullName}</span>
                    </MetaPill>
                  </>
                }
                onOpen={async () => {
                  // Spec 8 — fetch a short-lived signed URL on demand
                  // and open in a new tab. Signed URLs expire in 60s
                  // so they aren't bookmarkable / shareable.
                  const res = await signContactDocumentUrlAction(d.id);
                  if (res.error || !res.url) {
                    setLoadErr(res.error ?? "פתיחת הקובץ נכשלה");
                    return;
                  }
                  window.open(res.url, "_blank", "noopener,noreferrer");
                }}
                onDownload={async () => {
                  const res = await signContactDocumentUrlAction(d.id);
                  if (res.error || !res.url) {
                    setLoadErr(res.error ?? "הורדת הקובץ נכשלה");
                    return;
                  }
                  // Saved under the original (Hebrew-safe) name, not the
                  // internal storage key.
                  void downloadAttachmentAs(res.url, d.fileName);
                }}
                onUnlink={() => {
                  setData((prev) =>
                    prev
                      ? {
                          ...prev,
                          documents: prev.documents.filter(
                            (x) => x.id !== d.id,
                          ),
                        }
                      : prev,
                  );
                  void deleteContactDocumentRowAction(d.id).then((res) => {
                    if (res.error) {
                      setLoadErr(res.error);
                      reload();
                      return;
                    }
                    onSuccessToast("המסמך נותק מאיש הקשר", true);
                  });
                }}
              />
            );
          })}

          {fileCount === 0 ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                if (e.dataTransfer.files.length) void uploadFiles(e.dataTransfer.files);
              }}
            >
              <EmptyDashedCta
                label="הוספת קובץ ראשון"
                onClick={() => fileRef.current?.click()}
              />
              {dragOver && (
                <p className="mt-2 text-center text-[12px] font-medium text-[var(--color-primary-strong)]">
                  שחרר להעלאה
                </p>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                if (e.dataTransfer.files.length) void uploadFiles(e.dataTransfer.files);
              }}
              className={[
                "flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed py-6 text-center transition-colors",
                dragOver
                  ? "border-[var(--color-primary)] bg-[var(--color-primary-bg)]/40"
                  : "border-[var(--color-border)] bg-white hover:border-[var(--color-primary-soft)] hover:bg-[var(--color-bg-soft)]/50",
              ].join(" ")}
            >
              <UploadCloudGlyph />
              <span className="text-[13px] font-medium text-[var(--color-fg-muted)]">
                גרור מסמכים לכאן או לחץ להעלאה
              </span>
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            multiple
            accept={ALLOWED_ATTACHMENT_ACCEPT}
            onChange={(e) => {
              if (e.target.files?.length) void uploadFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
            </DrawerSection>
          ),
          meetings: (
            <DrawerSection
              title="פגישות"
              count={counts.meetings}
              icon={<CalGlyph />}
              iconBg="#D4F5E9"
              emptyCta={{
                label: "תיאום פגישה",
                onClick: () => {
                  // Open the full NewEventDialog (same modal the
                  // "תאום פגישה" quick action uses) instead of the
                  // legacy inline prompt. Lazy-fetches calendars on
                  // first click if we don't already have them.
                  if (calendarsForDialog.length > 0) {
                    setMeetingDialogOpen(true);
                    return;
                  }
                  void listCalendarsAction().then((cals) => {
                    setCalendarsForDialog(cals);
                    setMeetingDialogOpen(true);
                  });
                },
              }}
              attachAction={{
                label: "צרף פגישה קיימת",
                // The picker loads the team's events itself, on open.
                onClick: () => setAttachKind("meeting"),
              }}
            >
              <div className="space-y-2">
                {data === null && <SkeletonEntityList rows={2} />}
                {data?.meetings.map((m) => (
                  // Legacy contact_meetings row — uses the rich-preview
                  // structure for visual parity with the cross-module
                  // calendar-event cards below. createdAt is the only
                  // date the legacy table carries, so we surface that
                  // plus any detail copy and the contact's name.
                  <EntityCard
                    key={m.id}
                    title={m.title || "פגישה ללא כותרת"}
                    meta={
                      <>
                        {m.createdAt && (
                          <MetaPill>
                            <CalGlyph />
                            <span dir="ltr">{fmtDateOnly(m.createdAt)}</span>
                          </MetaPill>
                        )}
                        {m.detail && <MetaPill>{m.detail}</MetaPill>}
                        <MetaPill>
                          <ParticipantsCountGlyph />
                          <span>{contact.fullName}</span>
                        </MetaPill>
                      </>
                    }
                    onUnlink={() => {
                      setData((prev) =>
                        prev
                          ? {
                              ...prev,
                              meetings: prev.meetings.filter((x) => x.id !== m.id),
                            }
                          : prev,
                      );
                      void deleteContactMeetingRowAction(m.id).then((res) => {
                        if (res.error) {
                          setLoadErr(res.error);
                          reload();
                          return;
                        }
                        onSuccessToast("הפגישה נותקה מאיש הקשר", true);
                      });
                    }}
                  />
                ))}
                {/* Cross-module: calendar events whose linkedEntity
                    matches this contact. Rendered alongside the legacy
                    contact_meetings rows with rich preview (date /
                    time / participants). */}
                {linkedMeetings
                  .filter((m) => m.linkedEntity === contact.fullName)
                  .map((m) => {
                    const start = m.startsAt ? new Date(m.startsAt) : null;
                    const end = m.endsAt ? new Date(m.endsAt) : null;
                    const dateLbl = start ? fmtDateOnly(m.startsAt) : "";
                    const pad = (n: number) => String(n).padStart(2, "0");
                    const timeLbl = start
                      ? `${pad(start.getHours())}:${pad(start.getMinutes())}` +
                        (end
                          ? ` - ${pad(end.getHours())}:${pad(end.getMinutes())}`
                          : "")
                      : "";
                    // CalendarEvent doesn't currently persist a
                    // dedicated participants list at the data layer
                    // (the NewEventDialog's `participants` field is
                    // local state only for now). Until that lands,
                    // surface the linkedEntity as the single known
                    // attendee for the pill.
                    const participantsList = m.linkedEntity
                      ? [m.linkedEntity]
                      : [];
                    return (
                      <EntityCard
                        key={m.id}
                        title={m.title || "פגישה ללא כותרת"}
                        meta={
                          <>
                            {dateLbl && (
                              <MetaPill>
                                <CalGlyph />
                                <span dir="ltr">{dateLbl}</span>
                              </MetaPill>
                            )}
                            {timeLbl && (
                              <MetaPill dir="ltr">{timeLbl}</MetaPill>
                            )}
                            {participantsList.length > 0 && (
                              <MetaPill>
                                <ParticipantsCountGlyph />
                                <span>
                                  {participantsList.length === 1
                                    ? participantsList[0]
                                    : `${participantsList.length} משתתפים`}
                                </span>
                              </MetaPill>
                            )}
                          </>
                        }
                        onUnlink={() => {
                          void updateCalendarEventAction(m.id, {
                            linkedEntity: "",
                          }).then((res) => {
                            if (res.error) {
                              setLoadErr(res.error);
                              return;
                            }
                            onSuccessToast("הפגישה נותקה מאיש הקשר", true);
                            reloadLinked();
                          });
                        }}
                      />
                    );
                  })}
                {counts.meetings === 0 && (
                  // Empty-state CTA opens the full NewEventDialog
                  // (same modal the "+ תיאום פגישה" section pill uses)
                  // and lazy-fetches calendars on first click.
                  <EmptyDashedCta
                    label="תאום פגישה"
                    onClick={() => {
                      if (calendarsForDialog.length > 0) {
                        setMeetingDialogOpen(true);
                        return;
                      }
                      void listCalendarsAction().then((cals) => {
                        setCalendarsForDialog(cals);
                        setMeetingDialogOpen(true);
                      });
                    }}
                  />
                )}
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
      </div>

      {/* Collapsible activity & documentation. Default collapsed.
          Sizing + chrome match the canonical Document drawer style
          (h-[60vh] min-h-[300px]) so all four drawers' activity
          cards share the same expanded shape. */}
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
                תיעוד ופעילויות
              </h3>
              {(data?.activities.length ?? 0) > 0 && (
                <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[var(--color-bg-soft)] px-1.5 text-[11px] font-bold text-[var(--color-fg-muted)]">
                  {data?.activities.length}
                </span>
              )}
            </span>
          </span>
          <ChevronToggleGlyph open={actExpanded} />
        </button>

        {actExpanded && (
        <>
        <div
          ref={activityListRef}
          className="scrollbar-modern min-h-0 flex-1 overflow-y-auto px-4"
        >
        {/* Loading state — children fetch is async on contact open.
            Show a few activity-row skeletons until `data` arrives. */}
        {data === null ? (
          <div className="py-2">
            <SkeletonActivityList rows={4} />
          </div>
        ) : (data?.activities.length ?? 0) === 0 ? (
          <p className="pb-4 text-center text-[13px] text-[var(--color-fg-subtle)]">
            אין תיעוד עדיין
          </p>
        ) : (
          <div className="relative space-y-4 pb-2">
            <div
              aria-hidden
              className="absolute bottom-3 right-[15px] top-3 w-px bg-[var(--color-border-soft)]"
            />
            {/* Render chronologically (oldest first, newest last) — the
                DB returns activities newest-first for pagination, but
                a chronological feed reads more naturally when the
                newest entry sits at the bottom, like a chat log. */}
            {[...(data?.activities ?? [])].reverse().map((a) => {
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
                      {a.role ? (
                        <span className="shrink-0 rounded-full bg-[#E8F0FF] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--color-primary-strong)]">
                          {a.role}
                        </span>
                      ) : null}
                    </span>
                    <span
                      dir="ltr"
                      className="inline-flex shrink-0 items-center gap-1 text-[12px] tabular-nums text-[var(--color-fg-subtle)]"
                    >
                      {fmtDateTime(a.occurredAt)}
                      <ClockTinyGlyph />
                    </span>
                  </div>
                  <p className="mt-2.5 whitespace-pre-wrap text-right text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
                    {renderActivityBody(a.body, mentionOptions, {
                      onContactClick: (id) => {
                        // Same-page swap: clicking a contact mention
                        // replaces the currently-open contact with the
                        // mentioned one, instead of opening a stacked
                        // overlay. Parent (ContactsView) drives the
                        // swap via setOpenContact.
                        if (!onMentionContactClick) return false;
                        return onMentionContactClick(id) ?? false;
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
                        onConfirm={() => deleteActivity(a)}
                      />
                    )}
                    <button
                      type="button"
                      aria-label="עריכה"
                      onClick={() => {
                        setConfirmDeleteActId(null);
                        setEditingActId(a.id);
                        setActDraft(a.body);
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
            draft={actDraft}
            onDraftChange={setActDraft}
            occurredAt={actAt}
            onOccurredAtChange={setActAt}
            mentionOptions={mentionOptions}
            mentionHandlers={{
              onContactClick: (id) => {
                if (!onMentionContactClick) return false;
                return onMentionContactClick(id) ?? false;
              },
            }}
            onSubmit={() => void addActivity()}
            submitLabel={editingActId ? "שמירת עריכה" : "הוספת תיעוד"}
            onAttach={(files) => void uploadFiles(files)}
          />
        </div>
        </>
        )}
      </div>
      </div>

      {prompt && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/30 p-4">
          {/* QA BUG-012 — announced as a dialog, with named fields (a
              placeholder alone is not a label) and Escape to back out. */}
          <div
            role="dialog"
            aria-modal="true"
            aria-label={
              prompt === "process"
                ? "פרויקט חדש"
                : prompt === "meeting"
                  ? "פגישה חדשה"
                  : "פרויקט מקושר"
            }
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setPrompt(null);
                setPromptValue("");
                setPromptSubtitle("");
              }
            }}
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl"
            dir="rtl"
          >
            <p className="mb-3 text-[15px] font-bold text-[var(--color-fg)]">
              {prompt === "process"
                ? "פרויקט חדש"
                : prompt === "meeting"
                  ? "פגישה חדשה"
                  : "פרויקט מקושר"}
            </p>
            <input
              value={promptValue}
              onChange={(e) => setPromptValue(e.target.value)}
              placeholder="כותרת"
              aria-label="כותרת"
              className="mb-2 w-full rounded-xl border border-[var(--color-border-soft)] px-3 py-2.5 text-[14px] outline-none focus:border-[var(--color-primary)]"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter") void submitPrompt();
              }}
            />
            {prompt !== "linked" && (
              <input
                value={promptSubtitle}
                onChange={(e) => setPromptSubtitle(e.target.value)}
                placeholder="תיאור (אופציונלי)"
                aria-label="תיאור (אופציונלי)"
                className="w-full rounded-xl border border-[var(--color-border-soft)] px-3 py-2.5 text-[14px] outline-none focus:border-[var(--color-primary)]"
              />
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPrompt(null);
                  setPromptValue("");
                  setPromptSubtitle("");
                }}
                className="rounded-xl px-4 py-2 text-[13px] font-medium text-[var(--color-fg-muted)]"
              >
                ביטול
              </button>
              <button
                type="button"
                onClick={() => void submitPrompt()}
                className="rounded-xl bg-[#1C1C1C] px-4 py-2 text-[13px] font-semibold text-white"
              >
                שמירה
              </button>
            </div>
          </div>
        </div>
      )}

      {taskDialogOpen && (
        <TaskFormDialog
          // Same modal used by the Tasks Board — pre-link to this contact.
          linkableContacts={[contact]}
          // Surface the same user-defined task custom fields the Tasks
          // Board renders so the dialog looks identical regardless of
          // which surface opened it.
          customFields={taskCustomFields}
          defaults={{
            linkedContactId: contact.id,
            linkedEntity: contact.company
              ? `${contact.fullName} • ${contact.company}`
              : contact.fullName,
            linkedEntityType: "contact",
          }}
          // The link is implicit from the contact surface — no point
          // showing the user a search field for an entity they're
          // already inside.
          hideLinkedContact
          onClose={() => setTaskDialogOpen(false)}
          onSave={submitNewTask}
        />
      )}

      {/* Add Opportunity — inline modal, same component the pipelines
          board uses. We pre-select this contact as the linked contact
          and reload the drawer on save so the new opportunity shows
          up under "תהליכים" without a manual refresh. */}
      {pipelineDialogOpen && pipelineForDialog && (
        <NewPipelineItemDialog
          pipeline={pipelineForDialog}
          initialContactId={contact.id}
          linkableContacts={
            allContacts.length > 0 ? allContacts : [contact]
          }
          // Hide the contact picker — the link is implicit from the
          // contact drawer surface. Dynamic pipeline fields still
          // render via `pipeline.fieldDefs` in the dialog body.
          hideLinkedContact
          onClose={() => {
            setPipelineDialogOpen(false);
            setPipelineForDialog(null);
          }}
          onSave={async (input) => {
            // PipelineItemInput already carries `pipelineId` so the
            // server action takes the input alone. We backfill it from
            // the dialog's pipeline in case the dialog doesn't set it.
            const res = await createPipelineItemAction({
              ...input,
              pipelineId: input.pipelineId ?? pipelineForDialog.id,
            });
            if (res.error) {
              onErrorToast(res.error);
              return;
            }
            setPipelineDialogOpen(false);
            setPipelineForDialog(null);
            onSuccessToast("פרויקט נוצר בהצלחה", false);
            refreshLiveOpportunities();
            reload();
          }}
        />
      )}

      {/* Schedule Meeting — inline NewEventDialog, pre-linked to this
          contact via `initialLinkedEntity`. Default start = right now,
          matching the calendar page's "+" button behaviour. */}
      {meetingDialogOpen && (
        <NewEventDialog
          calendars={calendarsForDialog}
          // Pass the full contacts list so the participants picker can
          // suggest internal contacts in addition to accepting external
          // emails. Falls back to this single contact when the wider
          // list isn't available.
          contacts={allContacts.length > 0 ? allContacts : [contact]}
          initial={{ start: new Date() }}
          initialLinkedEntity={contact.fullName}
          // Auto-add this contact as the first participant — the
          // meeting is being scheduled WITH them, so they shouldn't
          // need to be searched/added manually. The chip picker still
          // lets the user add others (internal or external).
          initialParticipants={contact.fullName}
          // Hide the linked-entity pill — the link is implicit from
          // the contact drawer; the value still ships with the event.
          hideLinkedEntity
          onClose={() => setMeetingDialogOpen(false)}
          onSave={async (input) => {
            const res = await createCalendarEventAction(input);
            if (res.error) {
              onErrorToast(res.error);
              return;
            }
            setMeetingDialogOpen(false);
            onSuccessToast("פגישה נקבעה בהצלחה", false);
            reload();
          }}
        />
      )}

      {/* Create Document — inline NewDocumentDialog with this contact
          pre-added as a recipient. */}
      {documentDialogOpen && (
        <NewDocumentDialog
          linkableContacts={
            allContacts.length > 0 ? allContacts : [contact]
          }
          initialRecipientId={contact.id}
          // Hide the recipients picker — the recipient is implicit
          // from the contact drawer; the contact is still pre-added
          // to the document's recipient list under the hood.
          hideRecipients
          onClose={() => setDocumentDialogOpen(false)}
          onSave={async (input) => {
            const res = await createDocumentAction(input);
            if (res.error) {
              onErrorToast(res.error);
              return;
            }
            setDocumentDialogOpen(false);
            onSuccessToast("מסמך נוצר בהצלחה", false);
            reload();
          }}
        />
      )}

      {/* Attach existing — shared search picker that drives all four
          entity types (task / process / meeting / signature). The
          `attachKind` state decides which list of records is shown
          and which server action runs when the user picks one. */}
      {attachKind && (
        <AttachExistingPicker
          kind={attachKind}
          tasks={liveTasks}
          opportunities={liveOpportunities}
          pipelines={pipelines}
          meetings={pickerMeetings ?? []}
          documents={pickerDocuments ?? []}
          loading={
            (attachKind === "meeting" && pickerMeetings === null) ||
            (attachKind === "signature" && pickerDocuments === null)
          }
          onClose={() => setAttachKind(null)}
          onCreate={
            attachKind === "process"
              ? () => {
                  if (pipelines.length === 0) {
                    onErrorToast(
                      "אין פרויקט מוגדר. יש להגדיר פרויקט במודול הפרויקטים תחילה",
                    );
                    return;
                  }
                  // Hand off to the same dialog the section CTA uses; it
                  // creates the project already linked to this contact.
                  setAttachKind(null);
                  setPipelineForDialog(pipelines[0]);
                  setPipelineDialogOpen(true);
                }
              : undefined
          }
          onPick={async (recordId) => {
            try {
              if (attachKind === "task") {
                const res = await updateTaskAction(recordId, {
                  linkedContactId: contact.id,
                  linkedEntityType: "contact",
                  linkedEntity: contact.company
                    ? `${contact.fullName} • ${contact.company}`
                    : contact.fullName,
                });
                if (res.error) {
                  onErrorToast(res.error);
                  return;
                }
                onSuccessToast("המשימה צורפה לאיש הקשר", false);
                refreshLiveTasks();
              } else if (attachKind === "process") {
                const res = await updatePipelineItemAction(recordId, {
                  contactId: contact.id,
                });
                if (res.error) {
                  onErrorToast(res.error);
                  return;
                }
                onSuccessToast("הפרויקט צורף לאיש הקשר", false);
                refreshLiveOpportunities();
              } else if (attachKind === "meeting") {
                const res = await updateCalendarEventAction(recordId, {
                  linkedEntity: contact.fullName,
                });
                if (res.error) {
                  onErrorToast(res.error);
                  return;
                }
                onSuccessToast("הפגישה צורפה לאיש הקשר", false);
              } else if (attachKind === "signature") {
                // Append this contact to the document's recipients
                // list without losing any existing recipients.
                const doc = (pickerDocuments ?? []).find(
                  (d) => d.id === recordId,
                );
                const existing = doc?.recipients ?? [];
                const alreadyIn = existing.some(
                  (r) => r.contactId === contact.id,
                );
                const nextRecipients = alreadyIn
                  ? existing
                  : [
                      ...existing,
                      {
                        contactId: contact.id,
                        name: contact.fullName,
                        email: contact.email,
                        phone: contact.phone,
                        company: contact.company,
                      },
                    ];
                const res = await updateDocumentAction(recordId, {
                  recipients: nextRecipients,
                });
                if (res.error) {
                  onErrorToast(res.error);
                  return;
                }
                onSuccessToast("המסמך צורף לאיש הקשר", false);
              }
              setAttachKind(null);
              reload();
              // Meetings / documents sections read their own lists — an
              // attach used to leave them stale until the drawer reopened.
              reloadLinked();
            } catch {
              onErrorToast("הצירוף נכשל");
            }
          }}
        />
      )}

      {/* 3.6 — Related-entity overlay drawers. Clicking a card inside
          any section opens the related entity's drawer on top of the
          contact drawer (z-index above the contact backdrop). Closing
          the overlay returns the user to the contact drawer with no
          page navigation. Each overlay is conditional on its own id
          state being non-null. */}

      {/* Task overlay — opens the full TASK DETAIL DRAWER (same right-
          edge slide-in drawer the Tasks Board uses for editing).
          Closes back to the contact drawer with no page navigation. */}
      {openChildTaskId &&
        (() => {
          const rich = liveTasks.find((x) => x.id === openChildTaskId);
          if (!rich) return null;
          return (
            <TaskDrawer
              // TaskDrawer re-uses the legacy `Contact = Task` alias
              // internally; passing a Task literal works at runtime.
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              contact={rich as any}
              linkableContacts={allContacts.length > 0 ? allContacts : [contact]}
              allTasks={liveTasks}
              pipelines={pipelines}
              opportunities={liveOpportunities}
              currentUser=""
              undoRef={undoRef}
              onSuccessToast={onSuccessToast}
              onErrorToast={onErrorToast}
              onClose={() => setOpenChildTaskId(null)}
              onDelete={() => {
                setOpenChildTaskId(null);
                refreshLiveTasks();
                reload();
              }}
              onSave={(patch) => {
                void updateTaskAction(
                  openChildTaskId,
                  patch as unknown as Partial<TaskInput>,
                ).then((res) => {
                  if (res.error) {
                    onErrorToast(res.error);
                    return;
                  }
                  refreshLiveTasks();
                  reload();
                });
              }}
            />
          );
        })()}

      {/* Pipeline-item overlay — full PipelineItemDrawer. Same chrome
          users see on the pipelines page, just opened on top of the
          contact drawer instead of the pipeline board. */}
      {openChildPipelineItemId &&
        (() => {
          const item = liveOpportunities.find(
            (x) => x.id === openChildPipelineItemId,
          );
          if (!item) return null;
          const pipeline = pipelines.find((p) => p.id === item.pipelineId);
          if (!pipeline) return null;
          return (
            <PipelineItemDrawer
              item={item}
              pipeline={pipeline}
              linkableContacts={
                allContacts.length > 0 ? allContacts : [contact]
              }
              currentUser=""
              onClose={() => setOpenChildPipelineItemId(null)}
              onUpdate={async (id, patch) => {
                const res = await updatePipelineItemAction(id, patch);
                if (res.error) {
                  onErrorToast(res.error);
                  return null;
                }
                refreshLiveOpportunities();
                reload();
                return res.data ?? null;
              }}
              onDelete={() => setOpenChildPipelineItemId(null)}
              onToast={(msg) => onSuccessToast(msg, false)}
              mentionOptions={mentionOptions}
            />
          );
        })()}

      {/* Document overlay — full DocumentDrawerPanel. */}
      {openChildDocumentId &&
        (() => {
          const doc = linkedDocuments.find((x) => x.id === openChildDocumentId);
          if (!doc) return null;
          return (
            <DocumentDrawerPanel
              document={doc}
              linkableContacts={
                allContacts.length > 0 ? allContacts : [contact]
              }
              currentUser=""
              onClose={() => setOpenChildDocumentId(null)}
              onUpdate={async (id, patch) => {
                const res = await updateDocumentAction(id, patch);
                if (res.error) {
                  onErrorToast(res.error);
                  return null;
                }
                // Refresh this contact's documents so the updated values
                // show in the parent contact drawer when the overlay closes.
                reloadLinked();
                return res.data ?? null;
              }}
              onDelete={() => setOpenChildDocumentId(null)}
              onToast={(msg) => onSuccessToast(msg, false)}
              onResetSignatures={async () => {
                // No-op here — signature reset belongs to the docs
                // page's full flow. The overlay opened from the
                // contact drawer can ignore this hook safely.
              }}
            />
          );
        })()}
    </div>
  );
}

/* =========================================================================
 * Attach-existing picker
 * -------------------------------------------------------------------------
 * One dialog that handles all four attach-existing entry points (task /
 * process / meeting / signature). The `kind` prop decides which list it
 * renders and how rows are labelled; the parent component owns the
 * actual server action and is called via `onPick` with the chosen
 * record's id.
 *
 * The dialog has a single search input + scrollable list. Items render
 * as title + subtitle rows; click a row to commit and close. Loading
 * states (e.g. meetings / documents still being fetched) show a small
 * helper message instead of an empty list.
 * ======================================================================= */
function AttachExistingPicker({
  kind,
  tasks,
  opportunities,
  pipelines,
  meetings,
  documents,
  onClose,
  onPick,
  onCreate,
  loading = false,
}: {
  kind: "task" | "process" | "meeting" | "signature";
  tasks: Task[];
  opportunities: import("@/lib/db/pipeline-types").PipelineItem[];
  /** Boards, so a project row can name the one it belongs to and resolve its
   *  stage key to the label configured there. */
  pipelines: import("@/lib/db/pipeline-types").Pipeline[];
  meetings: CalendarEvent[];
  documents: CrmDocument[];
  onClose: () => void;
  onPick: (recordId: string) => void | Promise<void>;
  /** Offered when the list is empty, so "nothing to attach" isn't a dead end. */
  onCreate?: () => void;
  /** The list is still loading — meetings / documents load when the picker
   *  opens, so say so instead of "nothing to attach". */
  loading?: boolean;
}) {
  const [query, setQuery] = React.useState("");

  // Map each kind to a flat list of {id, title, subtitle} so the
  // render code is type-agnostic. Lazy-loaded kinds (meetings /
  // signatures) show "טוען…" while the fetch is pending (`loading`).
  const rows: { id: string; title: string; subtitle?: string }[] = (() => {
    if (kind === "task") {
      return tasks.map((t) => ({
        id: t.id,
        title: t.title,
        subtitle: t.linkedEntity || undefined,
      }));
    }
    if (kind === "process") {
      // "board · stage" — the board so similarly-named projects on different
      // boards can be told apart, the stage LABEL rather than its raw key.
      return opportunities.map((p) => ({
        id: p.id,
        title: p.title,
        subtitle: projectPickerSubtitle(p, pipelines) || undefined,
      }));
    }
    if (kind === "meeting") {
      return meetings.map((m) => ({
        id: m.id,
        title: m.title || "פגישה ללא כותרת",
        subtitle: m.startsAt
          ? new Date(m.startsAt).toLocaleString("he-IL")
          : undefined,
      }));
    }
    return documents.map((d) => ({
      id: d.id,
      title: d.docNumber,
      subtitle: d.recipients?.map((r) => r.name).join(", ") || undefined,
    }));
  })();

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows.slice(0, 100);
    return rows
      .filter(
        (r) =>
          r.title.toLowerCase().includes(q) ||
          (r.subtitle && r.subtitle.toLowerCase().includes(q)),
      )
      .slice(0, 100);
  }, [rows, query]);

  const title =
    kind === "task"
      ? "צרף משימה קיימת"
      : kind === "process"
        ? "צרף פרויקט קיים"
        : kind === "meeting"
          ? "צרף פגישה קיימת"
          : "צרף מסמך קיים";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={onClose}
      className="dialog-anim-backdrop fixed inset-0 z-[100] flex items-center justify-center bg-black/40 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onMouseDown={(e) => e.stopPropagation()}
        className="dialog-anim-card flex max-h-[80vh] w-[460px] max-w-[92vw] flex-col overflow-hidden rounded-3xl bg-white shadow-[0_24px_60px_rgba(15,17,21,0.28)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-5 py-4">
          <h2 className="text-[16px] font-bold text-[var(--color-fg)]">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-8 w-8 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
          >
            <PickerCloseGlyph />
          </button>
        </div>
        <div className="border-b border-[var(--color-border-soft)] px-5 py-3">
          <input
            autoFocus
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="חפש לפי שם או פרט נוסף…"
            aria-label="חיפוש לפי שם או פרט נוסף"
            className="h-10 w-full rounded-xl bg-[var(--color-bg-soft)] px-3 text-right text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:ring-1 focus:ring-[var(--color-primary)]"
          />
        </div>
        <div className="scrollbar-modern min-h-0 flex-1 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="px-5 py-8 text-center">
              <p className="text-[13px] text-[var(--color-fg-subtle)]">
                {loading
                  ? "טוען…"
                  : rows.length === 0
                    ? "אין רשומות זמינות"
                    : "אין תוצאות לחיפוש"}
              </p>
              {/* Nothing to attach is a dead end otherwise — offer the way
                  out rather than making the user close this, navigate to the
                  projects module, create one, and come back. */}
              {onCreate && !loading && (
                <button
                  type="button"
                  onClick={onCreate}
                  className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-full border border-dashed border-[var(--color-primary)] px-4 text-[13px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-primary-bg)]"
                >
                  <span className="text-[15px] leading-none">+</span>
                  <span>יצירת פרויקט חדש</span>
                </button>
              )}
            </div>
          ) : (
            <ul>
              {filtered.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => void onPick(r.id)}
                    className="flex w-full items-start justify-between gap-3 border-b border-[var(--color-border-soft)] px-5 py-3 text-right transition-colors last:border-0 hover:bg-[var(--color-bg-soft)]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[14px] font-semibold text-[var(--color-fg)]">
                        {r.title}
                      </p>
                      {r.subtitle && (
                        <p className="mt-0.5 truncate text-[12px] text-[var(--color-fg-muted)]">
                          {r.subtitle}
                        </p>
                      )}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function PickerCloseGlyph() {
  return (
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
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

/** Inline delete confirm pill — cancel (left) + confirm (right), per Figma. */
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
        <span>אישור מחיקה</span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
        </svg>
      </button>
    </div>
  );
}

function EmptyDashedCta({
  label,
  onClick,
}: {
  label: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center justify-center gap-1 rounded-xl border border-dashed border-[var(--color-border)] py-4 text-[13px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:border-[var(--color-primary-soft)] hover:bg-[var(--color-primary-bg)]/30"
    >
      + {label}
    </button>
  );
}

function ChevronGlyph({ open }: { open: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      className={[
        "shrink-0 text-[var(--color-fg-muted)] transition-transform",
        open ? "rotate-180" : "",
      ].join(" ")}
      aria-hidden
    >
      <path d="m6 9 6 6 6-6" />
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

function GearGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
    </svg>
  );
}

function UnlinkGlyph() {
  // Trash glyph — universal "remove" affordance. The previous
  // "broken chain" SVG was being misread as "linked" rather than
  // "unlink"; a trash icon reads unambiguously as "remove from this
  // section". The underlying entity is NOT deleted by this action
  // (only the link to this contact is dropped), but the trash
  // visual is the most recognised pattern for "take this card out
  // of the list".
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}

/** Spec 8 — Open glyph for the attachment-row "פתח" action. */
function EyeTinyGlyph() {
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
      aria-hidden
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/** Spec 8 — Download glyph for the attachment-row "הורד" action. */
function DownloadTinyGlyph() {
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
      aria-hidden
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m7 10 5 5 5-5" />
      <path d="M12 15V3" />
    </svg>
  );
}

function PencilTinyGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function TrashTinyGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M3 6h18M8 6V4h8v2M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
    </svg>
  );
}

function CalGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
}

function FileTextGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
    </svg>
  );
}

function QuoteGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M12 11v6M9 14h6" />
    </svg>
  );
}

/** Link / chain-link glyph for the "Attach existing" affordance. */
function LinkChainGlyph() {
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
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

/** Document-with-pen icon for the "Digital signature" section. */
function SignatureGlyph() {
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
      aria-hidden
    >
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8" />
      <path d="M14 3v5h5" />
      <path d="M16.5 16.5 21 12l-2-2-4.5 4.5-.5 2.5z" />
    </svg>
  );
}

function PaperclipGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </svg>
  );
}

function DetailsGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 9h6M7 13h10M7 17h4" />
    </svg>
  );
}

function MapPinGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z" />
      <circle cx="12" cy="10" r="3" />
    </svg>
  );
}

function BankGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 21h18" />
      <path d="M3 10h18" />
      <path d="m12 3 9 5H3z" />
      <path d="M6 14v4M10 14v4M14 14v4M18 14v4" />
    </svg>
  );
}

function MegaphoneGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 11v3a2 2 0 0 0 2 2h2l5 4V5l-5 4H5a2 2 0 0 0-2 2z" />
      <path d="M16 8a4 4 0 0 1 0 8" />
    </svg>
  );
}

function UploadCloudGlyph() {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-[var(--color-fg-subtle)]" aria-hidden>
      <path d="M12 16V4m0 0 4 4m-4-4-4 4" />
      <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </svg>
  );
}

function ChatGlyph({ small = false }: { small?: boolean }) {
  const s = small ? 12 : 15;
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}

function ChevronToggleGlyph({ open }: { open: boolean }) {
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

function ClockGlyph() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}
