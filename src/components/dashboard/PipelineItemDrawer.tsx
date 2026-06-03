"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { BriefcaseIcon, CalendarIcon } from "@/components/icons";
import { DatePicker } from "@/components/ui/DatePicker";
import type { Contact } from "@/lib/db/contact-types";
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
  type PipelineStatus,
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
import { ActivityComposer } from "@/components/dashboard/ActivityComposer";

type Props = {
  item: PipelineItem;
  pipeline: Pipeline;
  linkableContacts: Contact[];
  currentUser: string;
  onClose: () => void;
  onUpdate: (
    id: string,
    patch: Partial<PipelineItemInput>,
  ) => Promise<PipelineItem | null>;
  onDelete: () => void;
  onToast: (msg: string) => void;
};

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const [datePart] = iso.split("T");
  const d = new Date(datePart);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("he-IL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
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
  currentUser,
  onClose,
  onUpdate,
  onDelete,
  onToast,
}: Props) {
  const [activities, setActivities] = React.useState<PipelineItemActivity[]>(
    [],
  );
  const [attachments, setAttachments] = React.useState<PipelineItemAttachment[]>(
    [],
  );
  const [actErr, setActErr] = React.useState<string | null>(null);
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
    // eslint-disable-next-line react-hooks/set-state-in-effect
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
    getItemActivitiesAction(item.id).then((a) => {
      if (live) setActivities(a);
    });
    listItemAttachmentsAction(item.id).then((a) => {
      if (live) setAttachments(a);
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
    void createItemActivityAction(
      item.id,
      body,
      currentUser,
      "צוות",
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
    const res = await deleteItemActivityAction(id);
    if (res.error) onToast(res.error);
  };

  const uploadAttachment = async (file: File) => {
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

  const currentStage = pipeline.stages.find((s) => s.key === item.stageKey);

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
        className="drawer-anim-left absolute left-0 top-0 flex h-full w-full max-w-[640px] flex-col overflow-hidden bg-[var(--color-bg-soft)] shadow-[8px_0_40px_rgba(15,17,21,0.25)]"
      >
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
                  aria-label="שם הזדמנות"
                />
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--color-fg-muted)]">
                  <StageCell
                    stages={pipeline.stages}
                    value={item.stageKey}
                    onChange={(s) => onUpdate(item.id, { stageKey: s })}
                  />
                  <StatusCell
                    statuses={pipeline.statuses}
                    value={item.statusKey}
                    onChange={(s) => onUpdate(item.id, { statusKey: s })}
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
                aria-label="מחק הזדמנות"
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

          {/* Quick actions */}
          <div className="mt-4 grid grid-cols-3 gap-3">
            <QuickActionButton
              icon={<PersonPlusGlyph />}
              label="גש לאיש קשר"
              onClick={() => onToast("פתח איש קשר")}
            />
            <QuickActionButton
              icon={<TaskCheckGlyph />}
              label="צור משימה"
              onClick={() => onToast("צור משימה")}
            />
            <QuickActionButton
              icon={<CalendarIcon size={18} />}
              label="תיאום פגישה"
              onClick={() => onToast("תיאום פגישה")}
            />
          </div>
        </div>

        {/* Body — single internal scroll container (spec) */}
        <div className="scrollbar-modern flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Meta panel */}
          <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white p-4">
            <div className="grid grid-cols-2 gap-x-8 gap-y-5">
              <DrawerMeta label="קשר ל" icon={<LinkGlyph />}>
                <ContactQuickPicker
                  contacts={linkableContacts}
                  current={
                    linkableContacts.find((c) => c.id === item.contactId) ??
                    null
                  }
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

              <DrawerMeta label="איש קשר" icon={<PersonGlyph />}>
                <span className="text-[14px] font-medium text-[var(--color-fg)]">
                  {item.contactName || (
                    <span className="text-[var(--color-fg-subtle)]">—</span>
                  )}
                </span>
              </DrawerMeta>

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
                <input
                  defaultValue={item.assignee}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v !== item.assignee) onUpdate(item.id, { assignee: v });
                  }}
                  placeholder="—"
                  className="w-full bg-transparent text-right text-[14px] font-medium text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)]"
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

              <DrawerMeta label="דדליין" icon={<ClockGlyph />}>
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

            {/* System meta (read-only) */}
            <div className="mt-4 grid grid-cols-2 gap-x-8 gap-y-2 border-t border-[var(--color-border-soft)] pt-3 text-[11px] text-[var(--color-fg-muted)]">
              <span>שלב נוכחי: {currentStage?.label ?? "—"}</span>
              <span>
                שינוי סטטוס אחרון: {fmtDateTime(item.lastStatusChangeAt)}
              </span>
              <span>נוצר: {fmtDateTime(item.createdAt)}</span>
              <span dir="ltr" className="text-right">
                ID: {item.id}
              </span>
              {item.createdBy && (
                <span dir="ltr" className="text-right">
                  Created by: {item.createdBy.slice(0, 8)}
                </span>
              )}
            </div>
          </div>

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
              time={((item.followUpAt ?? "").split("T")[1] ?? "09:00").slice(
                0,
                5,
              )}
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
              time={((item.reminderAt ?? "").split("T")[1] ?? "09:00").slice(
                0,
                5,
              )}
              initialWithTime={(item.reminderAt ?? "").includes("T")}
              anchorRect={reminderAnchor}
              onChange={(d, t) => {
                if (d === null) onUpdate(item.id, { reminderAt: null });
                else onUpdate(item.id, { reminderAt: t ? `${d}T${t}` : d });
              }}
              onClose={() => setReminderAnchor(null)}
            />
          )}

          {/* Description */}
          <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white p-4">
            <h3 className="mb-2 text-[13px] font-semibold text-[var(--color-fg)]">
              תיאור
            </h3>
            <textarea
              value={descriptionDraft}
              onChange={(e) => setDescriptionDraft(e.target.value)}
              onBlur={commitDescription}
              placeholder="הוסף תיאור או הקשר…"
              rows={3}
              className="w-full resize-y rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-2 text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
            />
          </div>

          {/* Dynamic fields */}
          {pipeline.fieldDefs.length > 0 && (
            <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white p-4">
              <h3 className="mb-3 text-[13px] font-semibold text-[var(--color-fg)]">
                שדות מותאמים
              </h3>
              <div className="grid grid-cols-2 gap-x-8 gap-y-4">
                {pipeline.fieldDefs.map((f) => (
                  <DynamicFieldEditor
                    key={f.key}
                    field={f}
                    value={item.customFields?.[f.key] ?? null}
                    onChange={(v) => setCustom(f.key, v)}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Attachments */}
          <div className="rounded-2xl border border-[var(--color-border-soft)] bg-white p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[13px] font-semibold text-[var(--color-fg)]">
                קבצים מצורפים
                {attachments.length > 0 && (
                  <span className="mr-2 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--color-bg-soft)] px-1.5 text-[11px] font-bold text-[var(--color-fg-muted)]">
                    {attachments.length}
                  </span>
                )}
              </h3>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--color-bg-soft)] px-3 py-1.5 text-[12px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-border-soft)]">
                <PaperclipGlyph />
                <span>צרף קובץ</span>
                <input
                  type="file"
                  multiple
                  onChange={(e) => {
                    if (e.target.files) attachFiles(e.target.files);
                    e.target.value = "";
                  }}
                  className="hidden"
                />
              </label>
            </div>
            {attachments.length === 0 ? (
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
                    <a
                      href={a.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-w-0 flex-1 items-center gap-2 text-[13px] text-[var(--color-fg)] hover:underline"
                    >
                      <PaperclipGlyph />
                      <span className="truncate">{a.name}</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => removeAttachment(a.id)}
                      aria-label="הסר"
                      className="grid h-7 w-7 place-items-center rounded-full text-[var(--color-fg-subtle)] hover:bg-[#FFE0E2] hover:text-[#FF2056]"
                    >
                      <TrashTinyGlyph />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Activity feed (Tasks-style) */}
          <div className="flex flex-col rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_1px_2px_rgba(15,17,21,0.04)]">
            <div className="flex shrink-0 items-center justify-start gap-2.5 px-4 pb-3 pt-4">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#E8E8FF] text-[var(--color-primary-strong)]">
                <ChatBubbleGlyph />
              </span>
              <h3 className="text-[15px] font-bold text-[var(--color-fg)]">
                תיעוד ופעילויות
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
                              <ClockGlyph small />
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
              />
            </div>
          </div>
        </div>
      </aside>
    </div>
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

function StatusCell({
  statuses,
  value,
  onChange,
}: {
  statuses: PipelineStatus[];
  value: string;
  onChange: (key: string) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState({ top: 0, left: 0 });
  const status = statuses.find((s) => s.key === value) ?? statuses[0];

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setCoords({ top: rect.bottom + 6, left: rect.left });
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !menuRef.current?.contains(t))
        setOpen(false);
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

  if (!status) return null;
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
          style={{ backgroundColor: status.color + "33", color: "#0F1115" }}
        >
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: status.color }}
          />
          {status.label}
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
            {statuses.map((s) => (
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
                  style={{ backgroundColor: s.color }}
                />
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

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

function ContactQuickPicker({
  contacts,
  current,
  onPick,
  onClear,
}: {
  contacts: Contact[];
  current: Contact | null;
  onPick: (c: Contact) => void;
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

  const filtered = contacts
    .filter((c) => {
      if (current && c.id === current.id) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.company.toLowerCase().includes(q) ||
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
            placeholder="חיפוש איש קשר…"
            className="block w-full border-b border-[var(--color-border-soft)] bg-white px-3 py-2 text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)]"
          />
          {filtered.length === 0 && (
            <p className="px-3 py-4 text-center text-[12px] text-[var(--color-fg-muted)]">
              אין תוצאות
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
              <div className="text-[11px] text-[var(--color-fg-muted)]">
                {c.phone || c.email}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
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
        <input
          type="date"
          defaultValue={typeof value === "string" ? value : ""}
          onBlur={(e) => onChange(e.target.value || null)}
          className={inputCls}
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
