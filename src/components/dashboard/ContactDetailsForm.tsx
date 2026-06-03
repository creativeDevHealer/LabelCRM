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
  type ContactStatus,
  type ContactType,
  type CustomFieldValue,
} from "@/lib/db/contact-types";
import type { CustomFieldDef } from "@/lib/contacts-view-prefs";

const CONTACT_STATUSES: ContactStatus[] = [
  "חדש",
  "בטיפול",
  "פעיל",
  "אבוד",
  "ללא הצלחה",
  "חוסר רלוונטיות",
];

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
const STATUS_OPTIONS = CONTACT_STATUSES.map((s) => ({ value: s, label: s }));

export function ContactDetailsForm({
  contact,
  customFields = [],
  onSave,
}: {
  contact: Contact;
  customFields?: CustomFieldDef[];
  onSave: (patch: Partial<ContactInput>) => void;
}) {
  const ext = (field: keyof Contact["extendedInfo"], v: string) =>
    onSave({ extendedInfo: { ...contact.extendedInfo, [field]: v } });
  const utm = (field: keyof Contact["utm"], v: string) =>
    onSave({ utm: { ...contact.utm, [field]: v } });
  const custom = (id: string, v: CustomFieldValue) =>
    onSave({ customFields: { ...contact.customFields, [id]: v } });

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <TextRow
        label="שם מלא"
        value={contact.fullName}
        onCommit={(v) => onSave({ fullName: v })}
      />
      <TextRow
        label="שם העסק / החברה"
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
        options={STATUS_OPTIONS}
        onCommit={(v) => onSave({ status: v as ContactStatus })}
      />
      <TextRow
        label="תהליכים מקושרים"
        value={contact.linkedProcesses}
        onCommit={(v) => onSave({ linkedProcesses: v })}
      />
      <DateRow
        label="תאריך יום הולדת"
        value={contact.birthday}
        onCommit={(v) => onSave({ birthday: v })}
      />

      <GroupHeading>כתובת</GroupHeading>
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

      <GroupHeading>פרטי חשבון בנק</GroupHeading>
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

      <GroupHeading>שיווק (UTM)</GroupHeading>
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

      {customFields.length > 0 && (
        <>
          <GroupHeading>שדות מותאמים אישית</GroupHeading>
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
        </>
      )}

    </div>
  );
}
