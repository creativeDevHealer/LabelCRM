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
  readOnboardingDraft,
  takeOnboardingError,
  writePendingOnboarding,
} from "@/lib/onboarding/draft";
import {
  previewMigrationStatusesAction,
  type OnboardingPayload,
} from "./actions";
import {
  autoMapColumns,
  parseSpreadsheetFile,
} from "@/lib/import/parse-table";
import {
  CONTACT_BIRTHDAY_COLUMN,
  CONTACT_CORE_COLUMNS,
  CONTACT_EXTENDED_COLUMNS,
  CONTACT_UTM_COLUMNS,
  importedRowToContactInput,
  withContactImportAliases,
  type ContactInput,
} from "@/lib/db/contact-types";

/** Columns the migration importer tries to recognize in the uploaded file.
 *  `createdAt` is included: a migration is exactly the case where the previous
 *  system's "date added" is worth keeping. Aliases let English-headed exports
 *  map themselves — this step has no manual mapping UI to fall back on. */
const CONTACT_IMPORT_COLUMNS = [
  ...CONTACT_CORE_COLUMNS.map((c) => ({ key: c.key, label: c.label })),
  ...CONTACT_EXTENDED_COLUMNS.map((c) => ({ key: c.key, label: c.label })),
  ...CONTACT_UTM_COLUMNS.map((c) => ({ key: c.key, label: c.label })),
  { key: CONTACT_BIRTHDAY_COLUMN.key, label: CONTACT_BIRTHDAY_COLUMN.label },
].map(withContactImportAliases);

export function MigrationStepClient({ userId }: { userId: string }) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  // Set while we hand off to /processing so the buttons disable and the
  // spinner shows. The real work runs on the processing screen.
  const [pending, setPending] = React.useState(false);
  const [hasFile, setHasFile] = React.useState(false);
  const [parsing, setParsing] = React.useState(false);
  const [parsedContacts, setParsedContacts] = React.useState<ContactInput[]>([]);
  const [showSkipModal, setShowSkipModal] = React.useState(false);
  // Spec 8 §10 — rows whose status the team doesn't have are imported into
  // the new-lead status. Said up front, like the contacts Excel import.
  const [statusNotice, setStatusNotice] = React.useState<string | null>(null);
  // Keeps a slow preview for an earlier file from landing after a newer one.
  const fileRun = React.useRef(0);

  const handleFile = async (file: File) => {
    const run = ++fileRun.current;
    setError(null);
    setStatusNotice(null);
    setParsing(true);
    try {
      const table = await parseSpreadsheetFile(file);
      const mapping = autoMapColumns(table.headers, CONTACT_IMPORT_COLUMNS);
      const contacts = table.rows
        .map((r) => {
          const keyed: Record<string, string> = {};
          for (const col of CONTACT_IMPORT_COLUMNS) {
            const header = mapping[col.key];
            if (header) keyed[col.key] = r[header] ?? "";
          }
          return importedRowToContactInput(keyed);
        })
        .filter((c): c is NonNullable<typeof c> => c !== null);
      setParsedContacts(contacts);
      setHasFile(true);
      const statuses = contacts
        .map((c) => c.status?.trim() ?? "")
        .filter(Boolean);
      if (statuses.length > 0) {
        void previewMigrationStatusesAction(statuses)
          .then((res) => {
            if (fileRun.current === run) setStatusNotice(res.notice ?? null);
          })
          // Only a preview — the import still settles every status itself.
          .catch(() => {});
      }
    } catch {
      setError("קריאת הקובץ נכשלה. נסה קובץ CSV או Excel תקין.");
      setHasFile(false);
      setParsedContacts([]);
    } finally {
      setParsing(false);
    }
  };

  // If the processing screen bounced back with an error (the import /
  // profile write failed), surface it here so the user can retry.
  React.useEffect(() => {
    const bounced = takeOnboardingError();
    if (bounced) setError(bounced);
  }, []);

  const proceed = () => {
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

    const customLeadSource = draft.leadSourceOther?.trim() ?? "";
    if (draft.leadSources.includes("other") && !customLeadSource) {
      setError("חסרים פרטים בשלב השני");
      router.push("/onboarding/activity");
      return;
    }

    // Replace the "other" sentinel with the user's typed text so the DB
    // stores the actual custom value, not the placeholder code.
    const leadSources = draft.leadSources.flatMap((s) =>
      s === "other" ? [customLeadSource] : [s],
    );

    const payload: OnboardingPayload = {
      fullName: draft.fullName!,
      company: draft.company!,
      occupation: draft.occupation!,
      occupationOther: draft.occupationOther ?? "",
      clientVolume: draft.clientVolume!,
      mainGoal: draft.mainGoal!,
      leadSources,
      contacts: parsedContacts,
    };

    // Hand the resolved payload to the /processing screen. That screen
    // runs `completeOnboarding` and shows the spinner for as long as the
    // real work takes — no fake timer, and the draft is only cleared once
    // the write actually succeeds.
    setPending(true);
    writePendingOnboarding({ payload, userId });
    router.push("/onboarding/processing");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    proceed();
  };

  const confirmSkip = () => {
    setShowSkipModal(false);
    proceed();
  };

  return (
    // Spec 8 §22 — block padding floored by the iOS safe-area insets.
    <div className="flex h-dvh gap-0 overflow-hidden bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:p-6 sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pt-[max(1.5rem,env(safe-area-inset-top))]">
      {/* Form panel — RTL start (right) */}
      <main className="relative z-10 flex flex-1 flex-col overflow-hidden rounded-xl bg-white px-5 py-6 sm:px-10 sm:py-8 lg:px-16 lg:py-10">
        <header className="flex justify-start">
          <img src="/assets/logo.svg" alt="Label" width={100} height={35} />
        </header>

        <form
          id="migration-form"
          onSubmit={handleSubmit}
          className="scrollbar-modern mt-6 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pl-1"
        >
          <div className="flex flex-col gap-2">
            <h1 className="text-[30px] font-bold leading-[1.1] tracking-tight text-[var(--color-fg)] sm:text-[36px] lg:text-[44px] lg:leading-[1.05]">
              מעבר קל למערכת
            </h1>
            <p className="max-w-[440px] text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
              יש לך קובץ אקסל שבו ניהלת את העסק עד עכשיו? אפשר להעלות אותו
              כאן והכל יסתנכרן אוטומטית.
            </p>
          </div>

          <div className="flex flex-col gap-4 lg:me-16">
            <FileUploadZone onFile={(file) => void handleFile(file)} />

            {parsing && (
              <p className="text-[13px] text-[var(--color-fg-muted)]">
                קורא את הקובץ...
              </p>
            )}
            {hasFile && !parsing && (
              <p className="text-[13px] font-medium text-[var(--color-primary-strong)]">
                {parsedContacts.length > 0
                  ? `זוהו ${parsedContacts.length} אנשי קשר לייבוא`
                  : "לא זוהו אנשי קשר בקובץ — אפשר להמשיך בכל זאת"}
              </p>
            )}
            {hasFile && !parsing && statusNotice && (
              <p
                role="status"
                className="rounded-xl bg-[#FFF7E6] px-4 py-2.5 text-[13px] font-medium text-[#92400E]"
              >
                {statusNotice}
              </p>
            )}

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

        {!hasFile && (
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={() => setShowSkipModal(true)}
              disabled={pending}
              className="text-[12px] text-[var(--color-fg-muted)] underline-offset-4 transition-colors hover:text-[var(--color-fg)] hover:underline disabled:cursor-not-allowed disabled:opacity-60"
            >
              דלג בינתיים
            </button>
          </div>
        )}

        {/* Footer with divider */}
        <div className="mt-3 flex items-center justify-between border-t border-[var(--color-border)] pt-4">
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
            disabled={pending || parsing || !hasFile}
            className="inline-flex h-[52px] items-center gap-3 rounded-xl bg-[var(--color-fg)] px-7 text-[15px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span>בואו נתחיל</span>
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
            ניהול מכירות חכם
          </span>
          <h2 className="text-[36px] font-bold leading-[1.1] tracking-tight text-[var(--color-fg)]">
            ניהול פרויקטים במינימום מאמץ.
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

      {showSkipModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="skip-modal-title"
          onClick={() => !pending && setShowSkipModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
        >
          <div
            dir="rtl"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
          >
            {/* Names the decision instead of asking "are you sure?" about
                nothing in particular — with a vague title the buttons carry
                the entire meaning, which is how "המשך העלאה" (stay and
                upload) got read as "המשך הלאה" (carry on / skip). */}
            <h2
              id="skip-modal-title"
              className="text-[22px] font-bold text-[var(--color-fg)]"
            >
              לדלג על ייבוא הנתונים?
            </h2>
            <p className="mt-2 text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
              העלאת קובץ Excel תעזור לארגן את כל הנתונים אוטומטית ב-CRM. ללא
              קובץ, תצטרך להוסיף את הלקוחות והלידים באופן ידני.
            </p>
            {/* Both labels name their OUTCOME rather than a direction.
                "המשך" is deliberately absent from the button that does not
                move the user forward — it was one letter away from "המשך
                הלאה" and sat on the dark button, so the safe choice looked
                like the one that proceeds. */}
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={confirmSkip}
                disabled={pending}
                className="inline-flex h-[44px] items-center rounded-xl border border-[var(--color-border)] bg-white px-5 text-[14px] font-medium text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {pending ? <SpinnerIcon size={16} /> : "להמשיך בלי קובץ"}
              </button>
              <button
                type="button"
                onClick={() => setShowSkipModal(false)}
                disabled={pending}
                className="inline-flex h-[44px] items-center rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                העלאת קובץ
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
