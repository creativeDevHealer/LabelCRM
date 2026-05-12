"use client";

import * as React from "react";
/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileUploadZone } from "@/components/ui/FileUploadZone";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  SpinnerIcon,
} from "@/components/icons";
import { OnboardingStepper } from "@/components/onboarding/OnboardingStepper";
import {
  clearOnboardingDraft,
  readOnboardingDraft,
} from "@/lib/onboarding/draft";
import { completeOnboarding } from "./actions";

export function MigrationStepClient({ userId }: { userId: string }) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const [hasFile, setHasFile] = React.useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const draft = readOnboardingDraft(userId);

    if (!draft.fullName || !draft.company || !draft.occupation) {
      setError("חסרים פרטים בשלב הראשון");
      router.push("/onboarding/profile");
      return;
    }
    if (!draft.clientVolume || !draft.mainGoal || !draft.leadSources?.length) {
      setError("חסרים פרטים בשלב השני");
      router.push("/onboarding/activity");
      return;
    }

    startTransition(async () => {
      const result = await completeOnboarding({
        fullName: draft.fullName!,
        company: draft.company!,
        occupation: draft.occupation!,
        occupationOther: draft.occupationOther ?? "",
        clientVolume: draft.clientVolume!,
        mainGoal: draft.mainGoal!,
        leadSources: draft.leadSources!,
      });
      if (result?.error) {
        setError(result.error);
        return;
      }
      clearOnboardingDraft(userId);
      router.push("/onboarding/processing");
    });
  };

  return (
    <div className="flex h-screen gap-0 overflow-hidden bg-white p-6">
      {/* Form panel — RTL start (right) */}
      <main className="relative z-10 flex flex-1 flex-col overflow-hidden rounded-xl bg-white px-12 py-8 lg:px-16 lg:py-10">
        <header className="flex justify-start">
          <img src="/assets/logo.svg" alt="Label" width={100} height={35} />
        </header>

        <form
          id="migration-form"
          onSubmit={handleSubmit}
          className="mt-6 flex flex-1 flex-col gap-5 overflow-hidden"
        >
          <div className="flex flex-col gap-2">
            <h1 className="text-[44px] font-bold leading-[1.05] tracking-tight text-[var(--color-fg)]">
              מעבר קל למערכת
            </h1>
            <p className="max-w-[440px] text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
              יש לך קובץ אקסל שבו ניהלת את העסק עד עכשיו? אפשר להעלות אותו
              כאן והכל יסתנכרן אוטומטית.
            </p>
          </div>

          <div className="flex flex-col gap-4 lg:me-16">
            <FileUploadZone onFile={() => setHasFile(true)} />

            {/* AI info card */}
            <div className="flex items-start gap-3 rounded-xl bg-[var(--color-bg-soft)] p-4">
              <img
                src="/assets/sparkle.svg"
                alt=""
                width={24}
                height={24}
                className="mt-1 shrink-0 select-none"
              />
              <div className="flex flex-col gap-1">
                <p className="text-[14px] font-medium text-[var(--color-fg)]">
                  ה-AI שלנו קורא אקסל
                </p>
                <p className="text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
                  אל תדאג לגבי סדר העמודות. הבינה המלאכותית שלנו תדע לזהות
                  אוטומטית שמות, טלפונים, סטטוסים ומיילים, ותסדר אותם ב-CRM
                  מיד.
                </p>
              </div>
            </div>
          </div>

          {error && (
            <p className="text-[13px] text-[var(--color-error)]" role="alert">
              {error}
            </p>
          )}
        </form>

        {/* Footer with divider */}
        <div className="mt-4 flex items-center justify-between border-t border-[var(--color-border)] pt-4">
          <Link
            href="/onboarding/activity"
            className="inline-flex items-center gap-2 text-[15px] font-medium text-[var(--color-fg)] hover:opacity-70"
          >
            <ArrowRightIcon size={16} />
            חזור
          </Link>
          <button
            form="migration-form"
            type="submit"
            disabled={pending}
            className="inline-flex h-[52px] items-center gap-3 rounded-xl bg-[var(--color-fg)] px-7 text-[15px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-80"
          >
            <span>{hasFile ? "בואו נתחיל" : "דלג"}</span>
            {pending ? <SpinnerIcon size={18} /> : <ArrowLeftIcon size={18} />}
          </button>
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

        {/* Decorative gradient spheres */}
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

        {/* Stepper — step 3 of 3 active */}
        <div className="absolute left-1/2 top-12 z-20 w-[300px] -translate-x-1/2 lg:top-14">
          <OnboardingStepper total={3} current={3} />
        </div>

        {/* Title block */}
        <div
          className="absolute z-20 flex flex-col gap-2"
          style={{ top: "22%", right: "56px" }}
        >
          <span className="text-[14px] font-medium text-[var(--color-primary-strong)]">
            פייפליין מכירות חכם
          </span>
          <h2 className="text-[36px] font-bold leading-[1.1] tracking-tight text-[var(--color-fg)]">
            ניהול הזדמנויות במינימום מאמץ.
          </h2>
        </div>

        {/* Big preview card — step 3 layout */}
        <div className="absolute bottom-0 left-0 z-10" style={{ width: "70%" }}>
          <div className="relative w-full overflow-hidden">
            <img
              src="/assets/onboarding-step3-layout.png"
              alt=""
              className="pointer-events-none block h-auto w-full select-none"
            />
          </div>
        </div>
      </aside>
    </div>
  );
}
