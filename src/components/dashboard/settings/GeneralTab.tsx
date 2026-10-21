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
import { Toast, Toaster, useToast } from "@/components/ui/Toast";
import {
  FIX_FIELDS_MESSAGE,
  splitValidSettings,
  validateGeneralSettings,
  type GeneralFieldErrors,
  type GeneralFieldKey,
} from "@/lib/settings-validation";

/** Hebrew field names for the "not saved" toast. */
const FIELD_LABEL: Record<GeneralFieldKey, string> = {
  companyName: "שם העסק",
  businessId: "ח.פ / ע.מ",
  phone: "טלפון",
  email: "מייל",
  postalCode: "מיקוד",
};
const FIELD_ORDER: GeneralFieldKey[] = [
  "companyName",
  "businessId",
  "phone",
  "email",
  "postalCode",
];
const fieldId = (k: GeneralFieldKey) => `settings-general-${k}`;

export function GeneralTab({ initial }: { initial: SystemSettings }) {
  // `settings` = the live draft the form binds to.
  // `saved`    = the last successfully persisted snapshot.
  // Dirty is derived from the two: the Save button stays disabled when
  // nothing has changed since the last save (or since initial load).
  const [settings, setSettings] = React.useState<SystemSettings>(initial);
  const [saved, setSaved] = React.useState<SystemSettings>(initial);
  const [saving, setSaving] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const { toast, showToast, dismissToast } = useToast();
  /** Field errors the SERVER returned for the values last sent. Shown until
   *  the user edits that field again. */
  const [serverErrors, setServerErrors] = React.useState<GeneralFieldErrors>(
    {},
  );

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
  ) => {
    setSettings((s) => ({ ...s, [key]: value }));
    setServerErrors((e) => {
      if (!(key in e)) return e;
      const next = { ...e };
      delete next[key as GeneralFieldKey];
      return next;
    });
  };

  /* -------------------------------------------------------------------
   * Validation — per-field rules (shared with the server action in
   * `lib/settings-validation`), surfaced as inline errors below each
   * input. Errors only render after the user has touched the field OR
   * clicked Save once (so a freshly-loaded form doesn't scream red at the
   * user on first render). Errors the server returned always show.
   * ----------------------------------------------------------------- */
  type FieldKey = GeneralFieldKey;

  const [touched, setTouched] = React.useState<Record<FieldKey, boolean>>({
    companyName: false,
    businessId: false,
    phone: false,
    email: false,
    postalCode: false,
  });
  const [attemptedSave, setAttemptedSave] = React.useState(false);

  const errors = React.useMemo<GeneralFieldErrors>(
    () => ({ ...validateGeneralSettings(settings), ...serverErrors }),
    [settings, serverErrors],
  );

  const hasErrors = Object.keys(errors).length > 0;

  /** Show an error iff it exists AND the field was touched (or a save
   *  attempt fired). Keeps the form quiet until the user engaged. */
  const visibleError = (k: FieldKey): string | undefined =>
    touched[k] || attemptedSave || serverErrors[k] ? errors[k] : undefined;

  const markTouched = (k: FieldKey) =>
    setTouched((t) => (t[k] ? t : { ...t, [k]: true }));

  const focusField = (k: FieldKey) => {
    const el = document.getElementById(fieldId(k));
    if (el instanceof HTMLInputElement) {
      el.focus();
      el.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  };

  /** Toast text naming the fields that did NOT save. */
  const notSavedMessage = (bad: FieldKey[], somethingSaved: boolean) => {
    if (bad.length === 1 && bad[0] === "email") {
      return somethingSaved
        ? "שאר השינויים נשמרו. כתובת מייל לא תקינה — המייל לא נשמר"
        : "כתובת מייל לא תקינה — השינויים לא נשמרו";
    }
    const names = bad.map((k) => FIELD_LABEL[k]).join(", ");
    return somethingSaved
      ? `שאר השינויים נשמרו. יש לתקן: ${names}`
      : `השינויים לא נשמרו. יש לתקן: ${names}`;
  };

  /*
   * BUG-006 — this used to be all-or-nothing: ONE invalid field (typically
   * the email) aborted the whole save, the only feedback was a small line of
   * text by the button, and nothing told the user that their OTHER edits
   * had not been stored either — so after a refresh everything was gone.
   *
   * Now: the valid fields are saved, the invalid ones stay in the form,
   * marked red, focused, and named in an error toast; a success toast
   * confirms a full save. The server validates the same rules and returns
   * per-field errors, and any thrown failure surfaces as an error instead
   * of leaving the spinner running.
   */
  const handleSave = async () => {
    // First click on Save flips all error chips visible — so a user
    // who hadn't blurred any field still sees what's wrong before
    // the action fires.
    setAttemptedSave(true);
    const draft = {
      logoUrl: settings.logoUrl,
      companyName: settings.companyName,
      businessId: settings.businessId,
      phone: settings.phone,
      email: settings.email,
      city: settings.city,
      address: settings.address,
      postalCode: settings.postalCode,
    };
    const { valid, fieldErrors } = splitValidSettings(draft);
    const bad = FIELD_ORDER.filter((k) => fieldErrors[k]);
    const validChanged = (
      Object.keys(valid) as (keyof typeof valid)[]
    ).some((k) => valid[k] !== saved[k]);

    if (bad.length > 0 && !validChanged) {
      // Nothing savable — don't call the server, say so loudly.
      setError(FIX_FIELDS_MESSAGE);
      showToast({ message: notSavedMessage(bad, false), variant: "error" });
      focusField(bad[0]);
      return;
    }

    setSaving(true);
    setError(null);
    let res: Awaited<ReturnType<typeof updateSystemSettingsAction>>;
    try {
      res = await updateSystemSettingsAction(valid);
    } catch {
      res = { error: "שמירת השינויים נכשלה. נסו שוב." };
    }
    setSaving(false);

    if (res.error || !res.data) {
      const msg = res.error ?? "שמירת השינויים נכשלה. נסו שוב.";
      if (res.fieldErrors && Object.keys(res.fieldErrors).length > 0) {
        setServerErrors(res.fieldErrors);
        const serverBad = FIELD_ORDER.filter((k) => res.fieldErrors?.[k]);
        showToast({
          message: notSavedMessage(serverBad, false),
          variant: "error",
        });
        if (serverBad[0]) focusField(serverBad[0]);
      } else {
        showToast({ message: msg, variant: "error" });
      }
      setError(msg);
      return;
    }

    const persisted = res.data;
    setSaved(persisted);
    // Keep the user's invalid drafts in the form (still dirty, still red)
    // so they can fix them; everything else reflects what was stored.
    setSettings((cur) => {
      const next = { ...persisted };
      for (const k of bad) next[k] = cur[k];
      return next;
    });

    if (bad.length > 0) {
      setError(FIX_FIELDS_MESSAGE);
      showToast({ message: notSavedMessage(bad, true), variant: "error" });
      focusField(bad[0]);
    } else {
      showToast("השינויים נשמרו בהצלחה");
    }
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
    let res: { url?: string; error?: string };
    try {
      res = await uploadLogoAction(fd);
    } catch {
      res = { error: "העלאת הלוגו נכשלה. נסו שוב." };
    }
    setUploading(false);
    if (res.error || !res.url) {
      setError(res.error ?? "העלאת הלוגו נכשלה");
      showToast({ message: res.error ?? "העלאת הלוגו נכשלה", variant: "error" });
      return;
    }
    setSettings((s) => ({ ...s, logoUrl: res.url! }));
    if (logoCropSrc) URL.revokeObjectURL(logoCropSrc);
    setLogoCropSrc(null);
  };

  return (
    <div className="space-y-6 p-4 sm:p-8">
      <Toaster>
        {toast && <Toast {...toast} onDismiss={dismissToast} />}
      </Toaster>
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
            <Field label="שם העסק" error={visibleError("companyName")}>
              <IconInput
                value={settings.companyName}
                onChange={(v) => updateField("companyName", v)}
                onBlur={() => markTouched("companyName")}
                id={fieldId("companyName")}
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
                id={fieldId("businessId")}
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
                id={fieldId("phone")}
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
                id={fieldId("email")}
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
                id={fieldId("postalCode")}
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
        {/* Success is confirmed by the toast; this line keeps a failure
            visible after the toast fades. "Fix the fields" clears itself
            once nothing is invalid any more. */}
        {error && (error !== FIX_FIELDS_MESSAGE || hasErrors) ? (
          <span role="alert" className="text-[13px] font-medium text-[#FF2056]">
            {error}
          </span>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => void handleSave()}
          /* Never disabled just because a field is invalid: a click must
             always either save the valid fields or say exactly what is
             wrong. Disabling on errors is how a user with valid edits
             plus one bad email got stuck with nothing saved. */
          disabled={saving || uploading || !dirty}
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
  id,
}: {
  id?: string;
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
        id={id}
        dir={ltr ? "ltr" : undefined}
        // Plain text + email keyboard rather than type="email": the
        // browser's email sanitisation (trimming, punycode-converting the
        // domain) rewrites a controlled value under React. Validation is
        // ours (lib/settings-validation), on both client and server.
        type="text"
        inputMode={
          inputType === "tel" ? "tel" : inputType === "email" ? "email" : undefined
        }
        autoComplete={inputType === "email" ? "email" : undefined}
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
