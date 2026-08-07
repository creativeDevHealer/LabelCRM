"use client";

import * as React from "react";
import {
  updateSystemSettingsAction,
  uploadLogoAction,
} from "@/app/dashboard/settings/actions";
import type { SystemSettings } from "@/lib/db/settings-types";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { SpinnerIcon } from "@/components/icons";
import { AvatarCropDialog } from "@/components/ui/AvatarCropDialog";
import { AVATAR_ACCEPT, avatarFileError } from "@/lib/avatar-image";

export function GeneralTab({ initial }: { initial: SystemSettings }) {
  // `settings` = the live draft the form binds to.
  // `saved`    = the last successfully persisted snapshot.
  // Dirty is derived from the two: the Save button stays disabled when
  // nothing has changed since the last save (or since initial load).
  const [settings, setSettings] = React.useState<SystemSettings>(initial);
  const [saved, setSaved] = React.useState<SystemSettings>(initial);
  const [saving, setSaving] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [savedAt, setSavedAt] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  // Comparing the editable fields only — `updatedAt` is server-managed
  // and would otherwise always show as dirty after a save.
  const dirty = React.useMemo(() => {
    const fields: (keyof Omit<SystemSettings, "updatedAt">)[] = [
      "logoUrl",
      "companyName",
      "businessId",
      "phone",
      "email",
      "city",
      "address",
      "postalCode",
    ];
    return fields.some((k) => settings[k] !== saved[k]);
  }, [settings, saved]);

  const updateField = (
    key: keyof Omit<SystemSettings, "updatedAt">,
    value: string,
  ) => setSettings((s) => ({ ...s, [key]: value }));

  /* -------------------------------------------------------------------
   * Validation — per-field rules, surfaced as inline errors below
   * each input. Errors only render after the user has touched the
   * field OR clicked Save once (so a freshly-loaded form doesn't
   * scream red at the user on first render).
   * ----------------------------------------------------------------- */
  type FieldKey =
    | "companyName"
    | "businessId"
    | "phone"
    | "email"
    | "postalCode";

  const [touched, setTouched] = React.useState<Record<FieldKey, boolean>>({
    companyName: false,
    businessId: false,
    phone: false,
    email: false,
    postalCode: false,
  });
  const [attemptedSave, setAttemptedSave] = React.useState(false);

  const errors = React.useMemo<Partial<Record<FieldKey, string>>>(() => {
    const out: Partial<Record<FieldKey, string>> = {};

    // Company name — required. Empty / whitespace-only fails.
    if (!settings.companyName.trim()) {
      out.companyName = "שדה חובה";
    } else if (settings.companyName.trim().length < 2) {
      out.companyName = "שם קצר מדי";
    }

    // Israeli ח.פ / ע.מ — exactly 9 digits when present. Optional.
    const bid = settings.businessId.trim();
    if (bid && !/^\d{9}$/.test(bid)) {
      out.businessId = "מספר ח.פ / ע.מ חייב להיות 9 ספרות";
    }

    // Israeli phone — accept 9-10 digits with optional dashes / spaces
    // / leading +972. Optional.
    const phoneDigits = settings.phone.replace(/[\s\-()]/g, "");
    if (phoneDigits) {
      const ok =
        /^0\d{8,9}$/.test(phoneDigits) || /^\+9725\d{8}$/.test(phoneDigits);
      if (!ok) {
        out.phone = "מספר טלפון לא תקין";
      }
    }

    // Email — basic format check. Optional.
    const em = settings.email.trim();
    if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
      out.email = "כתובת אימייל לא תקינה";
    }

    // Israeli postal code — 5 or 7 digits when present. Optional.
    const pc = settings.postalCode.replace(/\s/g, "");
    if (pc && !/^\d{5}(\d{2})?$/.test(pc)) {
      out.postalCode = "מיקוד חייב להיות 5 או 7 ספרות";
    }

    return out;
  }, [settings]);

  const hasErrors = Object.keys(errors).length > 0;

  /** Show an error iff it exists AND the field was touched (or a save
   *  attempt fired). Keeps the form quiet until the user engaged. */
  const visibleError = (k: FieldKey): string | undefined =>
    touched[k] || attemptedSave ? errors[k] : undefined;

  const markTouched = (k: FieldKey) =>
    setTouched((t) => (t[k] ? t : { ...t, [k]: true }));

  const handleSave = async () => {
    // First click on Save flips all error chips visible — so a user
    // who hadn't blurred any field still sees what's wrong before
    // the action fires.
    setAttemptedSave(true);
    if (hasErrors) {
      setError("נא לתקן את השדות המסומנים");
      return;
    }
    setSaving(true);
    setError(null);
    const res = await updateSystemSettingsAction({
      logoUrl: settings.logoUrl,
      companyName: settings.companyName,
      businessId: settings.businessId,
      phone: settings.phone,
      email: settings.email,
      city: settings.city,
      address: settings.address,
      postalCode: settings.postalCode,
    });
    setSaving(false);
    if (res.error || !res.data) {
      setError(res.error ?? "שמירה נכשלה");
      return;
    }
    setSettings(res.data);
    setSaved(res.data);
    setSavedAt(Date.now());
  };

  // Logo picker now funnels through the shared AvatarCropDialog so
  // the user can frame the logo to fit the square display container
  // (h-24 w-24 rounded-2xl) before upload — same UX as the user /
  // team-member avatar uploads. Picking a file opens the cropper;
  // only the cropped Blob hits the server.
  const [logoCropSrc, setLogoCropSrc] = React.useState<string | null>(null);

  React.useEffect(() => {
    return () => {
      if (logoCropSrc) URL.revokeObjectURL(logoCropSrc);
    };
  }, [logoCropSrc]);

  const handleLogoFile = (file: File) => {
    setError(null);
    setLogoCropSrc(URL.createObjectURL(file));
  };

  const handleLogoCropConfirm = async (blob: Blob) => {
    setError(null);
    setUploading(true);
    // Wrap as File so the server's `instanceof File` check passes
    // (same pattern as ProfileView + NewUserDialog avatar uploads).
    const file = new File([blob], "logo.jpg", { type: "image/jpeg" });
    const fd = new FormData();
    fd.append("file", file);
    const res = await uploadLogoAction(fd);
    setUploading(false);
    if (res.error || !res.url) {
      setError(res.error ?? "העלאת הלוגו נכשלה");
      return;
    }
    setSettings((s) => ({ ...s, logoUrl: res.url! }));
    if (logoCropSrc) URL.revokeObjectURL(logoCropSrc);
    setLogoCropSrc(null);
  };

  return (
    <div className="space-y-6 p-4 sm:p-8">
      <header className="border-b border-[var(--color-border-soft)] pb-4 text-right">
        <h2 className="text-[20px] font-bold text-[var(--color-fg)]">
          הגדרות כלליות
        </h2>
      </header>

      <div className="rounded-2xl border border-[var(--color-border-soft)] p-4 sm:p-6">
        {/* Logo card */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6 sm:gap-6">
          <label className="relative flex h-24 w-24 cursor-pointer items-center justify-center rounded-2xl border-2 border-dashed border-[var(--color-border)] bg-[var(--color-bg-soft)] text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-primary-bg)]/50">
            {settings.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={settings.logoUrl}
                alt=""
                className="h-full w-full rounded-2xl object-contain"
              />
            ) : (
              !uploading && <UploadCloudGlyph />
            )}
            {/* Spinner overlay while the upload is in flight — sits
                on top of the placeholder (or current logo) so the
                user gets a clear "uploading" signal across the
                system, matching the avatar spinners in the profile
                and team-member dialogs. */}
            {uploading && (
              <span className="pointer-events-none absolute inset-0 grid place-items-center rounded-2xl bg-white/70 text-[var(--color-primary-strong)]">
                <SpinnerIcon size={22} />
              </span>
            )}
            <input
              type="file"
              accept={AVATAR_ACCEPT}
              className="hidden"
              disabled={uploading}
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
                handleLogoFile(f);
                // Reset so picking the same file twice still fires.
                e.target.value = "";
              }}
            />
          </label>
          <AvatarCropDialog
            open={logoCropSrc !== null}
            src={logoCropSrc}
            saving={uploading}
            title="חיתוך לוגו"
            onCancel={() => {
              if (logoCropSrc) URL.revokeObjectURL(logoCropSrc);
              setLogoCropSrc(null);
            }}
            onCrop={handleLogoCropConfirm}
          />
          <div className="min-w-0 flex-1 text-right">
            <h3 className="text-[15px] font-bold text-[var(--color-fg)]">
              לוגו חברה
            </h3>
            <p className="mt-1 text-[13px] text-[var(--color-fg-muted)]">
              לוגו החברה יופיע בראש התפריט הראשי של המערכת, על גבי הצעות
              מחיר ומסמכים מופקים.
            </p>
            <p className="mt-2 text-[12px] text-[var(--color-fg-subtle)]">
              פורמטים נתמכים: PNG, JPG, SVG. גודל מומלץ: 400x400 פיקסלים.
            </p>
          </div>
        </div>

        {/* Business details */}
        <div className="border-t border-[var(--color-border-soft)] pt-6">
          <h3 className="mb-4 text-right text-[15px] font-bold text-[var(--color-fg)]">
            פרטי העסק בסיסיים
          </h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="שם העסק/החברה" error={visibleError("companyName")}>
              <IconInput
                value={settings.companyName}
                onChange={(v) => updateField("companyName", v)}
                onBlur={() => markTouched("companyName")}
                placeholder="החברה שלי בע״מ"
                icon={<BuildingGlyph />}
                invalid={!!visibleError("companyName")}
              />
            </Field>
            <Field label="ח.פ / ע.מ" error={visibleError("businessId")}>
              <IconInput
                value={settings.businessId}
                onChange={(v) => updateField("businessId", v)}
                onBlur={() => markTouched("businessId")}
                placeholder="123456789"
                icon={<HashGlyph />}
                ltr
                invalid={!!visibleError("businessId")}
              />
            </Field>
            <Field label="טלפון" error={visibleError("phone")}>
              <IconInput
                value={settings.phone}
                onChange={(v) => updateField("phone", v)}
                onBlur={() => markTouched("phone")}
                placeholder="05X-XXXXXXX"
                icon={<PhoneGlyph />}
                inputType="tel"
                ltr
                invalid={!!visibleError("phone")}
              />
            </Field>
            <Field label="מייל" error={visibleError("email")}>
              <IconInput
                value={settings.email}
                onChange={(v) => updateField("email", v)}
                onBlur={() => markTouched("email")}
                placeholder="mymail@mail.com"
                icon={<MailGlyph />}
                inputType="email"
                ltr
                invalid={!!visibleError("email")}
              />
            </Field>
            <Field label="עיר">
              <IconInput
                value={settings.city}
                onChange={(v) => updateField("city", v)}
                placeholder="עיר"
                icon={<MapPinGlyph />}
              />
            </Field>
            <Field label="כתובת">
              <IconInput
                value={settings.address}
                onChange={(v) => updateField("address", v)}
                placeholder="כתובת"
                icon={<HomeGlyph />}
              />
            </Field>
            <Field label="מיקוד" error={visibleError("postalCode")}>
              <IconInput
                value={settings.postalCode}
                onChange={(v) => updateField("postalCode", v)}
                onBlur={() => markTouched("postalCode")}
                placeholder="מיקוד"
                icon={<MailboxGlyph />}
                ltr
                invalid={!!visibleError("postalCode")}
              />
            </Field>
          </div>
        </div>
      </div>

      {/* DOM order swap: the status message comes FIRST (visual right,
          RTL start) and the save button SECOND (visual left, RTL end).
          With justify-between, this puts the button flush on the row's
          inline-end edge — left-aligned per the design. */}
      <div className="flex items-center justify-between">
        {error ? (
          <span className="text-[13px] font-medium text-[#FF2056]">
            {error}
          </span>
        ) : savedAt && !dirty ? (
          <span className="text-[13px] font-medium text-[var(--color-primary-strong)]">
            השינויים נשמרו
          </span>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => void handleSave()}
          /* Don't pre-emptively disable Save while errors aren't yet
             visible — the user may not realize WHY the button is
             dead. Let them click once; that flips errors visible
             via `attemptedSave` and surfaces the real reason. */
          disabled={
            saving || uploading || !dirty || (attemptedSave && hasErrors)
          }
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

function Field({
  label,
  children,
  error,
}: {
  label: string;
  children: React.ReactNode;
  /** Inline validation message rendered below the input. When set,
   *  the field reads as invalid (sr-only `aria-invalid` is left to
   *  the wrapped input via the IconInput `invalid` prop). */
  error?: string;
}) {
  return (
    <label className="block text-right">
      <span className="mb-1.5 block text-[12.5px] font-medium text-[var(--color-fg-muted)]">
        {label}
      </span>
      {children}
      {error && (
        <span className="mt-1 block text-[12px] font-medium text-[#FF2056]">
          {error}
        </span>
      )}
    </label>
  );
}

/**
 * Soft-gray pill input with a leading icon pinned to the visual right
 * (RTL start). Mirrors the onboarding `<Input startIcon>` look — clean
 * placeholder alignment, focus ring around the whole pill, LTR content
 * direction for emails / phones / IDs so the values read naturally.
 */
function IconInput({
  value,
  onChange,
  onBlur,
  placeholder,
  icon,
  inputType = "text",
  ltr = false,
  invalid = false,
}: {
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  placeholder: string;
  icon: React.ReactNode;
  inputType?: "text" | "email" | "tel";
  ltr?: boolean;
  /** Renders a red ring + sets aria-invalid. Combine with the
   *  matching Field `error` message for the full chrome. */
  invalid?: boolean;
}) {
  return (
    <div
      className={[
        "relative h-11 rounded-xl bg-[var(--color-bg-soft)] transition-shadow",
        invalid
          ? "ring-1 ring-[#FF2056] focus-within:ring-[#FF2056]"
          : "focus-within:ring-1 focus-within:ring-[var(--color-primary)]",
      ].join(" ")}
    >
      <span className="pointer-events-none absolute inset-y-0 right-3 z-10 flex items-center text-[var(--color-fg-subtle)]">
        {icon}
      </span>
      <input
        dir={ltr ? "ltr" : undefined}
        type={inputType === "email" ? "email" : "text"}
        inputMode={inputType === "tel" ? "tel" : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        className="h-full w-full rounded-xl bg-transparent pl-3 pr-10 text-[14px] text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)]"
      />
    </div>
  );
}

function HashGlyph() {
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
      <path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18" />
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

function BuildingGlyph() {
  // Office tower — for the company-name field.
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
      <rect x="4" y="3" width="16" height="18" rx="1.5" />
      <path d="M8 7h2M14 7h2M8 11h2M14 11h2M8 15h2M14 15h2M10 21v-3h4v3" />
    </svg>
  );
}

function MapPinGlyph() {
  // Pin marker — for the city field.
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
      <path d="M20 10c0 7-8 13-8 13s-8-6-8-13a8 8 0 0 1 16 0z" />
      <circle cx="12" cy="10" r="3" />
    </svg>
  );
}

function HomeGlyph() {
  // House — for the address field.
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
      <path d="m3 11 9-8 9 8v9a2 2 0 0 1-2 2h-4v-7h-6v7H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}

function MailboxGlyph() {
  // Price-tag glyph — postal code is a short numeric identifier, and
  // "labelled tag" reads more naturally for that than a second envelope
  // variant did. Doesn't collide visually with mail (envelope) or city
  // (pin marker) elsewhere in the form.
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
      <path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <circle cx="7" cy="7" r="1.6" />
    </svg>
  );
}

function UploadCloudGlyph() {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 16.5A4.5 4.5 0 0 0 17 8h-1.26A8 8 0 1 0 4 16.5" />
      <path d="m12 12 4 4M12 12l-4 4M12 12v9" />
    </svg>
  );
}
