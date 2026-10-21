"use client";

import * as React from "react";
/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/Input";
import { SegmentedButtons } from "@/components/ui/SegmentedButtons";
import {
  OptionCardGroup,
  type OptionCardData,
} from "@/components/ui/OptionCard";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BoltIcon,
  CircleCheckIcon,
  LayersIcon,
  SpinnerIcon,
} from "@/components/icons";
import { OnboardingStepper } from "@/components/onboarding/OnboardingStepper";
import { OnboardingLoginLink } from "@/components/onboarding/OnboardingLoginLink";
import {
  readOnboardingDraft,
  writeOnboardingDraft,
} from "@/lib/onboarding/draft";

const CLIENT_VOLUMES = [
  { value: "1-10", label: "1-10" },
  { value: "11-50", label: "11-50" },
  { value: "51-200", label: "51-200" },
  { value: "200+", label: "+200" },
];

const MAIN_GOALS: OptionCardData[] = [
  {
    value: "automation",
    label: "חיסכון בזמן ואוטומציה",
    description: "חיסכון בזמן ואוטומציה של משימות חוזרות",
    icon: <BoltIcon size={20} />,
  },
  {
    value: "organize",
    label: "לעשות סדר בבלאגן",
    description: "להיפטר מפתקים ואקסלים",
    icon: <LayersIcon size={20} />,
  },
  {
    value: "retention",
    label: "שימור וחידוש לקוחות",
    description: "שירות לקוחות מעולה",
    icon: <CircleCheckIcon size={20} />,
  },
];

const LEAD_SOURCES: OptionCardData[] = [
  { value: "word-of-mouth", label: "פה לאוזן / המלצות" },
  { value: "organic-social", label: "סושיאל ארגוני" },
  { value: "paid-campaigns", label: "קמפיינים ממומנים" },
  { value: "outbound", label: "פניות יזומות" },
  { value: "other", label: "אחר" },
];

export function ActivityStepClient({
  userId,
  signedIn,
}: {
  userId: string;
  /** No account yet → "next" goes to Sign Up (Dev Corrections 13). */
  signedIn: boolean;
}) {
  const router = useRouter();
  const [hydrated, setHydrated] = React.useState(false);
  const [clientVolume, setClientVolume] = React.useState<string | null>(
    CLIENT_VOLUMES[0].value,
  );
  const [mainGoal, setMainGoal] = React.useState<string | null>(
    MAIN_GOALS[0].value,
  );
  const [leadSources, setLeadSources] = React.useState<string[]>([]);
  const [leadSourceOther, setLeadSourceOther] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  React.useEffect(() => {
    const d = readOnboardingDraft(userId);
    if (d.clientVolume !== undefined) setClientVolume(d.clientVolume);
    if (d.mainGoal !== undefined) setMainGoal(d.mainGoal);
    if (d.leadSources !== undefined) setLeadSources(d.leadSources);
    if (d.leadSourceOther !== undefined) setLeadSourceOther(d.leadSourceOther);
    setHydrated(true);
  }, [userId]);

  // Auto-save on every change so back-navigation (via "חזור" Link) doesn't
  // lose user input. Gated on `hydrated` so we never clobber a stored draft
  // with the default state on first render.
  React.useEffect(() => {
    if (!hydrated) return;
    writeOnboardingDraft(userId, {
      clientVolume,
      mainGoal,
      leadSources,
      leadSourceOther,
    });
  }, [hydrated, userId, clientVolume, mainGoal, leadSources, leadSourceOther]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!clientVolume) return setError("יש לבחור כמות לקוחות");
    if (!mainGoal) return setError("יש לבחור מטרה מרכזית");
    if (leadSources.length === 0) {
      return setError("יש לבחור לפחות מקור אחד של לידים");
    }
    if (leadSources.includes("other") && !leadSourceOther.trim()) {
      return setError("יש לרשום מקור ליד מותאם אישית");
    }
    // Dev Corrections 13 — Sign Up sits between the questions and the
    // import; an existing session (e.g. Google sign-in from a direct link)
    // skips it.
    startTransition(() =>
      router.push(signedIn ? "/onboarding/migration" : "/signup"),
    );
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
          id="activity-form"
          onSubmit={handleSubmit}
          className="scrollbar-modern mt-6 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pl-1"
        >
          <div className="flex flex-col gap-2">
            <h1 className="text-[30px] font-bold leading-[1.1] tracking-tight text-[var(--color-fg)] sm:text-[36px] lg:text-[44px] lg:leading-[1.05]">
              קצת על הפעילות שלך
            </h1>
            <p className="max-w-[440px] text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
              המידע הזה יעזור ל-AI שלנו להבין איך לנהל עבורך את הלידים
              והלקוחות בצורה האופטימלית ביותר.
            </p>
          </div>

          <div className="flex flex-col gap-4 lg:me-16">
            <div className="flex flex-col gap-2">
              <label className="text-[13px] font-medium text-[var(--color-fg)]">
                כמה לקוחות פעילים יש לך בערך?
              </label>
              <SegmentedButtons
                options={CLIENT_VOLUMES}
                value={clientVolume}
                onChange={setClientVolume}
              />
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-[13px] font-medium text-[var(--color-fg)]">
                מה המטרה המרכזית שלך ב-Label?
              </label>
              <OptionCardGroup
                type="radio"
                options={MAIN_GOALS}
                value={mainGoal}
                onChange={setMainGoal}
              />
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-[13px] font-medium text-[var(--color-fg)]">
                מאיפה מגיעים רוב הלידים שלך?{" "}
                <span className="text-[var(--color-fg-muted)]">
                  (אפשר לבחור כמה)
                </span>
              </label>
              <OptionCardGroup
                type="checkbox"
                options={LEAD_SOURCES}
                value={leadSources}
                onChange={setLeadSources}
              />

              {leadSources.includes("other") && (
                <Input
                  name="leadSourceOther"
                  label="מקור ליד אחר"
                  placeholder="לדוגמה: שיתופי פעולה"
                  value={leadSourceOther}
                  onChange={(e) => setLeadSourceOther(e.target.value)}
                  required
                />
              )}
            </div>
          </div>

          {error && (
            <p className="text-[13px] text-[var(--color-error)]" role="alert">
              {error}
            </p>
          )}
        </form>

        {/* Footer: "הבא" at the end (left in RTL); "חזור" and, before Sign
            Up, the login link on the opposite side (client follow-up §6).
            They stack on narrow phones so "הבא" keeps its full width. */}
        <div className="mt-4 flex items-center justify-between gap-3 border-t border-[var(--color-border)] pt-4">
          <div className="flex flex-col items-start gap-1.5 sm:flex-row sm:items-center sm:gap-5">
            <Link
              href="/onboarding/profile"
              className="inline-flex items-center gap-2 text-[15px] font-medium text-[var(--color-fg)] hover:opacity-70"
            >
              <ArrowRightIcon size={16} />
              חזור
            </Link>
            {!signedIn && <OnboardingLoginLink />}
          </div>
          <button
            form="activity-form"
            type="submit"
            disabled={pending}
            className="inline-flex h-[52px] items-center gap-3 rounded-xl bg-[var(--color-fg)] px-7 text-[15px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-80"
          >
            <span>הבא</span>
            {pending ? <SpinnerIcon size={18} /> : <ArrowLeftIcon size={18} />}
          </button>
        </div>
      </main>

      {/* Preview panel */}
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
          <OnboardingStepper total={3} current={2} />
        </div>

        <div
          className="absolute z-20 flex flex-col gap-2"
          style={{ top: "22%", right: "56px" }}
        >
          <span className="text-[14px] font-medium text-[var(--color-primary-strong)]">
            אנליטיקה ותובנות
          </span>
          <h2 className="text-[36px] font-bold leading-[1.1] tracking-tight text-[var(--color-fg)]">
            קבלו שליטה מלאה על הנתונים.
          </h2>
        </div>

        <div className="absolute bottom-0 left-0 z-10" style={{ width: "70%" }}>
          <div className="relative w-full overflow-hidden">
            <img
              src="/assets/onboarding-step2-layout.png"
              alt=""
              className="pointer-events-none block h-auto w-full select-none"
            />
          </div>
        </div>
      </aside>
    </div>
  );
}
