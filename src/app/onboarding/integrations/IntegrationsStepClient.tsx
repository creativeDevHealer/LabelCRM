"use client";

/* eslint-disable @next/next/no-img-element */
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { WahaConnectPanel } from "@/components/dashboard/WahaConnectPanel";
import { BrandIcon } from "@/components/dashboard/IntegrationBrandIcons";
import { CircleCheckIcon, SpinnerIcon } from "@/components/icons";
import { TutorialVideoButton } from "@/components/help/TutorialVideo";
import { tutorialForIntegration } from "@/lib/help/tutorial-videos";

/**
 * Onboarding integrations — Dev Corrections §32–§35, reworked per QA 31/08 §7.
 *
 * §32 asks for the three most important integrations: all optional, each
 * skippable, each connectable later from אינטגרציות. That was originally built
 * as three sequential sub-steps (Facebook → Google → WhatsApp), one card at a
 * time, because §32 calls each of them a "step".
 *
 * QA 31/08 §7 asks for the opposite shape and gives the reason: "the
 * integrations could all appear on the same screen, allowing the user to
 * connect any of them or skip the whole integrations screen." Three sequential
 * screens turn skipping into three separate refusals, and make it easy to
 * believe a skip has dropped you out of the funnel entirely.
 *
 * The per-step skip §32 asked for survives in substance — every row is
 * independently connectable and nothing here is required — while the single
 * secondary CTA now skips the screen as a whole.
 *
 * Facebook and Google leave the app for OAuth and come back to this route (the
 * connect routes' return-path allowlist covers /onboarding for exactly this).
 * WhatsApp does not: WAHA pairs by QR scan, so its panel expands inline — a
 * bounce would have nowhere to bounce to.
 */

type IntegrationId = "facebook" | "google" | "whatsapp";

const INTEGRATIONS: {
  id: IntegrationId;
  /** Catalog id, for the shared brand glyph. */
  brandId: string;
  title: string;
  body: string;
  /** Absent for WhatsApp, which connects in place. */
  href?: string;
}[] = [
  {
    // §33
    id: "facebook",
    brandId: "facebook-lead-forms",
    title: "Facebook",
    body: "לידים חדשים מטפסי הלידים שלכם ייכנסו אוטומטית ל-Label.",
    href: "/api/integrations/facebook/connect?from=/onboarding/integrations",
  },
  {
    // §34 — QA 29-09 §3.2: presented as the calendar connection it is here.
    id: "google",
    brandId: "google-calendar",
    title: "יומן Google",
    body: "סנכרון היומן והפגישות שלכם עם Label, בשני הכיוונים.",
    href: "/api/integrations/google-calendar/connect?from=/onboarding/integrations",
  },
  {
    // §35 — no href: the QR panel is the connect flow.
    id: "whatsapp",
    brandId: "whatsapp-waha",
    title: "וואטסאפ",
    body: "ניהול שיחות עם לקוחות ישירות מתוך המערכת.",
  },
];

/** §32 — the secondary CTA. Skips the screen now, not one row. */
const SKIP_LABEL = "דלג כרגע";

export function IntegrationsStepClient({
  /** Which integrations already have a live connection, resolved server-side.
   *  A returning OAuth bounce lands here with one more of them true. */
  connected,
  googleAccount = null,
}: {
  connected: Partial<Record<IntegrationId, boolean>>;
  /** The Google account the user signed in with, if they did. Signing in
   *  grants no calendar access (separate Google project, identity scopes
   *  only), so the card still needs a connect — but it can name the account,
   *  and the connect route pre-selects it, making it one consent screen. */
  googleAccount?: string | null;
}) {
  const router = useRouter();
  const params = useSearchParams();

  const [leaving, setLeaving] = React.useState(false);

  // WhatsApp's QR panel is heavy and pointless until asked for, so the row
  // expands on demand. Someone who returns with WhatsApp already connected
  // never sees it at all.
  const [showWhatsApp, setShowWhatsApp] = React.useState(false);

  // QA 29-09 §3.4 — WhatsApp connects in place (QR scan), so its "connected"
  // state is learned live from the panel rather than from the server render.
  const [liveConnected, setLiveConnected] = React.useState<
    Partial<Record<IntegrationId, boolean>>
  >({});
  const markWhatsAppConnected = React.useCallback(
    () => setLiveConnected((c) => (c.whatsapp ? c : { ...c, whatsapp: true })),
    [],
  );
  const isConnectedId = (id: IntegrationId) =>
    Boolean(connected[id] || liveConnected[id]);

  const anyConnected = INTEGRATIONS.some((i) => isConnectedId(i.id));

  const finish = React.useCallback(() => {
    setLeaving(true);
    // §32 — onboarding continues to the plan step. Integrations are optional,
    // so this is reached whether they connected all three or none.
    router.push("/onboarding/plan");
  }, [router]);

  const connect = (id: IntegrationId) => {
    const integration = INTEGRATIONS.find((i) => i.id === id);
    if (!integration) return;
    if (id === "whatsapp") {
      setShowWhatsApp(true);
      return;
    }
    if (integration.href) {
      // Full navigation — this leaves the app for the provider's consent page.
      window.location.assign(`${integration.href}&step=${id}`);
    }
  };

  // The Facebook route appends `?error=&step=` on the way back; the Google
  // callback reports its own failures as `?gcal=error`.
  const failedStep = params?.get("error")
    ? params?.get("step")
    : params?.get("gcal") === "error"
      ? "google"
      : null;

  return (
    // Spec 8 §22 — block padding floored by the iOS safe-area insets.
    <div className="flex h-dvh flex-col overflow-hidden bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:p-6 sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pt-[max(1.5rem,env(safe-area-inset-top))]">
      <main className="relative z-10 mx-auto flex w-full max-w-[680px] flex-1 flex-col overflow-hidden rounded-xl bg-white px-5 py-6 sm:px-10 sm:py-8">
        <header className="flex shrink-0 justify-start">
          <img src="/assets/logo.svg" alt="Label" width={100} height={35} />
        </header>

        <div className="scrollbar-modern mt-8 flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto pl-1">
          <div className="flex flex-col gap-2">
            <span className="text-[12.5px] font-semibold text-[var(--color-primary-strong)]">
              השלב האחרון
            </span>
            <h1 className="text-[28px] font-bold leading-[1.1] tracking-tight text-[var(--color-fg)] sm:text-[36px]">
              חברו את הכלים שאתם כבר עובדים איתם
            </h1>
            <p className="max-w-[520px] text-[14px] leading-relaxed text-[var(--color-fg-muted)]">
              אפשר לחבר את כולם, חלק מהם, או לדלג ולחזור לזה מאוחר יותר. שום דבר
              כאן אינו חובה.
            </p>
          </div>

          <ul className="flex flex-col gap-3">
            {INTEGRATIONS.map((integration) => {
              const isConnected = isConnectedId(integration.id);
              const expanded =
                integration.id === "whatsapp" && showWhatsApp && !isConnected;
              const signedInGoogle =
                integration.id === "google" && !isConnected
                  ? googleAccount
                  : null;

              return (
                <li
                  key={integration.id}
                  className="rounded-2xl border border-[var(--color-border-soft)] p-4"
                >
                  <div className="flex flex-wrap items-center gap-3 sm:flex-nowrap">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white ring-1 ring-[var(--color-border-soft)]">
                      <BrandIcon
                        id={
                          integration.id === "google"
                            ? "google-calendar-app"
                            : integration.brandId
                        }
                      />
                    </span>

                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-semibold text-[var(--color-fg)]">
                        {integration.title}
                      </p>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
                        {integration.body}
                      </p>
                      {(() => {
                        const video = tutorialForIntegration(integration.brandId);
                        return video ? (
                          <TutorialVideoButton
                            video={video}
                            className="mt-2 h-8 px-3 text-[12.5px]"
                          />
                        ) : null;
                      })()}
                      {signedInGoogle && (
                        <p className="mt-1 text-[12.5px] font-medium text-[var(--color-primary-strong)]">
                          נכנסתם עם <bdi>{signedInGoogle}</bdi> — נשאר רק לאשר
                          גישה ליומן.
                        </p>
                      )}
                    </div>

                    {isConnected ? (
                      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--color-primary-bg)] px-3.5 py-2 text-[13px] font-semibold text-[var(--color-primary-strong)]">
                        <CircleCheckIcon size={16} />
                        מחובר
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => connect(integration.id)}
                        disabled={leaving || expanded}
                        className="inline-flex h-10 shrink-0 items-center justify-center rounded-full bg-[var(--color-primary)] px-6 text-[13.5px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:opacity-60"
                      >
                        {expanded
                          ? "ממתין לסריקה"
                          : signedInGoogle
                            ? "אישור גישה"
                            : "חיבור"}
                      </button>
                    )}
                  </div>

                  {/* Showing the failure on the row it belongs to matters: the
                      alternative is a row that silently still says "connect"
                      after the user did everything right, with no clue why. */}
                  {failedStep === integration.id && (
                    <p
                      role="alert"
                      className="mt-3 rounded-xl bg-[#FFF1F0] px-3.5 py-2.5 text-[12.5px] font-medium text-[#B3261E]"
                    >
                      החיבור לא הושלם. אפשר לנסות שוב או לדלג ולחבר מאוחר יותר.
                    </p>
                  )}

                  {expanded && (
                    <div className="mt-4 border-t border-[var(--color-border-soft)] pt-4">
                      <WahaConnectPanel
                        heading="סרקו את הקוד מהוואטסאפ שלכם"
                        onConnected={markWhatsAppConnected}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {/* QA 29-09 §3.1 — a quiet pointer, not a primary element. */}
          <p className="text-[12.5px] leading-relaxed text-[var(--color-fg-muted)]">
            חיבורים נוספים ניתן לבצע בהמשך, כולל חיבור דפי נחיתה ואתרי אינטרנט
            באמצעות Webhook בצורה קלה ופשוטה.
          </p>
        </div>

        <div className="mt-6 flex shrink-0 flex-col gap-3 sm:flex-row-reverse sm:items-center">
          <button
            type="button"
            onClick={finish}
            disabled={leaving}
            className="inline-flex h-12 items-center justify-center rounded-full bg-[var(--color-primary)] px-8 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)] disabled:opacity-60 sm:min-w-[180px]"
          >
            {leaving ? <SpinnerIcon size={18} /> : anyConnected ? "סיום" : "המשך"}
          </button>

          {/* §32 — skipping must always be available. It skips the whole screen
              now rather than advancing one row at a time. Hidden once something
              is connected, where "המשך" is the honest label for the same act. */}
          {!anyConnected && (
            <button
              type="button"
              onClick={finish}
              disabled={leaving}
              className="inline-flex h-12 items-center justify-center rounded-full px-6 text-[14px] font-semibold text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)] disabled:opacity-60"
            >
              {SKIP_LABEL}
            </button>
          )}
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
