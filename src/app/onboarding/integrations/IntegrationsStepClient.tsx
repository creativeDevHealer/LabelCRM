"use client";

/* eslint-disable @next/next/no-img-element */
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { WahaConnectPanel } from "@/components/dashboard/WahaConnectPanel";
import { CircleCheckIcon, SpinnerIcon } from "@/components/icons";

/**
 * Onboarding integrations — Dev Corrections §32–§35.
 *
 * §32: "During account onboarding, show the three most important
 * integrations. They are optional. Every integration step must have a
 * דלג כרגע option. If skipped, it can be connected later from אינטגרציות."
 *
 * One card at a time rather than three side by side, because §32 calls each of
 * them a *step* and gives each its own title, copy and pair of CTAs (§33–§35).
 * Three cards in a row would collapse that into a single decision and lose the
 * per-step skip the spec asks for.
 *
 * Facebook and Google leave the app for OAuth and come back to this route (the
 * connect routes' return-path allowlist covers /onboarding for exactly this).
 * WhatsApp does not: WAHA pairs by QR scan, so its panel renders inline — a
 * bounce would have nowhere to bounce to.
 */

type StepId = "facebook" | "google" | "whatsapp";

const STEPS: {
  id: StepId;
  title: string;
  body: string;
  cta: string;
  /** Absent for WhatsApp, which connects in place. */
  href?: string;
}[] = [
  {
    // §33
    id: "facebook",
    title: "חברו את הלידים שלכם",
    body: "חברו את טפסי הלידים של Facebook כדי שלידים חדשים ייכנסו אוטומטית ל-Label.",
    cta: "חיבור Facebook",
    href: "/api/integrations/facebook/connect?from=/onboarding/integrations",
  },
  {
    // §34
    id: "google",
    title: "חברו את היומן שלכם",
    body: "חברו את חשבון Google כדי לסנכרן את היומן והפגישות שלכם עם Label.",
    cta: "חיבור Google",
    href: "/api/integrations/google-calendar/connect?from=/onboarding/integrations",
  },
  {
    // §35 — no href: the QR panel below is the connect flow.
    id: "whatsapp",
    title: "חברו את הוואטסאפ שלכם",
    body: "חברו את הוואטסאפ כדי לנהל שיחות עם לקוחות וליהנות מיכולות התקשורת של Label.",
    cta: "חיבור וואטסאפ",
  },
];

/** §32 — the same secondary CTA on every step. */
const SKIP_LABEL = "דלג כרגע";

export function IntegrationsStepClient({
  /** Which integrations already have a live connection, resolved server-side.
   *  A returning OAuth bounce lands here with one more of them true. */
  connected,
}: {
  connected: Partial<Record<StepId, boolean>>;
}) {
  const router = useRouter();
  const params = useSearchParams();

  // Resume on the step the OAuth bounce came back to, so a returning user sees
  // the result of what they just did rather than restarting at Facebook.
  const [index, setIndex] = React.useState(() => {
    const from = params?.get("step");
    const i = STEPS.findIndex((s) => s.id === from);
    if (i >= 0) return i;
    // Otherwise open on the first step that is not already connected.
    const firstUnconnected = STEPS.findIndex((s) => !connected[s.id]);
    return firstUnconnected < 0 ? STEPS.length - 1 : firstUnconnected;
  });
  const [leaving, setLeaving] = React.useState(false);
  const [showWhatsApp, setShowWhatsApp] = React.useState(false);

  const step = STEPS[index];
  const isLast = index === STEPS.length - 1;
  const isConnected = Boolean(connected[step.id]);

  const advance = React.useCallback(() => {
    if (isLast) {
      setLeaving(true);
      // §32 — onboarding continues to the plan step. Integrations are
      // optional, so this is reached whether they connected all three or
      // skipped all three.
      router.push("/onboarding/plan");
      return;
    }
    setShowWhatsApp(false);
    setIndex((i) => i + 1);
  }, [isLast, router]);

  const connect = () => {
    if (step.id === "whatsapp") {
      setShowWhatsApp(true);
      return;
    }
    if (step.href) {
      // Full navigation — this leaves the app for the provider's consent page.
      window.location.assign(`${step.href}&step=${step.id}`);
    }
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-white p-3 sm:p-6">
      <main className="relative z-10 mx-auto flex w-full max-w-[680px] flex-1 flex-col overflow-hidden rounded-xl bg-white px-5 py-6 sm:px-10 sm:py-8">
        <header className="flex justify-start">
          <img src="/assets/logo.svg" alt="Label" width={100} height={35} />
        </header>

        <div className="scrollbar-modern mt-8 flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto pl-1">
          <div className="flex flex-col gap-2">
            <span className="text-[12.5px] font-semibold text-[var(--color-primary-strong)]">
              {`שלב ${index + 1} מתוך ${STEPS.length}`}
            </span>
            <h1 className="text-[30px] font-bold leading-[1.1] tracking-tight text-[var(--color-fg)] sm:text-[36px]">
              {step.title}
            </h1>
            <p className="max-w-[460px] text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
              {step.body}
            </p>
          </div>

          {/* Progress dots — one per integration step. */}
          <div className="flex items-center gap-2" aria-hidden="true">
            {STEPS.map((s, i) => (
              <span
                key={s.id}
                className={[
                  "h-1.5 rounded-full transition-all",
                  i === index
                    ? "w-8 bg-[var(--color-primary)]"
                    : connected[s.id]
                      ? "w-4 bg-[var(--color-primary)]/45"
                      : "w-4 bg-[var(--color-border)]",
                ].join(" ")}
              />
            ))}
          </div>

          {isConnected ? (
            <div className="flex items-center gap-2.5 rounded-2xl bg-[var(--color-primary-bg)] px-4 py-3.5 text-[13.5px] font-semibold text-[var(--color-primary-strong)]">
              <CircleCheckIcon size={18} />
              <span>החיבור הושלם בהצלחה</span>
            </div>
          ) : step.id === "whatsapp" && showWhatsApp ? (
            <WahaConnectPanel heading="סרקו את הקוד מהוואטסאפ שלכם" />
          ) : null}

          {error(step.id, params)}
        </div>

        <div className="mt-6 flex shrink-0 flex-col gap-3 sm:flex-row-reverse sm:items-center">
          {isConnected ? (
            <button
              type="button"
              onClick={advance}
              disabled={leaving}
              className="inline-flex h-12 items-center justify-center rounded-full bg-[var(--color-primary)] px-8 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:opacity-60 sm:min-w-[180px]"
            >
              {leaving ? <SpinnerIcon size={18} /> : isLast ? "סיום" : "המשך"}
            </button>
          ) : (
            <button
              type="button"
              onClick={connect}
              disabled={leaving}
              className="inline-flex h-12 items-center justify-center rounded-full bg-[var(--color-primary)] px-8 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:opacity-60 sm:min-w-[180px]"
            >
              {step.cta}
            </button>
          )}

          {/* §32 — every step must offer this, including the last one. */}
          <button
            type="button"
            onClick={advance}
            disabled={leaving}
            className="inline-flex h-12 items-center justify-center rounded-full px-6 text-[14px] font-semibold text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)] disabled:opacity-60"
          >
            {SKIP_LABEL}
          </button>
        </div>

        <p className="mt-3 shrink-0 text-[12px] text-[var(--color-fg-subtle)]">
          {/* §32 — tell them where it lives if they skip, so skipping is not a
              dead end. */}
          תמיד אפשר לחבר מאוחר יותר דרך אינטגרציות.
        </p>
      </main>
    </div>
  );
}

/**
 * Surface a failed OAuth bounce.
 *
 * The connect routes append their own `?error=` on the way back. Showing it
 * here matters because the alternative is a card that silently still says
 * "not connected" after the user did everything right, with no clue why.
 */
function error(
  stepId: StepId,
  params: ReturnType<typeof useSearchParams>,
): React.ReactNode {
  const raw = params?.get("error");
  if (!raw) return null;
  const step = params?.get("step");
  if (step && step !== stepId) return null;
  return (
    <p
      role="alert"
      className="rounded-2xl bg-[#FFF1F0] px-4 py-3 text-[13px] font-medium text-[#B3261E]"
    >
      החיבור לא הושלם. אפשר לנסות שוב או לדלג ולחבר מאוחר יותר.
    </p>
  );
}
