"use client";

import * as React from "react";
import { XIcon, CalendarIcon, SpinnerIcon } from "@/components/icons";
import { DatePicker } from "@/components/ui/DatePicker";
import { DatePickerField } from "@/components/ui/DatePickerField";
import { Dropdown } from "@/components/ui/Dropdown";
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
  type PipelineItemInput,
  type PipelineItemPriority,
  PIPELINE_PRIORITIES,
} from "@/lib/db/pipeline-types";

type Props = {
  pipeline: Pipeline;
  initialStageKey?: string;
  /** Pre-select a linked contact when opening (used by the contact
   *  drawer's "Add Opportunity" quick action). */
  initialContactId?: string;
  linkableContacts: Contact[];
  /** Who can be made responsible for the project. Team members, not
   *  contacts — a customer is who the project is *with*, never who works it. */
  teamMembers?: TeamMember[];
  onClose: () => void;
  onSave: (input: PipelineItemInput) => void | Promise<void>;
  /** Hide the "Linked Contact" field. Set by callers that already know
   *  which contact this opportunity belongs to (e.g. the contact
   *  drawer's "Add Opportunity" quick action — the link is already
   *  implicit). The value still flows through `initialContactId`. */
  hideLinkedContact?: boolean;
};

export function NewPipelineItemDialog({
  pipeline,
  initialStageKey,
  initialContactId,
  linkableContacts,
  teamMembers = [],
  onClose,
  onSave,
  hideLinkedContact = false,
}: Props) {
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
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [stageKey, setStageKey] = React.useState(
    initialStageKey ?? pipeline.stages[0]?.key ?? "new_lead",
  );
  const [contactId, setContactId] = React.useState(initialContactId ?? "");
  const [source, setSource] = React.useState("");
  const [assigneeId, setAssigneeId] = React.useState("");
  const [priority, setPriority] =
    React.useState<PipelineItemPriority>("בינונית");
  const [valueAmount, setValueAmount] = React.useState("");
  const [deadline, setDeadline] = React.useState<string | null>(null);
  const [followUpAt, setFollowUpAt] = React.useState<string | null>(null);
  const [reminderAt, setReminderAt] = React.useState<string | null>(null);
  const [deadlineAnchor, setDeadlineAnchor] = React.useState<DOMRect | null>(
    null,
  );
  const [followUpAnchor, setFollowUpAnchor] = React.useState<DOMRect | null>(
    null,
  );
  const [reminderAnchor, setReminderAnchor] = React.useState<DOMRect | null>(
    null,
  );
  const [customFields, setCustomFields] = React.useState<
    Record<string, DynamicFieldValue>
  >({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const deadlineRef = React.useRef<HTMLButtonElement>(null);
  const followUpRef = React.useRef<HTMLButtonElement>(null);
  const reminderRef = React.useRef<HTMLButtonElement>(null);

  const recipient = linkableContacts.find((c) => c.id === contactId) ?? null;
  const assignedMember =
    memberOptions.find((m) => m.id === assigneeId) ?? null;

  const submit = async () => {
    if (!title.trim()) {
      setError("יש להזין שם פרויקט");
      return;
    }
    setSubmitting(true);
    await onSave({
      title: title.trim(),
      description: description.trim(),
      stageKey,
      contactId: recipient?.id ?? null,
      contactName: recipient?.fullName ?? "",
      contactPhone: recipient?.phone ?? "",
      contactEmail: recipient?.email ?? "",
      source: source.trim(),
      assigneeId: assignedMember?.id ?? null,
      assignee: assignedMember?.fullName ?? "",
      priority,
      valueAmount: valueAmount.trim() ? Number(valueAmount) : null,
      deadline,
      followUpAt,
      reminderAt,
      customFields,
    });
    setSubmitting(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex w-full max-w-[680px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
          <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
            פרויקט חדש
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

        <div className="grid max-h-[calc(100dvh-200px)] grid-cols-1 gap-4 overflow-y-auto px-4 py-6 sm:px-6 md:grid-cols-2">
          <Field label="שם הפרויקט" full>
            <input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="לדוגמה: הקמת מערכת CRM"
              className="h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
            />
          </Field>

          <Field label="תיאור" full>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="—"
              className="w-full resize-y rounded-xl border border-[var(--color-border)] bg-white px-4 py-3 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
            />
          </Field>

          <Field label="סטטוס">
            <Dropdown
              value={stageKey}
              onChange={setStageKey}
              options={pipeline.stages.map((s) => ({
                value: s.key,
                label: s.label,
              }))}
            />
          </Field>

          {/* Spec 5.3 — the separate "status" field was removed; the
              kanban-column above IS the only classification an item
              carries. */}

          {/* Hidden when the dialog is opened from a contact's drawer —
              the link is implicit there. `contactId` still defaults to
              `initialContactId` so the new opportunity is properly
              linked. */}
          {!hideLinkedContact && (
            <Field label="איש קשר">
              <PersonSelect
                people={contactOptions}
                value={contactId}
                onChange={setContactId}
                placeholder="בחר איש קשר…"
                emptyText="לא נמצאו אנשי קשר"
              />
            </Field>
          )}

          <Field label="שווי (₪)">
            <input
              type="number"
              value={valueAmount}
              onChange={(e) => setValueAmount(e.target.value)}
              placeholder="0"
              className="h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
            />
          </Field>

          <Field label="מטפל">
            <PersonSelect
              people={memberOptions}
              value={assigneeId}
              onChange={setAssigneeId}
              placeholder="בחר איש צוות…"
              emptyText="אין אנשי צוות פעילים — ניתן להזמין דרך ניהול משתמשים"
            />
          </Field>

          <Field label="מקור">
            <input
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="חיפוש אורגני, המלצה, ..."
              className="h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
            />
          </Field>

          <Field label="דחיפות">
            <Dropdown
              value={priority}
              onChange={(v) => setPriority(v as PipelineItemPriority)}
              options={PIPELINE_PRIORITIES.map((p) => ({ value: p, label: p }))}
            />
          </Field>

          <Field label="תאריך לביצוע">
            <DatePickerButton
              btnRef={deadlineRef}
              value={deadline}
              onOpen={() =>
                setDeadlineAnchor(
                  deadlineRef.current?.getBoundingClientRect() ?? null,
                )
              }
            />
            {deadlineAnchor && (
              <DatePicker
                value={(deadline ?? "").split("T")[0] || null}
                time={((deadline ?? "").split("T")[1] ?? "09:00").slice(0, 5)}
                initialWithTime={(deadline ?? "").includes("T")}
                anchorRect={deadlineAnchor}
                onChange={(d, t) => {
                  if (d === null) setDeadline(null);
                  else setDeadline(t ? `${d}T${t}` : d);
                }}
                onClose={() => setDeadlineAnchor(null)}
              />
            )}
          </Field>

          <Field label="תאריך פולו-אפ">
            <DatePickerButton
              btnRef={followUpRef}
              value={followUpAt}
              onOpen={() =>
                setFollowUpAnchor(
                  followUpRef.current?.getBoundingClientRect() ?? null,
                )
              }
            />
            {followUpAnchor && (
              <DatePicker
                value={(followUpAt ?? "").split("T")[0] || null}
                time={((followUpAt ?? "").split("T")[1] ?? "09:00").slice(0, 5)}
                initialWithTime={(followUpAt ?? "").includes("T")}
                anchorRect={followUpAnchor}
                onChange={(d, t) => {
                  if (d === null) setFollowUpAt(null);
                  else setFollowUpAt(t ? `${d}T${t}` : d);
                }}
                onClose={() => setFollowUpAnchor(null)}
              />
            )}
          </Field>

          <Field label="תזכורת">
            <DatePickerButton
              btnRef={reminderRef}
              value={reminderAt}
              onOpen={() =>
                setReminderAnchor(
                  reminderRef.current?.getBoundingClientRect() ?? null,
                )
              }
            />
            {reminderAnchor && (
              <DatePicker
                value={(reminderAt ?? "").split("T")[0] || null}
                time={((reminderAt ?? "").split("T")[1] ?? "09:00").slice(0, 5)}
                initialWithTime={(reminderAt ?? "").includes("T")}
                anchorRect={reminderAnchor}
                onChange={(d, t) => {
                  if (d === null) setReminderAt(null);
                  else setReminderAt(t ? `${d}T${t}` : d);
                }}
                onClose={() => setReminderAnchor(null)}
              />
            )}
          </Field>

          {/* Dynamic fields (per-process schema) */}
          {pipeline.fieldDefs.map((f) => (
            <Field key={f.key} label={f.label} full={f.type === "multi"}>
              <DynamicFieldInput
                field={f}
                value={customFields[f.key] ?? null}
                onChange={(v) =>
                  setCustomFields((p) => ({ ...p, [f.key]: v }))
                }
              />
            </Field>
          ))}
        </div>

        <div className="flex items-center justify-end gap-4 border-t border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
          {error && (
            <span className="me-auto text-[13px] font-medium text-[#FF2056]">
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
          <button
            type="button"
            onClick={submit}
            disabled={submitting}
            aria-busy={submitting || undefined}
            className="relative h-11 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <span className={submitting ? "invisible" : ""}>
              יצירת פרויקט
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
      </div>
    </div>
  );
}

/** Rich person picker — trigger looks like a Dropdown, but the menu shows
 *  avatar + name + phone/email per row plus a search input on top.
 *  Mirrors the recipient picker in DocumentDrawerPanel.
 *
 *  Takes `PersonOption`s rather than `Contact`s so the same control can offer
 *  contacts for "who the project is with" and team members for "who is
 *  responsible" — the two are not interchangeable, and typing it to `Contact`
 *  is what let customers be listed as assignees. */
function PersonSelect({
  people,
  value,
  onChange,
  placeholder,
  emptyText,
}: {
  people: PersonOption[];
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
  emptyText: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const wrapRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setSearch("");
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setSearch("");
      }
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const current = people.find((p) => p.id === value) ?? null;
  const filtered = people
    .filter((p) => {
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        p.fullName.toLowerCase().includes(q) ||
        p.subtitle.toLowerCase().includes(q) ||
        p.phone.includes(q) ||
        p.email.toLowerCase().includes(q)
      );
    })
    .slice(0, 30);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex h-11 w-full items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-white px-4 text-right text-[14px] outline-none transition-colors hover:border-[var(--color-fg-muted)]"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          aria-hidden="true"
          className={[
            "shrink-0 text-[var(--color-fg-muted)] transition-transform",
            open ? "rotate-180" : "",
          ].join(" ")}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
        {current ? (
          <span className="inline-flex min-w-0 items-center gap-2">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#9DD9B8] text-[10px] font-bold text-white">
              {avatarInitials(current.fullName)}
            </span>
            <span className="truncate text-[var(--color-fg)]">
              {current.fullName}
            </span>
          </span>
        ) : (
          <span className="text-[var(--color-fg-subtle)]">{placeholder}</span>
        )}
      </button>

      {open && (
        <div className="absolute inset-x-0 top-full z-20 mt-2 overflow-hidden rounded-2xl border border-[var(--color-border-soft)] bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)]">
          <div className="flex items-center gap-2 border-b border-[var(--color-border-soft)] px-3 py-2">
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
              className="text-[var(--color-fg-subtle)]"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="חיפוש לפי שם, טלפון או מייל..."
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)]"
            />
          </div>
          <div className="max-h-[260px] overflow-y-auto py-1">
            {filtered.length === 0 && (
              <p className="px-3 py-4 text-center text-[12px] text-[var(--color-fg-muted)]">
                {search.trim() ? "אין תוצאות" : emptyText}
              </p>
            )}
            {filtered.map((c) => {
              const active = c.id === value;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    onChange(c.id);
                    setOpen(false);
                    setSearch("");
                  }}
                  className={[
                    "flex w-full items-center gap-2 px-3 py-2 text-right transition-colors hover:bg-[var(--color-bg-soft)]",
                    active ? "bg-[var(--color-bg-soft)]" : "",
                  ].join(" ")}
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#9DD9B8] text-[12px] font-bold text-white">
                    {avatarInitials(c.fullName)}
                  </span>
                  <span className="min-w-0 flex-1 text-right">
                    <span className="block truncate text-[13px] font-semibold text-[var(--color-fg)]">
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
                    {!c.phone && !c.email && c.subtitle && (
                      <span className="block truncate text-right text-[11px] text-[var(--color-fg-muted)]">
                        {c.subtitle}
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

function avatarInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return "·";
  if (parts.length === 1) return parts[0].slice(0, 2);
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function Field({
  label,
  full,
  children,
}: {
  label: string;
  full?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className={`block ${full ? "md:col-span-2" : ""}`}>
      <span className="mb-1.5 block text-[13px] font-medium text-[var(--color-fg)]">
        {label}
      </span>
      {children}
    </label>
  );
}

function DatePickerButton({
  btnRef,
  value,
  onOpen,
}: {
  btnRef: React.RefObject<HTMLButtonElement | null>;
  value: string | null;
  onOpen: () => void;
}) {
  return (
    <button
      ref={btnRef}
      type="button"
      onClick={onOpen}
      className="flex h-11 w-full items-center justify-between rounded-xl border border-[var(--color-border)] bg-white px-4 text-[14px] outline-none transition-colors hover:border-[var(--color-fg-muted)]"
    >
      <CalendarIcon size={16} className="text-[var(--color-fg-subtle)]" />
      <span
        className={
          value ? "text-[var(--color-fg)]" : "text-[var(--color-fg-subtle)]"
        }
      >
        {value ? fmtDateWithTime(value) : "שנה / חודש / יום"}
      </span>
    </button>
  );
}

function DynamicFieldInput({
  field,
  value,
  onChange,
}: {
  field: DynamicFieldDef;
  value: DynamicFieldValue;
  onChange: (v: DynamicFieldValue) => void;
}) {
  const cls =
    "h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]";
  if (field.type === "text")
    return (
      <input
        type="text"
        value={typeof value === "string" ? value : ""}
        onChange={(e) => onChange(e.target.value || null)}
        className={cls}
      />
    );
  if (field.type === "number" || field.type === "currency")
    return (
      <input
        type="number"
        value={typeof value === "number" ? value : ""}
        onChange={(e) =>
          onChange(e.target.value.trim() ? Number(e.target.value) : null)
        }
        placeholder={field.type === "currency" ? "₪" : "0"}
        className={`${cls} tabular-nums`}
      />
    );
  if (field.type === "date")
    return (
      <DatePickerField
        value={typeof value === "string" ? value : null}
        onChange={(iso) => onChange(iso)}
        placeholder="בחר תאריך"
      />
    );
  if (field.type === "dropdown")
    return (
      <Dropdown
        value={typeof value === "string" ? value : ""}
        onChange={(v) => onChange(v || null)}
        placeholder="—"
        options={(field.options ?? []).map((o) => ({ value: o, label: o }))}
      />
    );
  if (field.type === "multi")
    return (
      <div className="flex flex-wrap gap-2 rounded-xl border border-[var(--color-border)] bg-white p-3">
        {(field.options ?? []).map((o) => {
          const arr = Array.isArray(value) ? value : [];
          const active = arr.includes(o);
          return (
            <button
              key={o}
              type="button"
              onClick={() =>
                onChange(active ? arr.filter((x) => x !== o) : [...arr, o])
              }
              className={[
                "rounded-full px-3 py-1 text-[12px] font-medium",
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
  // checkbox / boolean
  return (
    <label className="inline-flex h-11 items-center gap-2 text-[14px] text-[var(--color-fg)]">
      <input
        type="checkbox"
        checked={value === true}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 rounded border-[var(--color-border)]"
      />
      <span>{value === true ? "כן" : "לא"}</span>
    </label>
  );
}

function fmtDateWithTime(value: string): string {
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
