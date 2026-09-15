"use client";

import * as React from "react";
import { Dropdown } from "@/components/ui/Dropdown";
import { DatePicker } from "@/components/ui/DatePicker";
import {
  CONTACT_TYPES,
  CONTACT_EXTENDED_COLUMNS,
  CONTACT_UTM_COLUMNS,
  type Contact,
  type ContactInput,
  type ContactType,
  type CustomFieldValue,
} from "@/lib/db/contact-types";
import type { CustomFieldDef } from "@/lib/contacts-view-prefs";
import { useContactStatuses } from "@/lib/use-contact-statuses";

const FIELD_CLS =
  "h-10 w-full rounded-xl bg-[var(--color-bg-soft)] px-3 text-[14px] text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)] focus:ring-1 focus:ring-[var(--color-primary)]";
const LABEL_CLS =
  "mb-1 block text-[12px] font-medium text-[var(--color-fg-muted)]";

function fmtDateTimeShort(value: string | null): string {
  if (!value) return "—";
  const [datePart, timePart] = value.split("T");
  const d = new Date(datePart);
  if (Number.isNaN(d.getTime())) return "—";
  const base = `${String(d.getDate()).padStart(2, "0")}/${String(
    d.getMonth() + 1,
  ).padStart(2, "0")}/${d.getFullYear()}`;
  return timePart ? `${base} ${timePart.slice(0, 5)}` : base;
}

/** Free-text row that commits on blur only when the value actually changed. */
function TextRow({
  label,
  value,
  onCommit,
  dir,
  type = "text",
  placeholder,
  fullWidth,
}: {
  label: string;
  value: string;
  onCommit: (v: string) => void;
  dir?: "ltr" | "rtl";
  type?: "text" | "number" | "tel";
  placeholder?: string;
  fullWidth?: boolean;
}) {
  const [v, setV] = React.useState(value);
  return (
    <label className={fullWidth ? "block sm:col-span-2" : "block"}>
      <span className={LABEL_CLS}>{label}</span>
      <input
        type={type === "tel" ? "text" : type}
        inputMode={type === "tel" ? "tel" : undefined}
        dir={dir}
        value={v}
        placeholder={placeholder}
        onChange={(e) =>
          setV(
            type === "tel"
              ? e.target.value.replace(/[^\d+()\-\s]/g, "")
              : e.target.value,
          )
        }
        onBlur={() => {
          if (v !== value) onCommit(v);
        }}
        className={FIELD_CLS}
      />
    </label>
  );
}

function SelectRow({
  label,
  value,
  options,
  onCommit,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onCommit: (v: string) => void;
}) {
  return (
    <div>
      <span className={LABEL_CLS}>{label}</span>
      <Dropdown value={value} onChange={onCommit} options={options} size="sm" />
    </div>
  );
}

function DateRow({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: string | null;
  onCommit: (v: string | null) => void;
}) {
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  const [anchor, setAnchor] = React.useState<DOMRect | null>(null);
  const [datePart, timePart] = (value ?? "").split("T");
  return (
    <div>
      <span className={LABEL_CLS}>{label}</span>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setAnchor(triggerRef.current?.getBoundingClientRect() ?? null);
          setOpen(true);
        }}
        className="flex h-10 w-full items-center justify-between rounded-xl bg-[var(--color-bg-soft)] px-3 text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]/70"
      >
        <span className={value ? "" : "text-[var(--color-fg-subtle)]"}>
          {fmtDateTimeShort(value)}
        </span>
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="shrink-0 text-[var(--color-fg-muted)]"
        >
          <rect x="3" y="5" width="18" height="16" rx="2.5" />
          <path d="M3 10h18M8 3v4M16 3v4" />
        </svg>
      </button>
      {open && (
        <DatePicker
          value={datePart || null}
          time={(timePart ?? "09:00").slice(0, 5)}
          initialWithTime={!!timePart}
          anchorRect={anchor}
          onChange={(d, t) => onCommit(d ? (t ? `${d}T${t}` : d) : null)}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

function GroupHeading({ children }: { children: React.ReactNode }) {
  return (
    <h4 className="pt-1 text-[12px] font-bold uppercase tracking-wide text-[var(--color-fg-subtle)] sm:col-span-2">
      {children}
    </h4>
  );
}

const TYPE_OPTIONS = CONTACT_TYPES.map((t) => ({
  value: t.value,
  label: t.label,
}));

/**
 * Status options for the drawer — the team's own statuses (Spec 8 §10; this
 * used to be six hard-coded names). The contact's current status is always
 * offered, even if it has since been deleted from the list, so opening a
 * drawer never shows a blank value or silently changes it.
 */
function useStatusOptions(current: string): { value: string; label: string }[] {
  const statuses = useContactStatuses();
  return React.useMemo(() => {
    const names = (statuses ?? []).map((s) => s.name);
    if (current && !names.includes(current)) names.push(current);
    return names.map((n) => ({ value: n, label: n }));
  }, [statuses, current]);
}

/* -------------------------------------------------------------------------
 * Per-section sub-forms. Each renders a small grid of fields for a single
 * category. The contact drawer composes them into separate DrawerSections
 * (Main / Custom Fields / Address / Bank / Marketing), so each section can
 * collapse independently and the Main section can stay always-open.
 * ----------------------------------------------------------------------- */

// Container-query breakpoint (Tailwind v4 native syntax). Triggered by
// the `@container` class on the drawer's scrollable body — when the
// drawer itself is resized past ~560px wide, fields flow into two
// columns. The viewport-based `sm:` it replaces would only have kicked
// in on the screen size, which isn't useful for a drawer that lives
// inside a wider viewport at any size.
const GRID_CLS = "grid grid-cols-1 gap-3 @[560px]:grid-cols-2";

/** Always-open main details: identity, primary contact info, classification. */
export function MainContactDetailsForm({
  contact,
  onSave,
  linkedProjects,
  onLinkProject,
}: {
  contact: Contact;
  onSave: (patch: Partial<ContactInput>) => void;
  /** Projects genuinely linked to this contact — pipeline items whose contact
   *  is this person. Pass together with `onLinkProject` to get the real
   *  picker; omit both to fall back to the legacy free-text row. */
  linkedProjects?: { id: string; title: string }[];
  /** Opens the "attach an existing project" picker. */
  onLinkProject?: () => void;
}) {
  const useProjectPicker = typeof onLinkProject === "function";
  const statusOptions = useStatusOptions(contact.status);
  return (
    <div className={GRID_CLS}>
      <TextRow
        label="שם מלא"
        value={contact.fullName}
        onCommit={(v) => onSave({ fullName: v })}
      />
      <TextRow
        label="שם העסק"
        value={contact.company}
        onCommit={(v) => onSave({ company: v })}
      />
      <TextRow
        label="טלפון"
        value={contact.phone}
        dir="ltr"
        type="tel"
        onCommit={(v) => onSave({ phone: v })}
      />
      <TextRow
        label="מייל"
        value={contact.email}
        dir="ltr"
        onCommit={(v) => onSave({ email: v })}
      />
      <SelectRow
        label="סוג איש קשר"
        value={contact.type}
        options={TYPE_OPTIONS}
        onCommit={(v) => onSave({ type: v as ContactType })}
      />
      <SelectRow
        label="סטטוס"
        value={contact.status}
        options={statusOptions}
        onCommit={(v) => onSave({ status: v })}
      />
      {useProjectPicker ? (
        <LinkedProjectsRow
          projects={linkedProjects ?? []}
          onLink={onLinkProject!}
        />
      ) : (
        <TextRow
          label="פרויקטים מקושרים"
          value={contact.linkedProcesses}
          onCommit={(v) => onSave({ linkedProcesses: v })}
        />
      )}
    </div>
  );
}

/**
 * "Linked projects" as a relationship rather than a text field.
 *
 * This row used to be a free-text input, which was the whole problem: it
 * looked like the place to link a project, accepted only typing, and stored a
 * name string that had nothing to do with `pipeline_items.contact_id` — the
 * actual link the rest of the app uses. A project genuinely attached to the
 * contact therefore never appeared here, and anything typed here appeared
 * nowhere else.
 *
 * It now shows the real links and defers adding to the existing "attach an
 * existing project" picker, which already searches projects and writes the
 * real relationship.
 */
function LinkedProjectsRow({
  projects,
  onLink,
}: {
  projects: { id: string; title: string }[];
  onLink: () => void;
}) {
  return (
    <div className="flex flex-col gap-1.5 py-2">
      <span className="text-[12px] text-[var(--color-fg-muted)]">
        פרויקטים מקושרים
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {projects.map((p) => (
          <span
            key={p.id}
            title={p.title}
            className="inline-flex max-w-[180px] items-center rounded-full bg-[var(--color-bg-soft)] px-2.5 py-1 text-[12px] font-medium text-[var(--color-fg)]"
          >
            <span className="truncate">{p.title}</span>
          </span>
        ))}
        <button
          type="button"
          onClick={onLink}
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-[var(--color-primary)] px-2.5 py-1 text-[12px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-primary-bg)]"
        >
          <span className="text-[13px] leading-none">+</span>
          <span>{projects.length ? "קישור פרויקט" : "קישור פרויקט ראשון"}</span>
        </button>
      </div>
    </div>
  );
}

/** Custom fields — birthday is treated as a system-provided custom field
 *  (per spec), shown first, then user-defined custom field definitions. */
export function ContactCustomFieldsForm({
  contact,
  customFields = [],
  onSave,
}: {
  contact: Contact;
  customFields?: CustomFieldDef[];
  onSave: (patch: Partial<ContactInput>) => void;
}) {
  const custom = (id: string, v: CustomFieldValue) =>
    onSave({ customFields: { ...contact.customFields, [id]: v } });

  return (
    <div className={GRID_CLS}>
      <DateRow
        label="תאריך יום הולדת"
        value={contact.birthday}
        onCommit={(v) => onSave({ birthday: v })}
      />
      {customFields.map((f) => {
        const raw = contact.customFields?.[f.id];
        if (f.type === "date") {
          return (
            <DateRow
              key={f.id}
              label={f.label}
              value={raw == null ? null : String(raw)}
              onCommit={(v) => custom(f.id, v)}
            />
          );
        }
        return (
          <TextRow
            key={f.id}
            label={f.label}
            value={raw == null ? "" : String(raw)}
            type={f.type === "number" ? "number" : "text"}
            onCommit={(v) =>
              custom(
                f.id,
                v === "" ? null : f.type === "number" ? Number(v) : v,
              )
            }
          />
        );
      })}
    </div>
  );
}

export function ContactAddressForm({
  contact,
  onSave,
}: {
  contact: Contact;
  onSave: (patch: Partial<ContactInput>) => void;
}) {
  const ext = (field: keyof Contact["extendedInfo"], v: string) =>
    onSave({ extendedInfo: { ...contact.extendedInfo, [field]: v } });
  return (
    <div className={GRID_CLS}>
      {CONTACT_EXTENDED_COLUMNS.filter(
        (c) => !c.field.startsWith("bank"),
      ).map((c) => (
        <TextRow
          key={c.key}
          label={c.label}
          value={contact.extendedInfo[c.field] ?? ""}
          onCommit={(v) => ext(c.field, v)}
        />
      ))}
    </div>
  );
}

export function ContactBankDetailsForm({
  contact,
  onSave,
}: {
  contact: Contact;
  onSave: (patch: Partial<ContactInput>) => void;
}) {
  const ext = (field: keyof Contact["extendedInfo"], v: string) =>
    onSave({ extendedInfo: { ...contact.extendedInfo, [field]: v } });
  return (
    <div className={GRID_CLS}>
      {CONTACT_EXTENDED_COLUMNS.filter((c) =>
        c.field.startsWith("bank"),
      ).map((c) => (
        <TextRow
          key={c.key}
          label={c.label}
          value={contact.extendedInfo[c.field] ?? ""}
          dir={c.field === "bankAccount" ? "ltr" : undefined}
          onCommit={(v) => ext(c.field, v)}
        />
      ))}
    </div>
  );
}

export function ContactMarketingForm({
  contact,
  onSave,
}: {
  contact: Contact;
  onSave: (patch: Partial<ContactInput>) => void;
}) {
  const utm = (field: keyof Contact["utm"], v: string) =>
    onSave({ utm: { ...contact.utm, [field]: v } });
  return (
    <div className={GRID_CLS}>
      {CONTACT_UTM_COLUMNS.map((c) => (
        <TextRow
          key={c.key}
          label={c.label}
          value={contact.utm[c.field] ?? ""}
          dir="ltr"
          fullWidth={c.field === "landingUrl"}
          onCommit={(v) => utm(c.field, v)}
        />
      ))}
    </div>
  );
}

/** Combined form kept for any caller that still wants the old all-in-one
 *  rendering (e.g. legacy edit dialogs). The drawer panel uses the
 *  per-section components above instead. */
export function ContactDetailsForm({
  contact,
  customFields = [],
  onSave,
}: {
  contact: Contact;
  customFields?: CustomFieldDef[];
  onSave: (patch: Partial<ContactInput>) => void;
}) {
  return (
    <div className="space-y-3">
      <MainContactDetailsForm contact={contact} onSave={onSave} />
      <GroupHeading>שדות מותאמים אישית</GroupHeading>
      <ContactCustomFieldsForm
        contact={contact}
        customFields={customFields}
        onSave={onSave}
      />
      <GroupHeading>כתובת</GroupHeading>
      <ContactAddressForm contact={contact} onSave={onSave} />
      <GroupHeading>פרטי חשבון בנק</GroupHeading>
      <ContactBankDetailsForm contact={contact} onSave={onSave} />
      <GroupHeading>שיווק</GroupHeading>
      <ContactMarketingForm contact={contact} onSave={onSave} />
    </div>
  );
}
