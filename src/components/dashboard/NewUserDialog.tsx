"use client";

import * as React from "react";
import { SpinnerIcon } from "@/components/icons";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { Dropdown } from "@/components/ui/Dropdown";
import { AvatarCropDialog } from "@/components/ui/AvatarCropDialog";
import { AVATAR_ACCEPT, avatarFileError } from "@/lib/avatar-image";
import {
  PERMISSION_MODULES,
  summarizeRoleAccess,
  type PermissionModuleKey,
  type TeamMember,
  type TeamRole,
} from "@/lib/db/team-types";
import {
  resendVerificationEmailAction,
  uploadAvatarAction,
} from "@/app/dashboard/users/actions";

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
  currentUserEmail = "",
  onCancelInvitation,
  onRemove,
}: {
  initial: TeamMember | null;
  roles: TeamRole[];
  onClose: () => void;
  /** BUG-005 — shown as "בטל הזמנה" in edit mode for an invitee who has
   *  not joined. Takes precedence over `onRemove`. */
  onCancelInvitation?: () => void;
  /** BUG-005 — shown as "הסר משתמש" in edit mode. Omit for rows the
   *  caller may not remove. */
  onRemove?: () => void;
  onSave: (input: {
    fullName: string;
    email: string;
    phone: string;
    avatarUrl: string;
    roleId: string | null;
    roleName: string;
  }) => Promise<{ error?: string } | void>;
  /** Auth email of the currently signed-in user. When `initial.email`
   *  matches it, we treat this row as the workspace admin: the role
   *  selector is locked (admin role isn't editable from here), and on
   *  save we'll mirror full_name + avatar back to the profile row so
   *  the header avatar / profile page stay in sync. */
  currentUserEmail?: string;
}) {
  const isEdit = !!initial;
  // True when this dialog is editing the workspace owner's own
  // team_members row. Compared case-insensitively because emails are
  // case-insensitive in practice. Empty currentUserEmail (e.g. layout
  // didn't pass it) collapses to "never admin" — safer default than
  // accidentally locking a regular row.
  const isAdminRow =
    isEdit &&
    !!currentUserEmail &&
    !!initial?.email &&
    initial.email.trim().toLowerCase() === currentUserEmail.trim().toLowerCase();
  const [fullName, setFullName] = React.useState(initial?.fullName ?? "");
  const [email, setEmail] = React.useState(initial?.email ?? "");
  const [phone, setPhone] = React.useState(initial?.phone ?? "");
  const [avatarUrl, setAvatarUrl] = React.useState(initial?.avatarUrl ?? "");
  const [roleId, setRoleId] = React.useState<string>(initial?.roleId ?? "");
  const [submitting, setSubmitting] = React.useState(false);
  const [uploadingAvatar, setUploadingAvatar] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  /**
   * Avatar picker now funnels through the shared crop dialog: the
   * user picks a file, we open the cropper with a blob URL, and only
   * the cropped Blob hits Supabase Storage (avatars bucket). The
   * returned public URL survives reload, lives in
   * `team_members.avatar_url`, and renders directly in `<img>`.
   */
  const [cropSrc, setCropSrc] = React.useState<string | null>(null);

  React.useEffect(() => {
    return () => {
      if (cropSrc) URL.revokeObjectURL(cropSrc);
    };
  }, [cropSrc]);

  const handleAvatarFile = (file: File) => {
    setError(null);
    setCropSrc(URL.createObjectURL(file));
  };

  const handleCropConfirm = async (blob: Blob) => {
    setError(null);
    setUploadingAvatar(true);
    // Wrap as a File so the server's `instanceof File` check passes.
    const file = new File([blob], "avatar.jpg", { type: "image/jpeg" });
    const fd = new FormData();
    fd.append("file", file);
    const res = await uploadAvatarAction(fd);
    setUploadingAvatar(false);
    if (res.error || !res.url) {
      setError(res.error ?? "העלאת התמונה נכשלה");
      return;
    }
    setAvatarUrl(res.url);
    if (cropSrc) URL.revokeObjectURL(cropSrc);
    setCropSrc(null);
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
    // Spec 11.2 — Email and Phone are MANDATORY for every user.
    // Validate format too so a typo like "user" can't slip through.
    const emailValue = email.trim();
    if (!emailValue) {
      setError("יש להזין כתובת אימייל (שדה חובה)");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) {
      setError("כתובת האימייל אינה תקינה");
      return;
    }
    const phoneValue = phone.trim();
    if (!phoneValue) {
      setError("יש להזין מספר טלפון (שדה חובה)");
      return;
    }
    if (phoneValue.replace(/\D/g, "").length < 7) {
      setError("מספר הטלפון אינו תקין");
      return;
    }
    setSubmitting(true);
    const result = await onSave({
      fullName: fullName.trim(),
      email: emailValue,
      phone: phoneValue,
      avatarUrl,
      roleId: roleId || null,
      roleName: selectedRole?.name ?? "",
    });
    setSubmitting(false);
    if (result && "error" in result && result.error) setError(result.error);
  };

  // Spec 11.3 — resend verification UX. Disabled while editing a
  // brand-new user (no id yet) and rate-limited for 60s after a click.
  const [resending, setResending] = React.useState(false);
  const [resendCooldownUntil, setResendCooldownUntil] = React.useState<
    number | null
  >(null);
  const [resendFlash, setResendFlash] = React.useState<string | null>(null);
  // Tick once a second while the cooldown is active so the button
  // label / disabled state updates.
  const [, setNowTick] = React.useState(0);
  React.useEffect(() => {
    if (!resendCooldownUntil) return;
    const id = setInterval(() => setNowTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [resendCooldownUntil]);
  const resendDisabled =
    !initial?.id ||
    initial?.invitationAccepted === true ||
    resending ||
    (resendCooldownUntil !== null && Date.now() < resendCooldownUntil);
  const cooldownLeft = resendCooldownUntil
    ? Math.max(0, Math.ceil((resendCooldownUntil - Date.now()) / 1000))
    : 0;
  const handleResendVerification = async () => {
    if (!initial?.id) return;
    setResending(true);
    setResendFlash(null);
    const res = await resendVerificationEmailAction(initial.id);
    setResending(false);
    if (res.error) {
      setResendFlash(res.error);
      return;
    }
    setResendCooldownUntil(Date.now() + 60_000);
    // Spec 11.3 — the action returns a `mode` flag telling us
    // whether Supabase resent the existing signup confirmation
    // ("resend") or sent a fresh invite that created the auth user
    // ("invite"). The admin gets to know which one actually went
    // out instead of a generic "sent" flash.
    setResendFlash(
      res.mode === "invite"
        ? "ההזמנה נשלחה — בקש מהמשתמש לבדוק את תיבת הדואר ולסיים הרשמה."
        : "אימייל אימות נשלח — בדוק את תיבת הדואר.",
    );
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
        className="dialog-anim-card flex max-h-[92dvh] w-full max-w-[640px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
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

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-6 sm:px-6">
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
                accept={AVATAR_ACCEPT}
                className="hidden"
                disabled={uploadingAvatar}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const problem = avatarFileError(f);
                  if (problem) {
                    setError(problem);
                    e.target.value = "";
                    return;
                  }
                  setError(null);
                  handleAvatarFile(f);
                  // Reset the input so picking the same file twice still
                  // fires `onChange` (browsers skip the event when the
                  // file value hasn't changed).
                  e.target.value = "";
                }}
              />
            </label>
          </div>
          <AvatarCropDialog
            open={cropSrc !== null}
            src={cropSrc}
            saving={uploadingAvatar}
            onCancel={() => {
              if (cropSrc) URL.revokeObjectURL(cropSrc);
              setCropSrc(null);
            }}
            onCrop={handleCropConfirm}
          />

          {/* Two-column form. Email + Phone are marked required per
              spec 11.2; the asterisk is a visual affordance — the
              actual blocking validation runs in `submit()`. */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="שם מלא">
              <input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="לדוגמה: אדיר מנחם"
                className={INPUT_CLS}
              />
            </Field>
            <Field label="אימייל" required>
              <IconInput
                value={email}
                onChange={setEmail}
                placeholder="email@example.com"
                icon={<MailGlyph />}
                type="email"
                /* Admin's own email IS their auth login email — they
                   can't change it from this dialog (requires Supabase
                   admin to update auth.users.email). Lock the field
                   so the user doesn't think a save would do anything. */
                disabled={isAdminRow}
              />
            </Field>
            <Field label="טלפון" required>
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
                /* Workspace admin can't demote themselves from the
                   members grid — the role is locked. Demotion (if it
                   ever becomes a thing) needs to live in a dedicated
                   "transfer ownership" flow, not the regular edit
                   dialog. */
                disabled={isAdminRow}
              />
            </Field>
          </div>

          {/* Invitation status + resend for existing team members. */}
          {isEdit && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--color-border-soft)] bg-white px-4 py-3">
              <div className="flex items-center gap-2.5">
                <MailGlyph />
                <span className="text-[13px] font-medium text-[var(--color-fg)]">
                  סטטוס הזמנה:
                </span>
                {initial?.invitationAccepted ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#D1FADF] px-2.5 py-1 text-[12px] font-semibold text-[#027A48]">
                    <CheckTinyGlyph />
                    התקבלה
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3C7] px-2.5 py-1 text-[12px] font-semibold text-[#92400E]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B]" />
                    ממתינה
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {resendFlash && (
                  <span className="text-[12px] font-medium text-[var(--color-fg-muted)]">
                    {resendFlash}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleResendVerification}
                  disabled={resendDisabled}
                  aria-busy={resending || undefined}
                  className="relative inline-flex h-9 items-center rounded-lg border border-[var(--color-border)] bg-white px-3 text-[12.5px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className={resending ? "invisible" : ""}>
                    {initial?.invitationAccepted
                      ? "ההזמנה התקבלה"
                      : cooldownLeft > 0
                        ? `שלח שוב (${cooldownLeft}ש׳)`
                        : "שלח הזמנה שוב"}
                  </span>
                  <ButtonSpinner loading={resending} size={14} />
                </button>
              </div>
            </div>
          )}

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

        <div className="flex flex-wrap items-center justify-end gap-4 border-t border-[var(--color-border-soft)] px-6 py-4">
          {/* BUG-005 — the destructive action for an existing row: withdraw
              a pending invitation, or remove a member. Never offered on the
              owner's own row (the caller passes neither for it). */}
          {isEdit && !isAdminRow && (onCancelInvitation || onRemove) && (
            <button
              type="button"
              onClick={onCancelInvitation ?? onRemove}
              className="me-auto text-[13.5px] font-semibold text-[#FF2056] transition-opacity hover:opacity-80"
            >
              {onCancelInvitation ? "בטל הזמנה" : "הסר משתמש"}
            </button>
          )}
          {error && (
            <span
              className={[
                "text-[13px] font-medium text-[#FF2056]",
                isEdit && !isAdminRow && (onCancelInvitation || onRemove)
                  ? ""
                  : "me-auto",
              ].join(" ")}
            >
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
            aria-busy={submitting || undefined}
            className="relative h-11 rounded-2xl bg-[#0F1115] px-6 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <span className={submitting ? "invisible" : ""}>
              שמירת משתמש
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
  disabled = false,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  icon: React.ReactNode;
  type?: "text" | "email" | "tel";
  disabled?: boolean;
}) {
  return (
    <div
      className={[
        "relative h-11 rounded-xl bg-[var(--color-bg-soft)] transition-shadow",
        disabled ? "opacity-60" : "focus-within:ring-1 focus-within:ring-[var(--color-primary)]",
      ].join(" ")}
    >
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
        disabled={disabled}
        className="h-full w-full rounded-xl bg-transparent pl-3 pr-10 text-[14px] text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)] disabled:cursor-not-allowed"
      />
    </div>
  );
}

function Field({
  label,
  children,
  required = false,
}: {
  label: string;
  children: React.ReactNode;
  /** Spec 11.2 — required-field affordance. Renders a red asterisk
   *  after the label; the actual blocking validation lives in the
   *  submit handler. */
  required?: boolean;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[12px] font-medium text-[var(--color-fg-muted)]">
        {label}
        {required && (
          <span
            aria-hidden="true"
            className="ms-1 text-[var(--color-error,#FF2056)]"
          >
            *
          </span>
        )}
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
