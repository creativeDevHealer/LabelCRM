"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import {
  DrawerResizeHandle,
  useDrawerResize,
} from "@/lib/use-drawer-resize";
import {
  SortableSection,
  useSectionOrder,
} from "@/lib/use-section-order";
import { BriefcaseIcon, CalendarIcon, LayersIcon, MailIcon } from "@/components/icons";
import { DatePicker } from "@/components/ui/DatePicker";
import { DatePickerField } from "@/components/ui/DatePickerField";
import {
  SkeletonActivityList,
  SkeletonDrawerBody,
  SkeletonEntityList,
} from "@/components/ui/Skeleton";
import type { Contact } from "@/lib/db/contact-types";
import {
  assignableMembers,
  type PersonOption,
  type TeamMember,
} from "@/lib/db/team-types";
import {
  type DynamicFieldDef,
  type DynamicFieldValue,
  type Pipeline,
  type PipelineItem,
  type PipelineItemActivity,
  type PipelineItemAttachment,
  type PipelineItemInput,
  type PipelineItemPriority,
  type PipelineStage,
  PIPELINE_PRIORITIES,
  PRIORITY_CONFIG,
  stageColor,
} from "@/lib/db/pipeline-types";
import {
  createItemActivityAction,
  deleteItemActivityAction,
  deleteItemAttachmentAction,
  getItemActivitiesAction,
  listItemAttachmentsAction,
  updateItemActivityAction,
  uploadItemAttachmentAction,
} from "@/app/dashboard/pipeline/actions";
import {
  ActivityComposer,
  type MentionOption,
} from "@/components/dashboard/ActivityComposer";
import { renderActivityBody } from "@/lib/render-mentions";
import {
  ALLOWED_ATTACHMENT_ACCEPT,
  downloadAttachmentAs,
  validateAttachmentFile,
} from "@/lib/allowed-attachments";
import { TaskFormDialog } from "@/components/dashboard/TasksView";
import { ContactDrawer } from "@/components/dashboard/ContactsView";
import { useContactCustomFields } from "@/lib/use-contact-custom-fields";
import { fmtDate as sharedFmtDate } from "@/lib/dashboard-utils";
import { lazyContacts } from "@/lib/crm-lazy-lists";
import { createTaskAction } from "@/app/dashboard/tasks/actions";
import {
  updateContactAction,
  deleteContactsAction,
} from "@/app/dashboard/contacts/actions";
import { uploadContactDocumentAction } from "@/app/dashboard/contacts/children-actions";
import type { TaskInput } from "@/lib/db/task-types";
import type { ContactInput } from "@/lib/db/contact-types";
import { deletedMessage } from "@/lib/recycle-bin/types";

type Props = {
  item: PipelineItem;
  pipeline: Pipeline;
  linkableContacts: Contact[];
  /** Assignable people for the "מטפל" field — team members, not customers. */
  teamMembers?: TeamMember[];
  currentUser: string;
  onClose: () => void;
  onUpdate: (
    id: string,
    patch: Partial<PipelineItemInput>,
  ) => Promise<PipelineItem | null>;
  onDelete: () => void;
  onToast: (msg: string) => void;
  /** @-mention options for the activity composer + body renderer. */
  mentionOptions?: MentionOption[];
};

/** Spec 8 §23 — the shared day rule (a timestamp shows its Israel day, not
 *  the UTC date its ISO string starts with), same as the tables. */
function fmtDate(iso: string | null): string {
  return sharedFmtDate(iso);
}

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

export function PipelineItemDrawer({
  item,
  pipeline,
  linkableContacts,
  teamMembers = [],
  currentUser,
  onClose,
  onUpdate,
  onDelete,
  onToast,
  mentionOptions = [],
}: Props) {
  // The two pickers below answer different questions: who the project is
  // *with* (a contact) and who is *working* it (a team member).
  const contactOptions = React.useMemo<PersonOption[]>(
    () =>
      linkableContacts.map((c) => ({
        id: c.id,
        fullName: c.fullName,
        subtitle: c.company,
        phone: c.phone,
        email: c.email,
      })),
    [linkableContacts],
  );
  const memberOptions = React.useMemo(
    () => assignableMembers(teamMembers),
    [teamMembers],
  );
  const [activities, setActivities] = React.useState<PipelineItemActivity[]>(
    [],
  );
  // True while the initial activities + attachments fetch is in flight.
  // Drives a `<SkeletonActivityList>` placeholder in the activity card
  // so users don't see an empty "no activities" state mid-load.
  const [initialDataLoading, setInitialDataLoading] = React.useState(true);
  // Ref to the activity list's scroll container so we can reset to top
  // after a new entry is added (the list is sorted newest-first).
  const activityListRef = React.useRef<HTMLDivElement | null>(null);
  // Activity & documentation collapsed by default. Expanding caps the
  // card at 60vh with internal scroll so the opportunity details above
  // remain reachable via the outer scroll.
  // Activity & history is open by default per the collapsible-sections
  // spec ("Default open: Main Details, Activity & History").
  const [actExpanded, setActExpanded] = React.useState(true);
  // On every fresh drawer open, jump the activity feed to the bottom
  // so the newest entry is visible immediately (feed is rendered
  // oldest → newest). Reset when the item changes so swapping the
  // open item re-runs the scroll.
  const didInitialActScrollRef = React.useRef(false);
  React.useEffect(() => {
    didInitialActScrollRef.current = false;
  }, [item.id]);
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
  const [attachments, setAttachments] = React.useState<PipelineItemAttachment[]>(
    [],
  );
  const [actErr, setActErr] = React.useState<string | null>(null);
  // "Create task" quick-action opens the shared TaskFormDialog (the same
  // modal Tasks Board / Contact drawer use). Pre-linked to this pipeline
  // item so the new task carries the right linked-entity context.
  const [taskDialogOpen, setTaskDialogOpen] = React.useState(false);
  // User-controlled drawer width (resets to default per open).
  const { width: drawerWidth, startResize } = useDrawerResize();
  // User-customisable section order (drag-and-drop). Persisted to
  // localStorage so the layout survives reload + reopen.
  const { order: sectionOrder, reorder: reorderSection } = useSectionOrder(
    "labelcrm-pipeline-drawer-section-order",
    ["main", "description", "fields", "attachments"],
  );
  // "Open linked contact" opens the contact's drawer as an OVERLAY on
  // top of this pipeline drawer, rather than navigating away from the
  // pipelines route. We resolve the contact from `linkableContacts` (the
  // full contact list passed in from PipelinesView). If the contact isn't
  // in scope locally (deleted, RLS hidden, etc.) we fall back to the
  // legacy navigation so the recipient at least lands on the right page.
  const [openLinkedContact, setOpenLinkedContact] =
    React.useState<Contact | null>(null);
  const contactUndoRef = React.useRef<(() => void) | null>(null);
  const goToLinkedContact = async () => {
    if (!item.contactId) {
      onToast("אין איש קשר מקושר לפריט זה");
      return;
    }
    const found = linkableContacts.find((c) => c.id === item.contactId);
    if (found) {
      setOpenLinkedContact(found);
      return;
    }
    // Not in the list this page was rendered with — it can be stale, or the
    // contact may have arrived since. Re-fetch before giving up (Spec 8 §21:
    // through the shared cache, so every picker gets the fresher list too).
    const fresh = (await lazyContacts.refresh()).find(
      (c) => c.id === item.contactId,
    );
    if (fresh) {
      setOpenLinkedContact(fresh);
      return;
    }
    // Deliberately does NOT navigate to /dashboard/contacts. If the contact
    // can't be read here it can't be read there either — the old fallback
    // threw away the user's place in the project and landed them on a page
    // that shows nothing.
    onToast("לא ניתן להציג את איש הקשר — ייתכן שנמחק או שאין לך הרשאה אליו");
  };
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
  const submitNewTask = async (input: TaskInput) => {
    setTaskDialogOpen(false);
    const r = await createTaskAction(input);
    if (r.error) {
      onToast(r.error);
      return;
    }
    onToast("המשימה נוצרה");
  };
  const [draft, setDraft] = React.useState("");
  const [actAt, setActAt] = React.useState(() => new Date().toISOString());
  const [editingActId, setEditingActId] = React.useState<string | null>(null);
  const [confirmDeleteActId, setConfirmDeleteActId] = React.useState<
    string | null
  >(null);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [titleDraft, setTitleDraft] = React.useState(item.title);
  const [descriptionDraft, setDescriptionDraft] = React.useState(
    item.description,
  );
  const [deadlineAnchor, setDeadlineAnchor] = React.useState<DOMRect | null>(
    null,
  );
  const [followUpAnchor, setFollowUpAnchor] = React.useState<DOMRect | null>(
    null,
  );
  const [reminderAnchor, setReminderAnchor] = React.useState<DOMRect | null>(
    null,
  );
  const deadlineBtnRef = React.useRef<HTMLButtonElement>(null);
  const followUpBtnRef = React.useRef<HTMLButtonElement>(null);
  const reminderBtnRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
     
    setTitleDraft(item.title);
    setDescriptionDraft(item.description);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  React.useEffect(() => {
    let live = true;
    setInitialDataLoading(true);
    Promise.all([
      getItemActivitiesAction(item.id),
      listItemAttachmentsAction(item.id),
    ]).then(([a, atts]) => {
      if (!live) return;
      setActivities(a);
      setAttachments(atts);
      setInitialDataLoading(false);
    });
    return () => {
      live = false;
    };
  }, [item.id]);

  const commitTitle = () => {
    const v = titleDraft.trim();
    if (v && v !== item.title) onUpdate(item.id, { title: v });
    else if (!v) setTitleDraft(item.title);
  };

  const commitDescription = () => {
    const v = descriptionDraft;
    if (v !== item.description) onUpdate(item.id, { description: v });
  };

  const addActivity = () => {
    const body = draft.trim();
    if (!body) return;
    if (editingActId) {
      void updateItemActivityAction(editingActId, {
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
    void createItemActivityAction(item.id, body, actAt).then((r) => {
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
    const res = await deleteItemActivityAction(id);
    if (res.error) onToast(res.error);
  };

  const uploadAttachment = async (file: File) => {
    // Spec 8 — enforce the allowed types post-pick. The `accept=`
    // attribute on the input is only a UI hint; drag-and-drop or
    // misconfigured browsers can still hand us non-spec files.
    const reject = validateAttachmentFile(file);
    if (reject) {
      onToast(reject);
      return;
    }
    const fd = new FormData();
    fd.append("file", file);
    const res = await uploadItemAttachmentAction(item.id, fd);
    if (res.error || !res.data) {
      onToast(res.error ?? "העלאה נכשלה");
      return;
    }
    setAttachments((p) => [res.data!, ...p]);
  };

  const attachFiles = (files: FileList) => {
    for (const f of Array.from(files)) void uploadAttachment(f);
  };

  const removeAttachment = async (id: string) => {
    setAttachments((p) => p.filter((a) => a.id !== id));
    const res = await deleteItemAttachmentAction(id);
    if (res.error) onToast(res.error);
  };

  const setCustom = (key: string, value: DynamicFieldValue) => {
    const next = { ...(item.customFields ?? {}), [key]: value };
    onUpdate(item.id, { customFields: next });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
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
        {/* Header */}
        <div className="shrink-0 bg-white px-5 pb-4 pt-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[var(--color-primary)] text-white">
                <BriefcaseIcon size={20} />
              </span>
              <div className="min-w-0 flex-1 text-right">
                <input
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={commitTitle}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      e.currentTarget.blur();
                    } else if (e.key === "Escape") {
                      setTitleDraft(item.title);
                      e.currentTarget.blur();
                    }
                  }}
                  className="w-full truncate border-0 bg-transparent p-0 text-[19px] font-bold text-[var(--color-fg)] outline-none focus:ring-0"
                  aria-label="שם פרויקט"
                />
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--color-fg-muted)]">
                  {/* Spec 5.3 — the separate StatusCell was removed.
                      The kanban stage is the only status concept. */}
                  <StageCell
                    stages={pipeline.stages}
                    value={item.stageKey}
                    onChange={(s) => onUpdate(item.id, { stageKey: s })}
                  />
                  <span className="text-[var(--color-fg-subtle)]">|</span>
                  <span className="text-[11px]">ID-{item.id.slice(0, 4)}</span>
                  <span className="text-[var(--color-fg-subtle)]">|</span>
                  <span className="text-[11px]">
                    נוצרה {fmtDate(item.createdAt)}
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
                aria-label="מחק פרויקט"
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
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>
        </div>

        {/* Body — single internal scroll container (spec). `@container`
            lets the form grids inside respond to the drawer's own width
            (drag-resize), not the viewport. */}
        <div className="scrollbar-modern @container flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Whole-body skeleton while activities + attachments
              fetch on drawer open. Covers quick action row, section
              cards, and activity card — no real content shows
              mixed with skeleton. The loaded branch is wrapped in a
              `space-y-4` div so its children get the same vertical
              spacing the parent would have given them directly. */}
          {initialDataLoading && (
            <SkeletonDrawerBody
              sections={4}
              quickActions={3}
              withHeader={false}
            />
          )}
          <div className={initialDataLoading ? "hidden" : "space-y-4"}>
          {/* Quick actions — moved out of the header into the body
              so they're covered by the open-time skeleton, matching
              the Contact / Document / Task drawers. */}
          <div className="grid grid-cols-3 gap-3">
            <QuickActionButton
              icon={<PersonPlusGlyph />}
              label="גש לאיש קשר"
              onClick={() => void goToLinkedContact()}
            />
            <QuickActionButton
              icon={<TaskCheckGlyph />}
              label="צור משימה"
              onClick={() => setTaskDialogOpen(true)}
            />
            <QuickActionButton
              icon={<CalendarIcon size={18} />}
              label="תיאום פגישה"
              onClick={() => onToast("תיאום פגישה")}
            />
          </div>
          {/* Date-picker popups for deadline / follow-up / reminder.
              They're position:absolute anchors triggered by buttons
              inside the Main details section. Rendered up here, before
              the reorderable section list, so their DOM position is
              stable regardless of how the user has shuffled the
              sections. */}
          {deadlineAnchor && (
            <DatePicker
              value={(item.deadline ?? "").split("T")[0] || null}
              time={((item.deadline ?? "").split("T")[1] ?? "09:00").slice(0, 5)}
              initialWithTime={(item.deadline ?? "").includes("T")}
              anchorRect={deadlineAnchor}
              onChange={(d, t) => {
                if (d === null) onUpdate(item.id, { deadline: null });
                else onUpdate(item.id, { deadline: t ? `${d}T${t}` : d });
              }}
              onClose={() => setDeadlineAnchor(null)}
            />
          )}
          {followUpAnchor && (
            <DatePicker
              value={(item.followUpAt ?? "").split("T")[0] || null}
              time={((item.followUpAt ?? "").split("T")[1] ?? "09:00").slice(0, 5)}
              initialWithTime={(item.followUpAt ?? "").includes("T")}
              anchorRect={followUpAnchor}
              onChange={(d, t) => {
                if (d === null) onUpdate(item.id, { followUpAt: null });
                else onUpdate(item.id, { followUpAt: t ? `${d}T${t}` : d });
              }}
              onClose={() => setFollowUpAnchor(null)}
            />
          )}
          {reminderAnchor && (
            <DatePicker
              value={(item.reminderAt ?? "").split("T")[0] || null}
              time={((item.reminderAt ?? "").split("T")[1] ?? "09:00").slice(0, 5)}
              initialWithTime={(item.reminderAt ?? "").includes("T")}
              anchorRect={reminderAnchor}
              onChange={(d, t) => {
                if (d === null) onUpdate(item.id, { reminderAt: null });
                else onUpdate(item.id, { reminderAt: t ? `${d}T${t}` : d });
              }}
              onClose={() => setReminderAnchor(null)}
            />
          )}

          {/* Reorderable sections — each section's JSX lives in the
              map below; the actual render order is driven by
              `sectionOrder`, persisted across reloads via localStorage.
              `SortableSection` adds drag-and-drop affordances around
              each entry: drag a header onto another section to swap. */}
          {(() => {
            const sectionContent: Record<string, React.ReactNode> = {
              main: (
                <CollapsibleCard
                  title="פרטים עיקריים"
                  icon={<LayersIcon size={16} />}
                  defaultOpen
                >
            <div className="grid grid-cols-1 gap-x-8 gap-y-5 @[560px]:grid-cols-2">
              <DrawerMeta label="קשר ל" icon={<LinkGlyph />}>
                <PersonQuickPicker
                  people={contactOptions}
                  current={
                    contactOptions.find((c) => c.id === item.contactId) ?? null
                  }
                  searchPlaceholder="חיפוש איש קשר…"
                  emptyText="אין אנשי קשר"
                  onPick={(c) =>
                    onUpdate(item.id, {
                      contactId: c.id,
                      contactName: c.fullName,
                      contactPhone: c.phone,
                      contactEmail: c.email,
                    })
                  }
                  onClear={() =>
                    onUpdate(item.id, {
                      contactId: null,
                      contactName: "",
                      contactPhone: "",
                      contactEmail: "",
                    })
                  }
                />
              </DrawerMeta>

              <ContactQuickActions
                phone={item.contactPhone}
                email={item.contactEmail}
              />

              <DrawerMeta label="מקור" icon={<SourceGlyph />}>
                <input
                  defaultValue={item.source}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v !== item.source) onUpdate(item.id, { source: v });
                  }}
                  placeholder="—"
                  className="w-full bg-transparent text-right text-[14px] font-medium text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)]"
                />
              </DrawerMeta>

              <DrawerMeta label="מטפל" icon={<PersonGlyph />}>
                <PersonQuickPicker
                  people={memberOptions}
                  // Items assigned before this field moved from contacts to
                  // team members hold a contact id that matches no member.
                  // Fall back to the stored name so the drawer still shows who
                  // is on it instead of appearing unassigned.
                  current={
                    memberOptions.find((m) => m.id === item.assigneeId) ??
                    (item.assignee
                      ? {
                          id: item.assigneeId ?? item.assignee,
                          fullName: item.assignee,
                          subtitle: "",
                          phone: "",
                          email: "",
                        }
                      : null)
                  }
                  searchPlaceholder="חיפוש איש צוות…"
                  emptyText="אין אנשי צוות פעילים"
                  onPick={(c) =>
                    onUpdate(item.id, {
                      assigneeId: c.id,
                      assignee: c.fullName,
                    })
                  }
                  onClear={() =>
                    onUpdate(item.id, {
                      assigneeId: null,
                      assignee: "",
                    })
                  }
                />
              </DrawerMeta>

              <DrawerMeta label="דחיפות" icon={<AlertGlyph />}>
                <PriorityCell
                  priority={item.priority}
                  onChange={(p) => onUpdate(item.id, { priority: p })}
                />
              </DrawerMeta>

              <DrawerMeta label="סה״כ שווי" icon={<MoneyGlyph />}>
                <input
                  type="number"
                  defaultValue={item.valueAmount ?? ""}
                  onBlur={(e) => {
                    const raw = e.target.value.trim();
                    const next = raw ? Number(raw) : null;
                    if (next !== item.valueAmount)
                      onUpdate(item.id, { valueAmount: next });
                  }}
                  placeholder="—"
                  className="w-full bg-transparent text-right text-[14px] font-bold tabular-nums text-[#027A48] outline-none placeholder:text-[var(--color-fg-subtle)]"
                />
              </DrawerMeta>

              <DrawerMeta label="תאריך לביצוע" icon={<ClockGlyph />}>
                <button
                  ref={deadlineBtnRef}
                  type="button"
                  onClick={() =>
                    setDeadlineAnchor(
                      deadlineBtnRef.current?.getBoundingClientRect() ?? null,
                    )
                  }
                  className={
                    item.deadline
                      ? "font-bold text-[var(--color-fg)] hover:underline"
                      : "font-medium text-[var(--color-fg-subtle)] hover:underline"
                  }
                >
                  {item.deadline ? fmtDateWithTime(item.deadline) : "—"}
                </button>
              </DrawerMeta>

              <DrawerMeta label="תאריך פולו-אפ" icon={<ClockGlyph />}>
                <button
                  ref={followUpBtnRef}
                  type="button"
                  onClick={() =>
                    setFollowUpAnchor(
                      followUpBtnRef.current?.getBoundingClientRect() ?? null,
                    )
                  }
                  className={
                    item.followUpAt
                      ? "font-bold text-[var(--color-fg)] hover:underline"
                      : "font-medium text-[var(--color-fg-subtle)] hover:underline"
                  }
                >
                  {item.followUpAt ? fmtDateWithTime(item.followUpAt) : "—"}
                </button>
              </DrawerMeta>

              <DrawerMeta label="תזכורת" icon={<BellGlyph />}>
                <button
                  ref={reminderBtnRef}
                  type="button"
                  onClick={() =>
                    setReminderAnchor(
                      reminderBtnRef.current?.getBoundingClientRect() ?? null,
                    )
                  }
                  className={
                    item.reminderAt
                      ? "font-bold text-[var(--color-fg)] hover:underline"
                      : "font-medium text-[var(--color-fg-subtle)] hover:underline"
                  }
                >
                  {item.reminderAt ? fmtDateWithTime(item.reminderAt) : "—"}
                </button>
              </DrawerMeta>
            </div>

            {/* System meta (read-only). Stage / status pills are already
                shown at the top of the drawer header, so this block lists
                only the audit timestamps + author and intentionally omits
                technical IDs (item.id, createdBy UUID) to keep the surface
                user-facing. */}
            <div className="mt-4 grid grid-cols-1 gap-x-8 gap-y-2 border-t border-[var(--color-border-soft)] pt-3 text-[11px] text-[var(--color-fg-muted)] @[420px]:grid-cols-2">
              <span>נוצר על ידי: {currentUser || "—"}</span>
              <span>נוצר: {fmtDateTime(item.createdAt)}</span>
              <span>
                שינוי שלב אחרון: {fmtDateTime(item.lastStageChangeAt)}
              </span>
              {/* Spec 5.3 — the separate "שינוי סטטוס אחרון" line was
                  removed. Stage change IS the status change now. */}
            </div>
                </CollapsibleCard>
              ),
              description: (
                <CollapsibleCard title="תיאור" icon={<DescriptionGlyph />}>
                  <textarea
                    value={descriptionDraft}
                    onChange={(e) => setDescriptionDraft(e.target.value)}
                    onBlur={commitDescription}
                    placeholder="הוסף תיאור או הקשר…"
                    rows={3}
                    className="w-full resize-y rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-2 text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
                  />
                </CollapsibleCard>
              ),
              ...(pipeline.fieldDefs.length > 0
                ? {
                    fields: (
                      <CollapsibleCard
                        title="שדות מותאמים"
                        icon={<LayersIcon size={16} />}
                      >
                        <div className="grid grid-cols-1 gap-x-8 gap-y-4 @[560px]:grid-cols-2">
                {pipeline.fieldDefs.map((f) => (
                  <DynamicFieldEditor
                    key={f.key}
                    field={f}
                    value={item.customFields?.[f.key] ?? null}
                    onChange={(v) => setCustom(f.key, v)}
                  />
                ))}
              </div>
                      </CollapsibleCard>
                    ),
                  }
                : {}),
              attachments: (
                <CollapsibleCard
                  title="קבצים מצורפים"
                  icon={<PaperclipGlyph />}
                  badge={attachments.length || undefined}
                >
            {/* Attach button row — title already lives in the
                CollapsibleCard header, so we only render the attach
                affordance here, right-aligned. */}
            <div className="mb-3 flex items-center justify-start">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--color-bg-soft)] px-3 py-1.5 text-[12px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-border-soft)]">
                <PaperclipGlyph />
                <span>צרף קובץ</span>
                <input
                  type="file"
                  multiple
                  accept={ALLOWED_ATTACHMENT_ACCEPT}
                  onChange={(e) => {
                    if (e.target.files) attachFiles(e.target.files);
                    e.target.value = "";
                  }}
                  className="hidden"
                />
              </label>
            </div>
            {initialDataLoading ? (
              /* Skeleton placeholder while attachments fetch on open
                 — prevents an empty "no files" flash. */
              <SkeletonEntityList rows={2} className="py-1" />
            ) : attachments.length === 0 ? (
              <p className="py-2 text-center text-[12px] text-[var(--color-fg-subtle)]">
                אין קבצים מצורפים
              </p>
            ) : (
              <ul className="space-y-2">
                {attachments.map((a) => (
                  <li
                    key={a.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-2"
                  >
                    {/* Spec 8 — Open is the primary affordance (whole
                        filename is clickable). Opens in a new tab so
                        the drawer stays put. */}
                    <a
                      href={a.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-w-0 flex-1 items-center gap-2 text-[13px] text-[var(--color-fg)] hover:underline"
                    >
                      <PaperclipGlyph />
                      <span className="truncate">{a.name}</span>
                    </a>
                    <div className="flex shrink-0 items-center gap-1">
                      {/* Spec 8 — Download action. Forces a save-as
                          rather than relying on the browser's default
                          open-inline behavior for PDFs / images, and
                          saves under the original name (the storage
                          key is an internal ASCII id). */}
                      <button
                        type="button"
                        onClick={() =>
                          void downloadAttachmentAs(a.url, a.name)
                        }
                        aria-label={`הורד ${a.name}`}
                        title="הורד"
                        className="grid h-7 w-7 place-items-center rounded-full text-[var(--color-fg-subtle)] hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
                      >
                        <DownloadTinyGlyph />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeAttachment(a.id)}
                        aria-label="הסר"
                        className="grid h-7 w-7 place-items-center rounded-full text-[var(--color-fg-subtle)] hover:bg-[#FFE0E2] hover:text-[#FF2056]"
                      >
                        <TrashTinyGlyph />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
                </CollapsibleCard>
              ),
            };
            return sectionOrder.map((key) => {
              const node = sectionContent[key];
              if (!node) return null;
              return (
                <SortableSection
                  key={key}
                  sectionKey={key}
                  onReorder={reorderSection}
                >
                  {node}
                </SortableSection>
              );
            });
          })()}

          {/* Collapsible activity & documentation. Open by default per the
              spec. When expanded the card caps at 60vh and scrolls
              internally. */}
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
                  {activities.length > 0 && (
                    <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[var(--color-bg-soft)] px-1.5 text-[11px] font-bold text-[var(--color-fg-muted)]">
                      {activities.length}
                    </span>
                  )}
                </span>
              </span>
              <PipelineActivityChevronGlyph open={actExpanded} />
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
              {initialDataLoading ? (
                /* Skeleton placeholder while the activities fetch runs.
                   Prevents the brief "no activities yet" flash before
                   data arrives. */
                <SkeletonActivityList rows={3} className="pb-2" />
              ) : activities.length === 0 ? (
                <p className="pb-4 text-center text-[13px] text-[var(--color-fg-subtle)]">
                  אין תיעוד עדיין
                </p>
              ) : (
                <div className="relative space-y-4">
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
                          <p className="mt-2.5 whitespace-pre-wrap text-right text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
                            {renderActivityBody(a.body, mentionOptions, {
                              // Open clicked contact mentions as overlay
                              // on top of this drawer instead of routing
                              // away from the pipelines page.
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
                              <InlineDeleteConfirm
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

      {/* Shared task-creation modal (same one used by Tasks Board and
          Contact drawer). Pre-linked to this pipeline item via the
          linked-entity defaults so the new task carries the right
          context. `linkableContacts` is threaded from the parent so the
          form's recipient-picker can complete real contacts. */}
      {taskDialogOpen && (
        <TaskFormDialog
          linkableContacts={linkableContacts}
          defaults={{
            linkedEntity: `${pipeline.name} • ${item.title}`,
            linkedEntityType: "pipeline",
          }}
          onClose={() => setTaskDialogOpen(false)}
          onSave={submitNewTask}
        />
      )}

      {/* Linked-contact drawer — same full ContactDrawer used by the
          Contacts view, mounted here as an OVERLAY so opening a contact
          doesn't navigate away from the pipelines page. Falls back to
          navigation when the contact isn't in linkableContacts (handled
          in goToLinkedContact above). */}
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

/**
 * Local card-style section with a collapse/expand header. Used for the
 * drawer's "Main Details", "Description", "Custom Fields", and
 * "Attachments" panels so each one can be toggled independently. The
 * chrome matches the Contact drawer's `DrawerSection` so every entity
 * drawer in the app reads as one system: soft lavender icon tile on
 * the visual right (RTL start), bold title in the middle, simple
 * chevron on the visual left.
 *
 * `alwaysOpen` hides the chevron and pins the section open — used by
 * sections the spec says must stay visible.
 */
function CollapsibleCard({
  title,
  icon,
  badge,
  defaultOpen = false,
  alwaysOpen = false,
  children,
}: {
  title: string;
  /** Icon rendered inside the lavender tile on the RTL start. A
   *  default placeholder is used if none is provided so the section
   *  still has consistent visual rhythm. */
  icon?: React.ReactNode;
  badge?: number;
  defaultOpen?: boolean;
  alwaysOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(alwaysOpen || defaultOpen);
  const isOpen = alwaysOpen || open;
  return (
    <section className="rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_1px_2px_rgba(15,17,21,0.04)]">
      <div
        role={alwaysOpen ? undefined : "button"}
        tabIndex={alwaysOpen ? undefined : 0}
        aria-expanded={alwaysOpen ? undefined : isOpen}
        onClick={alwaysOpen ? undefined : () => setOpen((o) => !o)}
        onKeyDown={
          alwaysOpen
            ? undefined
            : (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setOpen((o) => !o);
                }
              }
        }
        className={[
          "flex w-full select-none items-center justify-between gap-3 px-4 py-3.5 transition-colors",
          alwaysOpen ? "" : "cursor-pointer hover:bg-[var(--color-bg-soft)]",
        ].join(" ")}
      >
        <div className="flex min-w-0 items-center gap-2.5 text-right">
          <span
            aria-hidden="true"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
          >
            {icon ?? <LayersIcon size={16} />}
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
        {!alwaysOpen && (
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
              isOpen ? "" : "rotate-180",
            ].join(" ")}
          >
            <path d="m6 15 6-6 6 6" />
          </svg>
        )}
      </div>
      {isOpen && (
        <div className="border-t border-[var(--color-border-soft)] p-4">
          {children}
        </div>
      )}
    </section>
  );
}

function DrawerMeta({
  label,
  icon,
  children,
}: {
  label: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-[#8E9AAF]">
        {icon && <span className="text-[#B8C4D4]">{icon}</span>}
        {label}
      </div>
      <div className="text-right text-[14px]">{children}</div>
    </div>
  );
}

function QuickActionButton({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-center gap-2 rounded-2xl border border-[var(--color-border-soft)] bg-white py-4 transition-colors hover:bg-[var(--color-bg-soft)]"
    >
      <span className="grid h-9 w-9 place-items-center rounded-full bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]">
        {icon}
      </span>
      <span className="text-[12px] font-medium text-[var(--color-fg)]">
        {label}
      </span>
    </button>
  );
}

function StageCell({
  stages,
  value,
  onChange,
}: {
  stages: PipelineStage[];
  value: string;
  onChange: (key: string) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState({ top: 0, left: 0 });
  const stage = stages.find((s) => s.key === value) ?? stages[0];

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setCoords({ top: rect.bottom + 6, left: rect.left });
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !menuRef.current?.contains(t)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!stage) return null;
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? setOpen(false) : openMenu())}
        className="cursor-pointer"
      >
        <span
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-[11px] font-semibold"
          style={{
            backgroundColor: stageColor(stage) + "33",
            color: "#0F1115",
          }}
        >
          {stage.label}
          <Caret />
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
            {stages.map((s) => (
              <button
                key={s.key}
                type="button"
                role="menuitem"
                onClick={() => {
                  onChange(s.key);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span>{s.label}</span>
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: stageColor(s) }}
                />
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

// Spec 5.3 — `StatusCell` was the dropdown for the legacy second
// status. Removed along with the standalone status system.

function Caret() {
  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function PriorityCell({
  priority,
  onChange,
}: {
  priority: PipelineItemPriority;
  onChange: (p: PipelineItemPriority) => void;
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
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !menuRef.current?.contains(t)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const cfg = PRIORITY_CONFIG[priority];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? setOpen(false) : openMenu())}
      >
        <span
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold"
          style={{ backgroundColor: cfg.bg, color: cfg.fg }}
        >
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: cfg.dot }}
          />
          {priority}
        </span>
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            dir="rtl"
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-[90] w-[180px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            {PIPELINE_PRIORITIES.map((p) => (
              <button
                key={p}
                type="button"
                role="menuitem"
                onClick={() => {
                  onChange(p);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span>{p}</span>
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: PRIORITY_CONFIG[p].dot }}
                />
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

function PersonQuickPicker({
  people,
  current,
  searchPlaceholder,
  emptyText,
  onPick,
  onClear,
}: {
  people: PersonOption[];
  current: PersonOption | null;
  searchPlaceholder: string;
  emptyText: string;
  onPick: (p: PersonOption) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const wrapRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [open]);

  const filtered = people
    .filter((c) => {
      if (current && c.id === current.id) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.subtitle.toLowerCase().includes(q) ||
        c.phone.includes(q) ||
        c.email.toLowerCase().includes(q)
      );
    })
    .slice(0, 30);

  return (
    <div ref={wrapRef} className="relative">
      {current ? (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border-soft)] bg-white py-1 pl-2 pr-1 text-[12px] font-medium text-[var(--color-fg)]">
          <span className="grid h-5 w-5 place-items-center rounded-full bg-[#9DD9B8] text-[10px] font-bold text-white">
            {current.fullName.trim().slice(0, 2)}
          </span>
          <span>{current.fullName}</span>
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="ערוך"
            className="grid h-4 w-4 place-items-center rounded-full text-[var(--color-fg-subtle)] hover:text-[var(--color-fg)]"
          >
            <PencilTinyGlyph />
          </button>
          <button
            type="button"
            onClick={onClear}
            aria-label="הסר"
            className="grid h-4 w-4 place-items-center rounded-full text-[var(--color-fg-subtle)] hover:text-[#FF2056]"
          >
            <TrashTinyGlyph />
          </button>
        </span>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-[var(--color-primary)] bg-white px-3 py-1 text-[12px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-primary-bg)]"
        >
          <span className="text-[14px] leading-none">+</span>
          <span>הוספה</span>
        </button>
      )}
      {open && (
        <div className="absolute inset-x-0 top-full z-10 mt-2 max-h-[260px] overflow-y-auto rounded-xl border border-[var(--color-border)] bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)]">
          <input
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={searchPlaceholder}
            className="block w-full border-b border-[var(--color-border-soft)] bg-white px-3 py-2 text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)]"
          />
          {filtered.length === 0 && (
            <p className="px-3 py-4 text-center text-[12px] text-[var(--color-fg-muted)]">
              {search.trim() ? "אין תוצאות" : emptyText}
            </p>
          )}
          {filtered.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => {
                onPick(c);
                setOpen(false);
                setSearch("");
              }}
              className="block w-full px-3 py-2 text-right text-[13px] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              <div className="font-semibold text-[var(--color-fg)]">
                {c.fullName}
              </div>
              <ContactMetaLines phone={c.phone} email={c.email} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Two-line secondary text for contact-picker rows: phone on top, email below.
 * Each line is `dir="ltr"` so digits and addresses read left-to-right inside
 * the otherwise-RTL row, and each line is independently dropped when empty so
 * a contact with only one piece of info collapses cleanly. Used by every
 * contact dropdown in the pipeline / document / task flows.
 */
function ContactMetaLines({
  phone,
  email,
}: {
  phone: string;
  email: string;
}) {
  if (!phone && !email) return null;
  return (
    <div className="space-y-0.5 text-[11px] text-[var(--color-fg-muted)]">
      {phone && (
        <div dir="ltr" className="truncate text-right">
          {phone}
        </div>
      )}
      {email && (
        <div dir="ltr" className="truncate text-right">
          {email}
        </div>
      )}
    </div>
  );
}

/* =========================================================================
 * Linked-contact quick communication actions (WhatsApp / Phone / Email).
 * Rendered next to the קשר ל pill — mirrors the action row in the contact
 * drawer header. Disabled buttons gray out when the underlying value is
 * missing on the linked contact (or no contact is linked at all).
 * ======================================================================= */
function ContactQuickActions({
  phone,
  email,
}: {
  phone: string;
  email: string;
}) {
  const cleanPhone = phone.replace(/[^\d+]/g, "");
  const waHref = cleanPhone ? `https://wa.me/${cleanPhone.replace(/^\+/, "")}` : null;
  const telHref = cleanPhone ? `tel:${cleanPhone}` : null;
  const mailHref = email ? `mailto:${email}` : null;

  const baseCls =
    "relative grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[var(--color-border-soft)] bg-white text-[var(--color-fg)] transition-colors";
  const disabledCls = "cursor-not-allowed opacity-40";
  const enabledCls = "hover:bg-[var(--color-bg-soft)]";

  // Reversed from the previous (WhatsApp → Email → Phone) order so that in
  // the RTL row the visual sequence now goes WhatsApp (rightmost / start) →
  // Email (middle) → Phone (leftmost / end). Tooltips on Email and Phone use
  // group-hover so a floating pill — styled to match the contact drawer —
  // appears above the icon while the cursor is on it.
  return (
    <div className="flex items-center justify-end gap-2">
      <a
        href={telHref ?? "#"}
        aria-label="טלפון"
        aria-disabled={!telHref}
        onClick={(e) => {
          if (!telHref) e.preventDefault();
        }}
        className={`group ${baseCls} ${telHref ? enabledCls : disabledCls}`}
      >
        <PhoneActionGlyph />
        {telHref && (
          <ContactActionTooltip
            label={cleanPhone}
            icon={<PhoneActionGlyph />}
          />
        )}
      </a>
      <a
        href={mailHref ?? "#"}
        aria-label="מייל"
        aria-disabled={!mailHref}
        onClick={(e) => {
          if (!mailHref) e.preventDefault();
        }}
        className={`group ${baseCls} ${mailHref ? enabledCls : disabledCls}`}
      >
        <MailIcon size={16} />
        {mailHref && (
          <ContactActionTooltip label={email} icon={<MailIcon size={14} />} />
        )}
      </a>
      <a
        href={waHref ?? "#"}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="וואטסאפ"
        aria-disabled={!waHref}
        onClick={(e) => {
          if (!waHref) e.preventDefault();
        }}
        className={`${baseCls} ${waHref ? enabledCls : disabledCls}`}
        title={cleanPhone || ""}
      >
        <WhatsappMark />
      </a>
    </div>
  );
}

function ContactActionTooltip({
  label,
  icon,
}: {
  label: string;
  icon: React.ReactNode;
}) {
  return (
    <span
      role="tooltip"
      className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 hidden -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-3 py-1.5 text-[13px] font-medium text-[var(--color-fg)] shadow-[0_8px_20px_rgba(15,17,21,0.12)] group-hover:flex"
    >
      <span>{label}</span>
      <span className="text-[var(--color-primary-strong)]">{icon}</span>
    </span>
  );
}

function WhatsappMark() {
  return (
    <svg width="17" height="17" viewBox="0 0 32 32" aria-hidden="true">
      <path
        fill="#25D366"
        d="M16.04 4C9.42 4 4.04 9.38 4.04 16c0 2.11.55 4.1 1.52 5.83L4 28l6.33-1.52A11.93 11.93 0 0 0 16.04 28c6.62 0 12-5.38 12-12s-5.38-12-12-12z"
      />
      <path
        fill="#fff"
        d="M22.2 19.13c-.3-.15-1.77-.87-2.04-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51l-.57-.01c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.22 3.08.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.7.63.71.23 1.36.2 1.87.12.57-.08 1.77-.72 2.02-1.42.25-.7.25-1.3.17-1.42-.07-.12-.27-.2-.57-.35z"
      />
    </svg>
  );
}

function PhoneActionGlyph() {
  return (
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
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />
    </svg>
  );
}

/* =========================================================================
 * Dynamic field editor — one entry per defined custom field
 * ======================================================================= */
function DynamicFieldEditor({
  field,
  value,
  onChange,
}: {
  field: DynamicFieldDef;
  value: DynamicFieldValue;
  onChange: (v: DynamicFieldValue) => void;
}) {
  const inputCls =
    "h-10 w-full rounded-lg border border-[var(--color-border-soft)] bg-white px-3 text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]";

  return (
    <div>
      <div className="mb-1 text-[12px] font-semibold text-[#8E9AAF]">
        {field.label}
      </div>
      {field.type === "text" && (
        <input
          type="text"
          defaultValue={typeof value === "string" ? value : ""}
          onBlur={(e) => onChange(e.target.value.trim() || null)}
          className={inputCls}
        />
      )}
      {field.type === "number" && (
        <input
          type="number"
          defaultValue={typeof value === "number" ? value : ""}
          onBlur={(e) => {
            const v = e.target.value.trim();
            onChange(v ? Number(v) : null);
          }}
          className={inputCls}
        />
      )}
      {field.type === "currency" && (
        <input
          type="number"
          defaultValue={typeof value === "number" ? value : ""}
          onBlur={(e) => {
            const v = e.target.value.trim();
            onChange(v ? Number(v) : null);
          }}
          placeholder="₪"
          className={`${inputCls} tabular-nums`}
        />
      )}
      {field.type === "date" && (
        <DatePickerField
          value={typeof value === "string" ? value : null}
          onChange={(iso) => onChange(iso)}
          placeholder="בחר תאריך"
        />
      )}
      {field.type === "dropdown" && (
        <select
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value || null)}
          className={inputCls}
        >
          <option value="">—</option>
          {(field.options ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      )}
      {field.type === "multi" && (
        <MultiSelect
          options={field.options ?? []}
          value={Array.isArray(value) ? value : []}
          onChange={(v) => onChange(v.length ? v : null)}
        />
      )}
      {(field.type === "checkbox" || field.type === "boolean") && (
        <label className="inline-flex items-center gap-2 text-[13px] text-[var(--color-fg)]">
          <input
            type="checkbox"
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
            className="h-4 w-4 rounded border-[var(--color-border)]"
          />
          <span>{value === true ? "כן" : "לא"}</span>
        </label>
      )}
    </div>
  );
}

function MultiSelect({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const toggle = (o: string) =>
    value.includes(o) ? onChange(value.filter((x) => x !== o)) : onChange([...value, o]);
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.length === 0 && (
        <span className="text-[12px] text-[var(--color-fg-subtle)]">
          אין אפשרויות
        </span>
      )}
      {options.map((o) => {
        const active = value.includes(o);
        return (
          <button
            key={o}
            type="button"
            onClick={() => toggle(o)}
            className={[
              "rounded-full px-3 py-1 text-[12px] font-medium transition-colors",
              active
                ? "bg-[var(--color-fg)] text-white"
                : "bg-[var(--color-bg-soft)] text-[var(--color-fg)] hover:bg-[var(--color-border-soft)]",
            ].join(" ")}
          >
            {o}
          </button>
        );
      })}
    </div>
  );
}

function InlineDeleteConfirm({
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

/* ---------- Glyphs ---------- */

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
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}
/** Spec 8 — download glyph for attachment-row Download action. */
function DownloadTinyGlyph() {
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
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m7 10 5 5 5-5" />
      <path d="M12 15V3" />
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
function ClockGlyph({ small = false }: { small?: boolean }) {
  const s = small ? 12 : 13;
  return (
    <svg
      width={s}
      height={s}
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
function PersonGlyph() {
  return (
    <svg
      width="13"
      height="13"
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
function PersonPlusGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="10" cy="8" r="4" />
      <path d="M2 21a8 8 0 0 1 12-7" />
      <path d="M18 14v6M15 17h6" />
    </svg>
  );
}
function TaskCheckGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}
function LinkGlyph() {
  return (
    <svg
      width="13"
      height="13"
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
function SourceGlyph() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12V5h7M5 5l14 14M19 12v7h-7" />
    </svg>
  );
}
function MoneyGlyph() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="12" y1="2" x2="12" y2="22" />
      <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
    </svg>
  );
}
function AlertGlyph() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 9v4M12 17h.01" />
      <circle cx="12" cy="12" r="9" />
    </svg>
  );
}
function BellGlyph() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}
function PaperclipGlyph() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m21 11-8.5 8.5a5 5 0 1 1-7-7L14 4a3.5 3.5 0 0 1 5 5L10.5 17.5a2 2 0 1 1-3-3L15 7" />
    </svg>
  );
}
/** Document-with-lines glyph for the Description section tile. */
function DescriptionGlyph() {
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
      <path d="M4 6h16M4 12h16M4 18h10" />
    </svg>
  );
}
function ChatBubbleGlyph() {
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
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}

function PipelineActivityChevronGlyph({ open }: { open: boolean }) {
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
