"use client";

import * as React from "react";
import { Dropdown } from "@/components/ui/Dropdown";
import {
  PERMISSION_MODULES,
  summarizeRoleAccess,
  type PermissionModuleKey,
  type TeamMember,
  type TeamRole,
} from "@/lib/db/team-types";
import { uploadAvatarAction } from "@/app/dashboard/users/actions";

/**
 * Add / edit a team member. Avatar is a placeholder upload square — the
 * actual file flow plumbs the URL through `avatarUrl`; keep the input
 * read-only for now (matches the design which shows the placeholder).
 *
 * Access chips below the form are READ-ONLY. They show the access the
 * chosen role grants — actual editing of that matrix lives in the
 * "ניהול תפקידים" dialog per the design footnote.
 */
export function NewUserDialog({
  initial,
  roles,
  onClose,
  onSave,
}: {
  initial: TeamMember | null;
  roles: TeamRole[];
  onClose: () => void;
  onSave: (input: {
    fullName: string;
    email: string;
    phone: string;
    avatarUrl: string;
    roleId: string | null;
    roleName: string;
  }) => Promise<{ error?: string } | void>;
}) {
  const isEdit = !!initial;
  const [fullName, setFullName] = React.useState(initial?.fullName ?? "");
  const [email, setEmail] = React.useState(initial?.email ?? "");
  const [phone, setPhone] = React.useState(initial?.phone ?? "");
  const [avatarUrl, setAvatarUrl] = React.useState(initial?.avatarUrl ?? "");
  const [roleId, setRoleId] = React.useState<string>(initial?.roleId ?? "");
  const [submitting, setSubmitting] = React.useState(false);
  const [uploadingAvatar, setUploadingAvatar] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  /**
   * Avatar picker handler. Uploads the chosen file to the `avatars`
   * Supabase Storage bucket via the server action and stores the
   * returned public URL — that URL survives reload, lives in the
   * `team_members.avatar_url` column, and renders directly in `<img>`.
   */
  const handleAvatarPick = async (file: File) => {
    setError(null);
    setUploadingAvatar(true);
    const fd = new FormData();
    fd.append("file", file);
    const res = await uploadAvatarAction(fd);
    setUploadingAvatar(false);
    if (res.error || !res.url) {
      setError(res.error ?? "העלאת התמונה נכשלה");
      return;
    }
    setAvatarUrl(res.url);
  };

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const selectedRole = roles.find((r) => r.id === roleId) ?? null;
  const accessChips = summarizeRoleAccess(selectedRole);

  const submit = async () => {
    setError(null);
    if (!fullName.trim()) {
      setError("יש להזין שם מלא");
      return;
    }
    if (!email.trim()) {
      setError("יש להזין אימייל");
      return;
    }
    setSubmitting(true);
    const result = await onSave({
      fullName: fullName.trim(),
      email: email.trim(),
      phone: phone.trim(),
      avatarUrl,
      roleId: roleId || null,
      roleName: selectedRole?.name ?? "",
    });
    setSubmitting(false);
    if (result && "error" in result && result.error) setError(result.error);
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
        className="dialog-anim-card flex w-full max-w-[640px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-8 w-8 place-items-center rounded-full text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]"
          >
            <XGlyph />
          </button>
          <h2 className="flex items-center gap-2 text-[18px] font-bold text-[var(--color-fg)]">
            <span>{isEdit ? "עריכת איש צוות" : "הוספה/עריכה של איש צוות"}</span>
            <PersonGlyph />
          </h2>
        </div>

        <div className="space-y-5 px-6 py-6">
          {/* Avatar upload — clicking anywhere on the square opens the
              picker (the hidden <input> is the label's child). On change
              we upload to Supabase Storage and store the persistent
              public URL, so the avatar survives reload and renders for
              everyone in the workspace. */}
          <div className="flex justify-center">
            <label className="flex cursor-pointer flex-col items-center gap-1">
              <span className="relative grid h-20 w-20 place-items-center overflow-hidden rounded-2xl border-2 border-dashed border-[var(--color-border)] bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]">
                {avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={avatarUrl}
                    alt=""
                    className="h-full w-full rounded-2xl object-cover"
                  />
                ) : (
                  <PersonGlyph size={26} />
                )}
                {uploadingAvatar && (
                  <span className="absolute inset-0 grid place-items-center rounded-2xl bg-white/70 text-[11px] font-semibold text-[var(--color-primary-strong)]">
                    מעלה…
                  </span>
                )}
              </span>
              <span className="text-[12px] font-semibold text-[var(--color-primary-strong)]">
                {uploadingAvatar ? "מעלה תמונה…" : "העלה תמונה"}
              </span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                disabled={uploadingAvatar}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  void handleAvatarPick(f);
                  // Reset the input so picking the same file twice still
                  // fires `onChange` (browsers skip the event when the
                  // file value hasn't changed).
                  e.target.value = "";
                }}
              />
            </label>
          </div>

          {/* Two-column form */}
          <div className="grid grid-cols-2 gap-3">
            <Field label="שם מלא">
              <input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="לדוגמה: אדיר מנחם"
                className={INPUT_CLS}
              />
            </Field>
            <Field label="אימייל">
              <IconInput
                value={email}
                onChange={setEmail}
                placeholder="email@example.com"
                icon={<MailGlyph />}
                type="email"
              />
            </Field>
            <Field label="טלפון">
              <IconInput
                value={phone}
                onChange={setPhone}
                placeholder="05X-XXXXXXX"
                icon={<PhoneGlyph />}
                type="tel"
              />
            </Field>
            <Field label="תפקיד מוגדר">
              <Dropdown
                value={roleId}
                onChange={setRoleId}
                placeholder="בחר תפקיד"
                options={roles.map((r) => ({ value: r.id, label: r.name }))}
              />
            </Field>
          </div>

          {/* Permissions preview (read-only) */}
          <div className="rounded-2xl bg-[var(--color-bg-soft)]/60 px-4 py-4">
            <div className="mb-3 flex items-center gap-2">
              <ShieldGlyph />
              <h3 className="text-[14px] font-bold text-[var(--color-fg)]">
                הרשאות גישה (נקבעות ע״י התפקיד)
              </h3>
            </div>
            {accessChips.length === 0 ? (
              <p className="py-2 text-center text-[12px] text-[var(--color-fg-muted)]">
                בחר תפקיד כדי לראות את ההרשאות
              </p>
            ) : (
              <div className="flex flex-wrap justify-end gap-2">
                {accessChips.map((c) => (
                  <span
                    key={c.module}
                    className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-[12px] font-medium text-[var(--color-fg)] ring-1 ring-[var(--color-border-soft)]"
                  >
                    <CheckTinyGlyph />
                    {moduleLabel(c.module)} ({c.level === "edit" ? "מלא" : "צפייה"})
                  </span>
                ))}
              </div>
            )}
            <p className="mt-3 text-center text-[11.5px] text-[var(--color-fg-muted)]">
              * ההרשאות מנוהלות לפי תפקידים. כדי לערוך הרשאות, לחץ על "ניהול תפקידים" בעמוד הראשי.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-4 border-t border-[var(--color-border-soft)] px-6 py-4">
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
            disabled={submitting || uploadingAvatar}
            className="h-11 rounded-2xl bg-[#0F1115] px-6 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            שמירת משתמש
          </button>
        </div>
      </div>
    </div>
  );
}

const INPUT_CLS =
  "h-11 w-full rounded-xl bg-[var(--color-bg-soft)] px-3 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:ring-1 focus:ring-[var(--color-primary)]";

/**
 * Email / phone field with a leading icon pinned to the visual-right
 * (RTL start). Mirrors the styling of `@/components/ui/Input` used on
 * the onboarding flow — but keeps the soft-gray surface to match the
 * rest of this dialog. The input flows LTR from the left so addresses
 * and phone numbers read naturally; padding on the right (`pr-10`) keeps
 * the typed text clear of the icon, and the focus ring outlines the
 * whole pill on focus.
 */
function IconInput({
  value,
  onChange,
  placeholder,
  icon,
  type = "text",
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  icon: React.ReactNode;
  type?: "text" | "email" | "tel";
}) {
  return (
    <div className="relative h-11 rounded-xl bg-[var(--color-bg-soft)] transition-shadow focus-within:ring-1 focus-within:ring-[var(--color-primary)]">
      <span className="pointer-events-none absolute inset-y-0 right-3 z-10 flex items-center text-[var(--color-fg-subtle)]">
        {icon}
      </span>
      <input
        dir="ltr"
        type={type === "email" ? "email" : "text"}
        inputMode={type === "tel" ? "tel" : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-full w-full rounded-xl bg-transparent pl-3 pr-10 text-[14px] text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)]"
      />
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
      <span className="mb-1.5 block text-[12px] font-medium text-[var(--color-fg-muted)]">
        {label}
      </span>
      {children}
    </label>
  );
}

function moduleLabel(key: PermissionModuleKey): string {
  return PERMISSION_MODULES.find((p) => p.key === key)?.label ?? key;
}

function PersonGlyph({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function MailGlyph() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </svg>
  );
}

function PhoneGlyph() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />
    </svg>
  );
}

function ShieldGlyph() {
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
      className="text-[var(--color-primary-strong)]"
    >
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  );
}

function CheckTinyGlyph() {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="text-[var(--color-primary-strong)]"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function XGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}
