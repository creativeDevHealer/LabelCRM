"use client";

import * as React from "react";
/* eslint-disable @next/next/no-img-element */
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/Input";
import { SearchSelect, type SelectOption } from "@/components/ui/SearchSelect";
import { ArrowLeftIcon, SpinnerIcon } from "@/components/icons";
import { OnboardingStepper } from "@/components/onboarding/OnboardingStepper";
import { OnboardingLoginLink } from "@/components/onboarding/OnboardingLoginLink";
import { ProfilePreviewCard } from "@/components/onboarding/ProfilePreviewCard";
import {
  readOnboardingDraft,
  writeOnboardingDraft,
} from "@/lib/onboarding/draft";
import { OCCUPATION_OPTIONS } from "@/lib/occupations";

const OCCUPATIONS: SelectOption[] = [...OCCUPATION_OPTIONS];

const UserIconImg = () => (
  <img src="/assets/user-icon.svg" alt="" width={20} height={20} />
);
const CompanyIconImg = () => (
  <img src="/assets/company-icon.svg" alt="" width={20} height={20} />
);

export function ProfileStepClient({
  userId,
  suggestedName = "",
  signedIn = false,
}: {
  userId: string;
  /** No account yet → the footer offers "already have an account?". */
  signedIn?: boolean;
  /** The name from the sign-in provider (Google), used when the draft has
   *  none yet. */
  suggestedName?: string;
}) {
  const router = useRouter();
  const [hydrated, setHydrated] = React.useState(false);
  const [fullName, setFullName] = React.useState("");
  const [company, setCompany] = React.useState("");
  const [occupation, setOccupation] = React.useState<string | null>(null);
  const [occupationOther, setOccupationOther] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  // Hydrate from localStorage on mount. Per-user key — different account on
  // the same browser sees a fresh form.
  //
  // An EMPTY draft name falls back to the provider's name too: the auto-save
  // below writes `fullName: ""` the moment this step first opens, so "" means
  // "never typed", not "deliberately cleared".
  React.useEffect(() => {
    const d = readOnboardingDraft(userId);
    if (d.fullName?.trim()) setFullName(d.fullName);
    else if (suggestedName) setFullName(suggestedName);
    if (d.company !== undefined) setCompany(d.company);
    if (d.occupation !== undefined) setOccupation(d.occupation);
    if (d.occupationOther !== undefined) setOccupationOther(d.occupationOther);
    setHydrated(true);
  }, [userId, suggestedName]);

  // Auto-save on every change so back-navigation never loses input.
  React.useEffect(() => {
    if (!hydrated) return;
    writeOnboardingDraft(userId, {
      fullName,
      company,
      occupation,
      occupationOther,
    });
  }, [hydrated, userId, fullName, company, occupation, occupationOther]);

  const occupationOption =
    OCCUPATIONS.find((o) => o.value === occupation) ?? null;
  const previewOccupation =
    occupation === "other"
      ? occupationOther || null
      : (occupationOption?.label ?? null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedName = fullName.trim();
    const trimmedCompany = company.trim();
    const trimmedOther = occupationOther.trim();
    if (!trimmedName) return setError("יש להזין שם מלא");
    if (!trimmedCompany) return setError("יש להזין שם עסק / חברה");
    if (!occupation) return setError("יש לבחור תחום עיסוק");
    if (occupation === "other" && !trimmedOther) {
      return setError("יש לרשום את תחום העיסוק");
    }

    writeOnboardingDraft(userId, {
      fullName: trimmedName,
      company: trimmedCompany,
      occupation,
      occupationOther: occupation === "other" ? trimmedOther : "",
    });

    startTransition(() => router.push("/onboarding/activity"));
  };

  return (
    // Spec 8 §22 — block padding floored by the iOS safe-area insets.
    // Client follow-up 2026-10-22 §7: on phones the floating accessibility
    // button covered "הבא", so the bottom padding there clears it (5.5rem
    // plus the safe area); the form above scrolls instead.
    <div className="flex h-dvh gap-0 overflow-hidden bg-white p-3 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] pt-[max(0.75rem,env(safe-area-inset-top))] sm:p-6 sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pt-[max(1.5rem,env(safe-area-inset-top))]">
      {/* Form panel — RTL start (right) */}
      <main className="relative z-10 flex flex-1 flex-col overflow-hidden rounded-xl bg-white px-5 py-6 sm:px-10 sm:py-8 lg:px-16 lg:py-10">
        <header className="flex justify-start">
          <img src="/assets/logo.svg" alt="Label" width={100} height={35} />
        </header>

        <form
          id="profile-form"
          onSubmit={handleSubmit}
          className="scrollbar-modern mt-6 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pl-1"
        >
          <div className="flex flex-col gap-2">
            <h1 className="text-[30px] font-bold leading-[1.1] tracking-tight text-[var(--color-fg)] sm:text-[36px] lg:text-[44px] lg:leading-[1.05]">
              איזה כיף שהצטרפת!
            </h1>
            <p className="max-w-[280px] text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
              בואו נכיר קצת כדי שנוכל להתאים את המערכת בדיוק לעסק שלך.
            </p>
          </div>

          <div className="flex flex-col gap-4 lg:me-16">
            <Input
              name="fullName"
              label="שם מלא"
              placeholder="ישראל ישראלי"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              startIcon={<UserIconImg />}
              autoComplete="name"
              required
            />

            <Input
              name="company"
              label="שם העסק"
              placeholder="הסוכנות / המשרד שלי"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              startIcon={<CompanyIconImg />}
              autoComplete="organization"
              required
            />

            <SearchSelect
              label="תחום עיסוק עיקרי"
              options={OCCUPATIONS}
              value={occupation}
              onChange={setOccupation}
              placeholder="בחר מהרשימה"
              searchPlaceholder="חיפוש איש קשר/יישות..."
              otherOption={{
                label: (typed) =>
                  typed ? `אחר: "${typed}"` : "אחר ( רשום תחום עיסוק )",
                onSelect: (typed) => {
                  setOccupation("other");
                  setOccupationOther(typed);
                },
              }}
            />

            {occupation === "other" && (
              <Input
                name="occupationOther"
                label="תחום עיסוק (חופשי)"
                placeholder="לדוגמה: אדריכלות"
                value={occupationOther}
                onChange={(e) => setOccupationOther(e.target.value)}
                required
              />
            )}
          </div>

          {error && (
            <p className="text-[13px] text-[var(--color-error)]" role="alert">
              {error}
            </p>
          )}
        </form>

        {/* Footer: "הבא" at the end (left in RTL); before Sign Up the login
            link sits opposite it, on the same row (client follow-up §6). */}
        <div className="mt-4 border-t border-[var(--color-border)] pt-4">
          <div className="flex items-center justify-between gap-3">
            {signedIn ? <span /> : <OnboardingLoginLink />}
            <button
              form="profile-form"
              type="submit"
              disabled={pending}
              className="inline-flex h-[52px] items-center gap-3 rounded-xl bg-[var(--color-fg)] px-7 text-[15px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-80"
            >
              <span>הבא</span>
              {pending ? <SpinnerIcon size={18} /> : <ArrowLeftIcon size={18} />}
            </button>
          </div>
        </div>
      </main>

      {/* Preview panel — RTL end (left) */}
      <aside
        aria-hidden="true"
        className="relative hidden flex-1 overflow-hidden rounded-xl bg-[#F8F9FC] lg:block"
      >
        <img
          src="/assets/auth-blur-top-left.svg"
          alt=""
          className="pointer-events-none absolute left-0 top-0 select-none"
        />
        <img
          src="/assets/auth-blur-bottom-right.svg"
          alt=""
          className="pointer-events-none absolute bottom-0 right-0 select-none"
        />

        <img
          src="/assets/onboarding-asset1.svg"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute z-[2] h-auto select-none"
          style={{ top: "0px", right: 0, width: "20%" }}
        />
        <img
          src="/assets/onboarding-asset3.svg"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute z-[2] select-none"
          style={{ top: "17%", right: "10%", width: 32, height: 32 }}
        />
        <img
          src="/assets/onboarding-asset2.svg"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute z-[15] select-none"
          style={{ bottom: "9%", left: "0px", width: "15%" }}
        />

        <div className="absolute left-1/2 top-12 z-20 w-[300px] -translate-x-1/2 lg:top-14">
          <OnboardingStepper total={3} current={1} />
        </div>

        <div
          className="absolute z-20 flex flex-col gap-2"
          style={{ top: "22%", right: "56px" }}
        >
          <span className="text-[14px] font-medium text-[var(--color-primary-strong)]">
            התאמה אישית
          </span>
          <h2 className="text-[36px] font-bold leading-[1.1] tracking-tight text-[var(--color-fg)]">
            צור את הפרופיל שלך
          </h2>
        </div>

        <div className="absolute bottom-0 left-0 z-10" style={{ width: "70%" }}>
          <ProfilePreviewCard
            fullName={fullName}
            company={company}
            occupationLabel={previewOccupation}
          />
        </div>
      </aside>
    </div>
  );
}
