"use client";

import * as React from "react";
import { CheckIcon, LayersIcon } from "@/components/icons";
import {
  ActivityComposer,
  type MentionOption,
} from "@/components/dashboard/ActivityComposer";
import type { Contact, ContactInput } from "@/lib/db/contact-types";
import type { TaskInput } from "@/lib/db/task-types";
import type { CustomFieldDef } from "@/lib/contacts-view-prefs";
import { ContactDetailsForm } from "@/components/dashboard/ContactDetailsForm";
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
} from "@/app/dashboard/contacts/children-actions";
import { createTaskAction } from "@/app/dashboard/tasks/actions";
import { TaskFormDialog } from "@/components/dashboard/TasksView";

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
  emptyCta,
  children,
}: {
  title: string;
  count?: number;
  icon: React.ReactNode;
  iconBg: string;
  defaultOpen?: boolean;
  emptyCta?: { label: string; onClick: () => void };
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  const isEmpty = count === 0;

  const toggle = () => setOpen((o) => !o);

  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_1px_2px_rgba(15,17,21,0.04)]">
      <div className="flex w-full items-center justify-between gap-3 px-4 py-3.5">
        {/* RTL start: icon + title + count */}
        <div className="flex min-w-0 items-center gap-2.5 text-right">
          <button
            type="button"
            onClick={toggle}
            aria-label={title}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-[var(--color-primary-strong)] transition-colors hover:opacity-90"
            style={{ backgroundColor: iconBg }}
          >
            {icon}
          </button>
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

        {/* RTL end: empty CTA + chevron */}
        <div className="flex shrink-0 items-center gap-2">
          {isEmpty && emptyCta && (
            <button
              type="button"
              onClick={() => {
                setOpen(true);
                emptyCta.onClick();
              }}
              className="text-[12px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:underline"
            >
              + {emptyCta.label}
            </button>
          )}
          <button
            type="button"
            onClick={toggle}
            aria-label={open ? "סגור" : "פתח"}
            className="grid h-7 w-7 place-items-center rounded-lg text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            <ChevronGlyph open={open} />
          </button>
        </div>
      </div>
      {open && (
        <div className="border-t border-[var(--color-border-soft)] px-4 pb-4 pt-3">
          {children}
        </div>
      )}
    </div>
  );
}

function EntityCard({
  title,
  subtitle,
}: {
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-right">
        <span className="truncate text-[14px] font-bold text-[var(--color-primary-strong)]">
          {title}
        </span>
        {subtitle ? (
          <span className="truncate text-[12px] text-[var(--color-fg-muted)]">
            {subtitle}
          </span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5 text-[var(--color-fg-subtle)]">
        <button
          type="button"
          aria-label="הגדרות"
          className="grid h-7 w-7 place-items-center rounded-lg transition-colors hover:bg-[var(--color-bg-soft)]"
        >
          <GearGlyph />
        </button>
        <span className="grid h-7 w-7 place-items-center">
          <ChevronGlyph open={false} />
        </span>
      </div>
    </div>
  );
}

function LinkedProcessChip({ name }: { name: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--color-fg)]">
      {name}
      <button
        type="button"
        aria-label="ערוך"
        className="text-[var(--color-fg-subtle)] hover:text-[var(--color-fg)]"
      >
        <PencilTinyGlyph />
      </button>
      <button
        type="button"
        aria-label="מחק"
        className="text-[var(--color-fg-subtle)] hover:text-[#FF2056]"
      >
        <TrashTinyGlyph />
      </button>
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
};

export function ContactDrawerPanel({
  contact,
  onEdit,
  customFields = [],
  onSave,
  mentionOptions = [],
  undoRef,
  onSuccessToast,
  onErrorToast,
  childrenRefreshKey = 0,
}: Props) {
  const [data, setData] = React.useState<ContactChildren | null>(null);
  const [loadErr, setLoadErr] = React.useState<string | null>(null);
  // "task" now opens the full task creation dialog (taskDialogOpen) instead
  // of the inline prompt, so the create flow matches the Tasks Board.
  const [prompt, setPrompt] = React.useState<
    "process" | "meeting" | "linked" | null
  >(null);
  const [taskDialogOpen, setTaskDialogOpen] = React.useState(false);
  const [promptValue, setPromptValue] = React.useState("");
  const [promptSubtitle, setPromptSubtitle] = React.useState("");
  const [actDraft, setActDraft] = React.useState("");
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

  const deleteActivity = React.useCallback(
    (activity: ContactActivity) => {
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

      if (pendingActivityDeleteRef.current) {
        clearTimeout(pendingActivityDeleteRef.current);
      }

      const token = ++activityUndoTokenRef.current;
      pendingActivityDeleteRef.current = setTimeout(() => {
        pendingActivityDeleteRef.current = null;
        undoRef.current = null;
        void deleteContactActivityAction(activity.id).then((res) => {
          if (res.error) {
            restoreActivity(activity);
            onErrorToast(res.error);
          }
        });
      }, UNDO_MS);

      undoRef.current = () => {
        if (activityUndoTokenRef.current !== token) return;
        if (pendingActivityDeleteRef.current) {
          clearTimeout(pendingActivityDeleteRef.current);
          pendingActivityDeleteRef.current = null;
        }
        restoreActivity(activity);
        undoRef.current = null;
      };
    },
    [onSuccessToast, onErrorToast, restoreActivity, undoRef],
  );

  React.useEffect(
    () => () => {
      activityUndoTokenRef.current += 1;
      if (pendingActivityDeleteRef.current) {
        clearTimeout(pendingActivityDeleteRef.current);
      }
    },
    [],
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
    for (const f of Array.from(files)) {
      const fd = new FormData();
      fd.set("file", f);
      const r = await uploadContactDocumentAction(contact.id, fd);
      if (r.error) setLoadErr(r.error);
      else if (r.data) appendDocument(r.data);
    }
    reload();
  };

  const submitPrompt = async () => {
    const v = promptValue.trim();
    if (!v || !prompt) return;
    setPrompt(null);
    setPromptValue("");
    setPromptSubtitle("");
    if (prompt === "process") {
      const r = await createContactProcessAction(contact.id, v, promptSubtitle);
      if (r.error) setLoadErr(r.error);
    } else if (prompt === "meeting") {
      const r = await createContactMeetingAction(contact.id, v, promptSubtitle);
      if (r.error) setLoadErr(r.error);
    }
    reload();
  };

  const submitNewTask = async (input: TaskInput) => {
    setTaskDialogOpen(false);
    const r = await createTaskAction(input);
    if (r.error) setLoadErr(r.error);
    else {
      onSuccessToast("הפעולה בוצעה בהצלחה");
      reload();
    }
  };

  const addActivity = async () => {
    const body = actDraft.trim();
    if (!body) return;
    if (editingActId) {
      const r = await updateContactActivityAction(editingActId, {
        body,
        occurredAt: actAt,
      });
      if (r.error) setLoadErr(r.error);
      else {
        setEditingActId(null);
        setActDraft("");
        reload();
      }
      return;
    }
    const r = await createContactActivityAction(
      contact.id,
      body,
      "אדיר",
      "מנהל צוות",
      actAt,
    );
    if (r.error) setLoadErr(r.error);
    else {
      setActDraft("");
      setActAt(new Date().toISOString());
      reload();
    }
  };

  const linkedFromContact =
    contact.linkedProcesses && contact.linkedProcesses !== "-"
      ? contact.linkedProcesses.split(",").map((s) => s.trim()).filter(Boolean)
      : [];

  const linkedNames = [
    ...(data?.linkedProcesses.map((p) => p.name) ?? []),
    ...linkedFromContact,
  ].filter((v, i, a) => a.indexOf(v) === i);

  const documents = data?.documents ?? [];
  const fileCount = documents.length;

  const counts = {
    tasks: data?.tasks.length ?? 0,
    processes: data?.processes.length ?? 0,
    quotes: 0,
    files: fileCount,
    meetings: data?.meetings.length ?? 0,
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* Upper sections — scroll within a capped area so the activity feed
          below always keeps its own room. */}
      <div className="scrollbar-modern max-h-[42%] shrink-0 space-y-3 overflow-y-auto pe-1">
      {loadErr && (
        <p className="rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px]">{loadErr}</p>
      )}

      {/* Quick actions */}
      <div className="grid grid-cols-4 gap-2">
        {[
          {
            label: "משימה חדשה",
            icon: <CheckIcon size={18} />,
            action: () => setTaskDialogOpen(true),
          },
          {
            label: "הוסף תהליך",
            icon: <LayersIcon size={18} />,
            action: () => setPrompt("process"),
          },
          {
            label: "תאום פגישה",
            icon: <CalGlyph />,
            action: () => setPrompt("meeting"),
          },
          {
            label: "הפק מסמך",
            icon: <FileTextGlyph />,
            action: onEdit,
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

      {/* Details — every contact field, editable inline */}
      <DrawerSection
        title="פרטים"
        icon={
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
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M7 9h6M7 13h10M7 17h4" />
          </svg>
        }
        iconBg="#E8F0FF"
        defaultOpen
      >
        <ContactDetailsForm
          contact={contact}
          customFields={customFields}
          onSave={onSave}
        />
      </DrawerSection>

      {/* Tasks */}
      <DrawerSection
        title="משימות"
        count={counts.tasks}
        icon={<CheckIcon size={16} />}
        iconBg="#DEF56A"
        emptyCta={{ label: "משימה ראשונה", onClick: () => setTaskDialogOpen(true) }}
      >
        <div className="space-y-2">
          {data?.tasks.map((t) => (
            <EntityCard key={t.id} title={t.title} subtitle={t.subtitle} />
          ))}
          {counts.tasks === 0 && (
            <EmptyDashedCta
              label="הוספת משימה ראשונה"
              onClick={() => setTaskDialogOpen(true)}
            />
          )}
        </div>
      </DrawerSection>

      {/* Processes (pipelines) */}
      <DrawerSection
        title="תהליכים"
        count={counts.processes}
        icon={<LayersIcon size={16} />}
        iconBg="#E8E8FF"
        emptyCta={{
          label: "תהליך ראשון",
          onClick: () => setPrompt("process"),
        }}
      >
        <div className="space-y-3">
          {counts.processes === 0 ? (
            <EmptyDashedCta
              label="הוספת תהליך ראשון"
              onClick={() => setPrompt("process")}
            />
          ) : (
            data?.processes.map((p) => (
              <EntityCard key={p.id} title={p.title} subtitle={p.subtitle} />
            ))
          )}

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] font-bold text-[var(--color-fg)]">
                תהליכים מקושרים
              </span>
              <button
                type="button"
                onClick={() => setPrompt("linked")}
                className="text-[12px] font-semibold text-[var(--color-primary-strong)] hover:underline"
              >
                + הוספה
              </button>
            </div>
            {linkedNames.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {linkedNames.map((name) => (
                  <LinkedProcessChip key={name} name={name} />
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-[var(--color-fg-muted)]">
                אין תהליכים מקושרים
              </p>
            )}
          </div>
        </div>
      </DrawerSection>

      {/* Quotes — UI placeholder until quotes module exists */}
      <DrawerSection
        title="הצעות מחיר"
        count={counts.quotes}
        icon={<QuoteGlyph />}
        iconBg="#E8E8FF"
      >
        {counts.quotes === 0 ? (
          <p className="py-2 text-center text-[13px] text-[var(--color-fg-muted)]">
            אין הצעות מחיר
          </p>
        ) : null}
      </DrawerSection>

      {/* Documents */}
      <DrawerSection
        title="מסמכים וקבצים"
        count={counts.files}
        icon={<PaperclipGlyph />}
        iconBg="#F3F4F6"
        emptyCta={{
          label: "קובץ ראשון",
          onClick: () => fileRef.current?.click(),
        }}
      >
        <div className="space-y-3">
          {documents.map((d) => (
            <div
              key={d.id}
              className="flex items-center gap-2 rounded-xl border border-[var(--color-border-soft)] px-3 py-2.5 text-[13px]"
            >
              <FileTextGlyph />
              <span className="flex-1 truncate text-right font-medium">
                {d.fileName || d.filePath.split("/").pop() || "קובץ"}
              </span>
            </div>
          ))}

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
            onChange={(e) => {
              if (e.target.files?.length) void uploadFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
      </DrawerSection>

      {/* Meetings */}
      <DrawerSection
        title="פגישות"
        count={counts.meetings}
        icon={<CalGlyph />}
        iconBg="#D4F5E9"
      >
        <div className="space-y-2">
          {data?.meetings.map((m) => (
            <EntityCard key={m.id} title={m.title} subtitle={m.detail} />
          ))}
          {counts.meetings === 0 && (
            <EmptyDashedCta
              label="תאום פגישה"
              onClick={() => setPrompt("meeting")}
            />
          )}
        </div>
      </DrawerSection>
      </div>

      {/* Activity feed — scrolls internally; the card frame stays fixed. */}
      <div className="flex min-h-0 flex-1 flex-col rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_1px_2px_rgba(15,17,21,0.04)]">
        <div className="flex w-full shrink-0 items-center justify-start gap-2.5 px-4 pb-3 pt-4">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#E8E8FF] text-[var(--color-primary-strong)]">
            <ChatGlyph />
          </span>
          <h3 className="text-[15px] font-bold text-[var(--color-fg)]">
            תיעוד ופעילויות
          </h3>
        </div>

        <div className="scrollbar-modern min-h-0 flex-1 overflow-y-auto px-4">
        {(data?.activities.length ?? 0) > 0 && (
          <div className="relative space-y-4 pb-2">
            <div
              aria-hidden
              className="absolute bottom-3 right-[15px] top-3 w-px bg-[var(--color-border-soft)]"
            />
            {data?.activities.map((a) => (
              <div key={a.id} className="relative pr-10">
                <span className="absolute right-0 top-4 z-[1] grid h-8 w-8 place-items-center rounded-full border border-[var(--color-border-soft)] bg-white text-[var(--color-primary-strong)] shadow-[0_2px_6px_rgba(15,17,21,0.08)]">
                  <ChatGlyph small />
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
                      <ClockGlyph />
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
            ))}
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
            onSubmit={() => void addActivity()}
            submitLabel={editingActId ? "שמירת עריכה" : "הוספת תיעוד"}
            onAttach={(files) => void uploadFiles(files)}
          />
        </div>
      </div>

      {prompt && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/30 p-4">
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl"
            dir="rtl"
          >
            <p className="mb-3 text-[15px] font-bold text-[var(--color-fg)]">
              {prompt === "process"
                ? "תהליך חדש"
                : prompt === "meeting"
                  ? "פגישה חדשה"
                  : "תהליך מקושר"}
            </p>
            <input
              value={promptValue}
              onChange={(e) => setPromptValue(e.target.value)}
              placeholder="כותרת"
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
          defaults={{
            linkedContactId: contact.id,
            linkedEntity: contact.company
              ? `${contact.fullName} • ${contact.company}`
              : contact.fullName,
            linkedEntityType: "contact",
          }}
          onClose={() => setTaskDialogOpen(false)}
          onSave={submitNewTask}
        />
      )}
    </div>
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

function GearGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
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

function PaperclipGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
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
