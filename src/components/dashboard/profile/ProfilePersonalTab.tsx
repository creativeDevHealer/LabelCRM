"use client";

import * as React from "react";
import { updateProfileAction } from "@/app/dashboard/profile/actions";
import type { Profile } from "@/lib/db/profile";
import { occupationLabel } from "@/lib/occupations";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { Toast, Toaster, useToast } from "@/components/ui/Toast";

type Draft = {
  fullName: string;
  role: string;
  phone: string;
  email: string;
};

function profileToDraft(p: Profile | null, authEmail: string): Draft {
  return {
    fullName: p?.full_name ?? "",
    // No explicit role yet → prefill with the onboarding occupation's
    // Hebrew label (never the raw English slug stored in the DB).
    role: p?.role || occupationLabel(p?.occupation, p?.occupation_other),
    phone: p?.phone ?? "",
    // Email cascade: the profile's cached email column → auth email →
    // empty. We prefer the auth address because that's the canonical
    // login email and the profiles.email column is just a snapshot.
    email: p?.email?.trim() || authEmail,
  };
}

export function ProfilePersonalTab({
  initial,
  authEmail,
  onProfileChange,
}: {
  initial: Profile | null;
  authEmail: string;
  onProfileChange: (next: Profile) => void;
}) {
  const [draft, setDraft] = React.useState<Draft>(() =>
    profileToDraft(initial, authEmail),
  );
  const [saved, setSaved] = React.useState<Draft>(draft);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const { toast, showToast, dismissToast } = useToast();

  // Two status pills mirror the design — they're decorative read-only
  // markers in this personal-profile context; actual active/suspended
  // state lives on team_members for the user-management module.
  const dirty = React.useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(saved),
    [draft, saved],
  );

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    let res: { error?: string };
    try {
      res = await updateProfileAction({
        full_name: draft.fullName.trim(),
        role: draft.role.trim(),
        phone: draft.phone.trim(),
        email: draft.email.trim(),
      });
    } catch {
      // The action never answered (network drop) — say so instead of
      // leaving the spinner running forever.
      res = { error: "שמירת השינויים נכשלה. נסו שוב." };
    }
    setSaving(false);
    if (res.error) {
      setError(res.error);
      showToast({ message: res.error, variant: "error" });
      return;
    }
    setSaved(draft);
    showToast("השינויים נשמרו בהצלחה");
    if (initial) {
      onProfileChange({
        ...initial,
        full_name: draft.fullName,
        role: draft.role,
        phone: draft.phone,
        email: draft.email,
      });
    }
  };

  return (
    <div className="space-y-6 p-4 sm:p-8">
      <Toaster>
        {toast && <Toast {...toast} onDismiss={dismissToast} />}
      </Toaster>
      <header className="border-b border-[var(--color-border-soft)] pb-4 text-right">
        <h2 className="text-[20px] font-bold text-[var(--color-fg)]">
          פרטים אישיים
        </h2>
      </header>

      <div className="rounded-2xl border border-[var(--color-border-soft)] p-4 sm:p-6">
        <h3 className="mb-4 text-right text-[15px] font-bold text-[var(--color-fg)]">
          פרטי העסק בסיסיים
        </h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="שם מלא">
            <input
              value={draft.fullName}
              onChange={(e) => set({ fullName: e.target.value })}
              placeholder="ישראל ישראלי"
              className={INPUT_CLS}
            />
          </Field>
          <Field label="תפקיד">
            <input
              value={draft.role}
              onChange={(e) => set({ role: e.target.value })}
              placeholder="שירות לקוחות"
              className={INPUT_CLS}
            />
          </Field>
          <Field label="טלפון">
            <input
              dir="ltr"
              value={draft.phone}
              onChange={(e) => set({ phone: e.target.value })}
              placeholder="05X-XXXXXXX"
              className={INPUT_CLS}
            />
          </Field>
          <Field label="מייל">
            {/* The email shown here is the auth login email. Changing
                it requires Supabase admin tooling (auth.users.email)
                so the field is locked — the user can see what their
                login email is, but the personal-details form can't
                rotate it. Future "change email" flow would live in
                the Security tab with re-auth + confirmation email. */}
            <input
              dir="ltr"
              value={draft.email}
              disabled
              readOnly
              placeholder="mymail@mail.com"
              className={`${INPUT_CLS} cursor-not-allowed opacity-60`}
            />
          </Field>
        </div>

      </div>

      {/* Save row */}
      <div className="flex items-center justify-between">
        {/* Success is confirmed by the toast; a failure also stays here
            after the toast fades. */}
        {error ? (
          <span role="alert" className="text-[13px] font-medium text-[#FF2056]">
            {error}
          </span>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving || !dirty}
          aria-busy={saving || undefined}
          className="relative inline-flex h-11 items-center gap-2 rounded-2xl bg-[#0F1115] px-6 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span className={saving ? "invisible" : ""}>שמירת שינויים</span>
          <ButtonSpinner loading={saving} />
        </button>
      </div>
    </div>
  );
}

const INPUT_CLS =
  "h-11 w-full rounded-xl bg-white px-4 text-right text-[14px] outline-none ring-1 ring-[var(--color-border-soft)] placeholder:text-[var(--color-fg-subtle)] focus:ring-1 focus:ring-[var(--color-primary)]";

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block text-right">
      <span className="mb-1.5 block text-[12.5px] font-medium text-[var(--color-fg-muted)]">
        {label}
      </span>
      {children}
    </label>
  );
}

