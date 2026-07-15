"use client";

import * as React from "react";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { Dropdown } from "@/components/ui/Dropdown";
import { createInvitationAction } from "@/app/dashboard/teams/actions";

/* ===========================================================================
 * InviteMemberDialog — sends a real invitation email via Resend, creates
 * a `team_invitations` row, and (on accept) joins the invitee to the
 * caller's team via `team_memberships`.
 *
 * Distinct from NewUserDialog, which manipulates the legacy
 * `team_members` directory. NewUserDialog stays in place for editing
 * already-added directory rows; new invitations go through this dialog
 * instead. The two diverge cleanly because they back different tables.
 * ========================================================================= */

export function InviteMemberDialog({
  teamId,
  roles,
  onClose,
  onInvited,
}: {
  teamId: string;
  roles: Array<{ id: string; name: string }>;
  onClose: () => void;
  onInvited: () => void;
}) {
  const [email, setEmail] = React.useState("");
  const [roleId, setRoleId] = React.useState<string>(roles[0]?.id ?? "");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [flash, setFlash] = React.useState<string | null>(null);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function submit() {
    setError(null);
    setFlash(null);
    const value = email.trim();
    if (!value) {
      setError("יש להזין כתובת אימייל");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setError("כתובת האימייל אינה תקינה");
      return;
    }
    setSubmitting(true);
    const res = await createInvitationAction({
      teamId,
      email: value,
      roleId: roleId || null,
    });
    setSubmitting(false);
    if (res.invitation && !res.error) {
      // Happy path — invitation created + email dispatched.
      onInvited();
      onClose();
      return;
    }
    if (res.invitation && res.error) {
      // Created, but email send failed (probably Resend env missing).
      // Surface the URL so the admin can hand-deliver it.
      setFlash(res.error);
      return;
    }
    setError(res.error ?? "שליחת ההזמנה נכשלה");
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex max-h-[92dvh] w-full max-w-[480px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="סגור"
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)] disabled:opacity-50"
          >
            <XGlyph />
          </button>
          <h2 className="text-[17px] font-bold text-[var(--color-fg)]">
            הזמנת חבר/ה לצוות
          </h2>
        </div>

        <div className="space-y-4 overflow-y-auto px-4 py-5 sm:px-6">
          <p className="text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
            נשלח קישור הזמנה בדוא״ל. הקישור תקף ל-14 ימים. לאחר הקבלה החבר/ה
            יצורפ/ת לצוות שלך ויוכל/תוכל לעבור בין הצוותים מתוך הדשבורד.
          </p>

          <label className="block">
            <span className="mb-1 block text-[12px] font-semibold text-[var(--color-fg-muted)]">
              כתובת אימייל
            </span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              dir="ltr"
              placeholder="user@example.com"
              autoFocus
              className="w-full rounded-xl border border-[var(--color-border-soft)] bg-white px-3 py-2 text-[14px] text-[var(--color-fg)] outline-none transition-colors focus:border-[var(--color-primary)]"
            />
          </label>

          {roles.length > 0 && (
            <label className="block">
              <span className="mb-1 block text-[12px] font-semibold text-[var(--color-fg-muted)]">
                תפקיד
              </span>
              <Dropdown
                value={roleId}
                onChange={(v) => setRoleId(v)}
                options={roles.map((r) => ({ value: r.id, label: r.name }))}
                placeholder="בחר תפקיד"
              />
            </label>
          )}

          {error && (
            <p className="rounded-lg bg-[#FFE0E2] px-3 py-2 text-[12px] font-medium text-[var(--color-fg)]">
              {error}
            </p>
          )}
          {flash && (
            <p className="rounded-lg bg-[#FFF7E5] px-3 py-2 text-[12px] font-medium text-[var(--color-fg)]">
              {flash}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] px-4 py-4 sm:px-6">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-full border border-[var(--color-border-soft)] bg-white px-4 py-2 text-[13px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-white disabled:opacity-50"
          >
            ביטול
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={submitting}
            className="relative rounded-full bg-[var(--color-primary)] px-5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:cursor-not-allowed disabled:opacity-70"
          >
            <span className={submitting ? "invisible" : ""}>שליחת הזמנה</span>
            <ButtonSpinner loading={submitting} />
          </button>
        </div>
      </div>
    </div>
  );
}

function XGlyph() {
  return (
    <svg
      width="18"
      height="18"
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
