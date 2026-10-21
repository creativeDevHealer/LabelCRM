"use client";

import * as React from "react";
import type { Profile } from "@/lib/db/profile";
import type { NotificationPreferences } from "@/lib/db/settings-types";
import { ProfilePersonalTab } from "@/components/dashboard/profile/ProfilePersonalTab";
import { ProfileNotificationsTab } from "@/components/dashboard/profile/ProfileNotificationsTab";
import { ProfileSecurityTab } from "@/components/dashboard/profile/ProfileSecurityTab";
import { AvatarCropDialog } from "@/components/ui/AvatarCropDialog";
import { AVATAR_ACCEPT, avatarFileError } from "@/lib/avatar-image";
import { occupationLabel } from "@/lib/occupations";
import { ProfileHelpTab } from "@/components/dashboard/profile/ProfileHelpTab";

const TABS = [
  { id: "personal", label: "פרטים אישיים" },
  { id: "notifications", label: "התראות" },
  // Dev Corrections §19 — "We should allow tutorials to be enabled again later
  // through the Help area." This tab is that area; without it the in-tour
  // opt-out is a one-way door.
  { id: "help", label: "עזרה והדרכות" },
  { id: "security", label: "אבטחה והרשאות" },
] as const;
type TabId = (typeof TABS)[number]["id"];

/**
 * /dashboard/profile — the personal profile page reached from the
 * header's avatar dropdown ("עריכת פרופיל").
 *
 * Layout mirrors the design:
 *   - Page title "הפרופיל שלי" on the visual right (RTL start)
 *   - Tab rail PLUS a profile preview card cluster on the right column
 *   - Tab content in a rounded card on the visual left
 *
 * The profile preview card sits ABOVE the tabs and shows the user's
 * avatar (with "העלה תמונה" upload entry-point), name, and role —
 * acting as both a live preview of the data on the form and a second
 * upload affordance.
 */
export function ProfileView({
  initialProfile,
  initialNotifications,
  authEmail,
  hasPassword,
}: {
  initialProfile: Profile | null;
  initialNotifications: NotificationPreferences;
  authEmail: string;
  /** True when the user has an email+password identity on their auth
   *  account. False for OAuth-only sign-ins (Google, etc.) — the
   *  security tab then offers a "set password" flow instead of a
   *  "change password" flow. */
  hasPassword: boolean;
}) {
  const [activeTab, setActiveTab] = React.useState<TabId>("personal");
  const [profile, setProfile] = React.useState<Profile | null>(initialProfile);

  return (
    <div className="flex h-full flex-col bg-white" dir="rtl">
      <div className="px-4 pb-4 pt-8 sm:px-8">
        <h1 className="text-right text-[24px] font-bold text-[var(--color-fg)]">
          הפרופיל שלי
        </h1>
      </div>

      <div className="flex flex-1 flex-col gap-4 overflow-hidden px-4 pb-8 lg:flex-row lg:gap-6 lg:px-8">
        {/* Right column (RTL start): profile preview card stacked above
            the tab rail. Mirrors the design. */}
        <aside className="flex w-full shrink-0 flex-col gap-4 lg:w-[300px]">
          <ProfilePreviewCard
            profile={profile}
            onProfileChange={setProfile}
          />
          <nav className="flex gap-2 overflow-x-auto lg:flex-col lg:gap-0 lg:space-y-2">
            {TABS.map((t) => {
              const active = t.id === activeTab;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  // QA BUG-012 — the selected tab was conveyed by colour only.
                  aria-current={active ? "true" : undefined}
                  className={[
                    "flex w-auto shrink-0 items-center justify-start gap-2.5 whitespace-nowrap rounded-2xl px-4 py-2.5 text-right text-[14px] font-semibold transition-colors lg:w-full lg:px-5 lg:py-3",
                    active
                      ? "bg-[var(--color-primary)] text-white shadow-[0_4px_16px_rgba(92,77,255,0.22)]"
                      : "bg-white text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]",
                  ].join(" ")}
                >
                  <TabIcon tab={t.id} active={active} />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Tab body */}
        <section className="scrollbar-modern min-w-0 flex-1 overflow-y-auto rounded-3xl border border-[var(--color-border-soft)] bg-white">
          {activeTab === "personal" && (
            <ProfilePersonalTab
              initial={profile}
              authEmail={authEmail}
              onProfileChange={setProfile}
            />
          )}
          {activeTab === "notifications" && (
            <ProfileNotificationsTab initial={initialNotifications} />
          )}
          {activeTab === "help" && <ProfileHelpTab />}
          {activeTab === "security" && (
            <ProfileSecurityTab hasPassword={hasPassword} />
          )}
        </section>
      </div>
    </div>
  );
}

/* ===========================================================================
 * Profile preview card (right column, above the tab rail)
 * ========================================================================= */

function ProfilePreviewCard({
  profile,
  onProfileChange,
}: {
  profile: Profile | null;
  onProfileChange: (next: Profile) => void;
}) {
  const name = profile?.full_name?.trim() || "—";
  const role =
    profile?.role?.trim() ||
    occupationLabel(profile?.occupation, profile?.occupation_other) ||
    "";
  const avatarUrl = profile?.avatar_url ?? "";

  // The upload entry-point lives both here and on the personal tab.
  // Picking a file now opens the crop dialog (instead of uploading
  // raw) so users can frame the avatar — the resulting Blob goes to
  // the same `uploadProfilePhotoAction`. The personal tab subscribes
  // to `onProfileChange` so both surfaces stay in sync.
  const [cropSrc, setCropSrc] = React.useState<string | null>(null);
  const [uploading, setUploading] = React.useState(false);
  // Picker rejections (and upload failures) were previously silent — the
  // user picked a file and simply nothing happened.
  const [avatarError, setAvatarError] = React.useState<string | null>(null);

  // Revoke the blob URL once we're done with it — keeping it alive
  // is a memory leak (browser holds the file bytes until refresh).
  React.useEffect(() => {
    return () => {
      if (cropSrc) URL.revokeObjectURL(cropSrc);
    };
  }, [cropSrc]);

  async function handleCropConfirm(blob: Blob) {
    setUploading(true);
    const { uploadProfilePhotoAction } = await import(
      "@/app/dashboard/profile/actions"
    );
    // Wrap as a File so the server's `instanceof File` check
    // passes — FormData.append(name, blob, filename) is supposed to
    // upgrade Blob → File, but constructing explicitly is portable
    // across Next runtimes.
    const file = new File([blob], "avatar.jpg", { type: "image/jpeg" });
    const fd = new FormData();
    fd.append("file", file);
    const res = await uploadProfilePhotoAction(fd);
    setUploading(false);
    if (res.url && profile) {
      onProfileChange({ ...profile, avatar_url: res.url });
    }
    if (cropSrc) URL.revokeObjectURL(cropSrc);
    setCropSrc(null);
  }

  return (
    <div className="rounded-3xl border border-[var(--color-border-soft)] bg-white p-6 text-center">
      {/* QA BUG-012 — the file input was `hidden` (display:none), so the
          upload could not be reached with the keyboard at all. `sr-only`
          keeps it focusable; the ring follows its focus. */}
      <label className="mx-auto block w-fit cursor-pointer rounded-2xl has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--color-primary-soft)] has-[:focus-visible]:ring-offset-2">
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
        </span>
        <span className="mt-1 block text-[12px] font-semibold text-[var(--color-primary-strong)]">
          העלה תמונה
        </span>
        <input
          type="file"
          accept={AVATAR_ACCEPT}
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            // Reset first so picking the same file twice still fires.
            e.target.value = "";
            if (!f) return;
            const problem = avatarFileError(f);
            if (problem) {
              setAvatarError(problem);
              return;
            }
            setAvatarError(null);
            setCropSrc(URL.createObjectURL(f));
          }}
        />
      </label>
      {avatarError && (
        <p
          role="alert"
          className="mt-2 max-w-[240px] text-center text-[12px] font-medium text-[var(--color-error)]"
        >
          {avatarError}
        </p>
      )}
      <AvatarCropDialog
        open={cropSrc !== null}
        src={cropSrc}
        saving={uploading}
        onCancel={() => {
          if (cropSrc) URL.revokeObjectURL(cropSrc);
          setCropSrc(null);
        }}
        onCrop={handleCropConfirm}
      />

      <p className="mt-3 text-[16px] font-bold text-[var(--color-fg)]">
        {name}
      </p>
      {role && (
        <p className="mt-0.5 text-[13px] text-[var(--color-fg-muted)]">
          {role}
        </p>
      )}
    </div>
  );
}

/* ===========================================================================
 * Glyphs
 * ========================================================================= */

function TabIcon({ tab, active }: { tab: TabId; active: boolean }) {
  const color = active ? "currentColor" : "var(--color-fg-subtle)";
  const props = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: color,
    strokeWidth: "1.8",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (tab) {
    case "personal":
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
    case "notifications":
      return (
        <svg {...props}>
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
      );
    case "help":
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="10" />
          <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3" />
          <path d="M12 17h.01" />
        </svg>
      );
    case "security":
      return (
        <svg {...props}>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        </svg>
      );
  }
}

function PersonGlyph({ size = 22 }: { size?: number }) {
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
