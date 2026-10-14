"use client";

/* eslint-disable @next/next/no-img-element */
import * as React from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  LockIcon,
  SpinnerIcon,
} from "@/components/icons";
import {
  FilledCheck,
  TrialCheckoutDialog,
} from "@/components/dashboard/TrialCheckoutDialog";
import { HostedFieldsCheckoutModal } from "@/components/dashboard/HostedFieldsCheckoutModal";
import {
  createHostedFieldsCheckoutAction,
  type HostedFieldsCheckoutResult,
} from "@/app/dashboard/settings/hosted-fields-actions";
import { reconcileTranzilaCheckoutAction } from "@/app/dashboard/settings/billing-actions";
import {
  createStripeCheckoutAction,
  stripeIsActiveAction,
} from "@/app/dashboard/settings/stripe-billing-actions";
import { captureAttribution, trackMeta } from "@/lib/tracking/meta/client";
import {
  ContentType,
  eventId,
  META_CURRENCY,
} from "@/lib/tracking/meta/constants";
import {
  TRIAL_OFFER_CADENCE,
  TRIAL_OFFER_CONTENT_ID,
  TRIAL_OFFER_DAYS,
  TRIAL_OFFER_PLAN,
} from "@/lib/billing/trial-offer";
import { TESTIMONIALS } from "@/components/landing/data";

/**
 * The post-onboarding paywall — Dev Corrections (10) §1.
 *
 * Replaces the plan-selection screen: "The user should not need to select a
 * plan at this stage. The flow should continue directly to a free trial of the
 * Basic plan." There is one offer and one CTA; the CTA opens the §2 payment
 * popup (`TrialCheckoutDialog`).
 *
 * Rendered in two places, which is why the checkout lives here rather than in
 * a page:
 *   - /onboarding/plan, the last onboarding step (with a "חזור" back to the
 *     integrations step), and
 *   - the dashboard's hard paywall, for an owner whose one trial is still
 *     unclaimed — otherwise onboarding's screen and the wall they hit a click
 *     later would sell two different things.
 *
 * Provider routing matches the rest of billing: Stripe when configured, the
 * legacy Tranzila hosted fields otherwise.
 */

/** Social-proof count from the reference design. Kept in one place so it is
 *  easy to keep honest — it is a factual claim about the customer base. */
const BUSINESS_COUNT = "1,200+";

const ASSURANCES = [
  "לא יבוצע חיוב במהלך תקופת הניסיון",
  "ניתן לבטל לפני סיום התקופה",
  "באפשרותך לבטל בכל שלב",
  "פרטי האשראי נשמרים במערכת מאובטחת",
];

const STEPS = [
  {
    title: "היום: התחלת ניסיון חינם",
    body: "מגדירים פרטים ומתחילים להשתמש ב-Label מיד, ללא עלות או התחייבות.",
  },
  {
    title: "משתמשים ומכירים את המערכת",
    body: "מייבאים את הלקוחות שלכם, מכירים את כל הפיצ׳רים ומתחילים לנהל את העסק בצורה מסודרת.",
  },
  {
    title: `לאחר ${TRIAL_OFFER_DAYS} ימים`,
    body: "אם תבחרו להמשיך, תתחיל החבילה הבסיסית בחיוב שנתי. אפשר לבטל בכל שלב במהלך תקופת הניסיון.",
  },
];

type TranzilaSession = Extract<HostedFieldsCheckoutResult, { ok: true }>;

export function TrialPaywall({
  onBack,
  notice,
  secondary,
  footer,
}: {
  /** Renders the "חזור" button. Onboarding passes one; the dashboard wall
   *  has nowhere to go back to, so it offers sign-out in `footer` instead. */
  onBack?: () => void;
  /** A line above the offer explaining why the user is here (e.g. a spent
   *  "pay later" grant). */
  notice?: string | null;
  /** Quiet extra option under the fine print (onboarding's "pay later"). */
  secondary?: React.ReactNode;
  /** Below the whole layout (team switcher, sign-out). */
  footer?: React.ReactNode;
}) {
  // Resolved from the server so the Tranzila → Stripe cutover needs no client
  // redeploy. Null until it answers; `start` waits for it rather than guessing,
  // since guessing "not Stripe" would open the wrong provider's form.
  const [stripeActive, setStripeActive] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    let alive = true;
    void stripeIsActiveAction().then((active) => {
      if (alive) setStripeActive(active);
    });
    return () => {
      alive = false;
    };
  }, []);

  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [clientSecret, setClientSecret] = React.useState<string | null>(null);
  const [dialogError, setDialogError] = React.useState<string | null>(null);
  const [tranzila, setTranzila] = React.useState<TranzilaSession | null>(null);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** Bumped on every open and close, so a session that lands after the
   *  customer closed the popup is dropped instead of reopening it. */
  const attemptRef = React.useRef(0);

  const trackCheckout = (sessionId: string) =>
    trackMeta(
      "InitiateCheckout",
      {
        content_type: ContentType.subscription,
        content_ids: [TRIAL_OFFER_CONTENT_ID],
        value: 0, // nothing is charged until the trial ends
        currency: META_CURRENCY,
      },
      eventId.initiateCheckout(sessionId),
    );

  const start = async () => {
    setError(null);
    // UTM / fbclid context for the server-side revenue events, captured while
    // we still have the browser.
    const tracking = captureAttribution();

    setPending(true);
    const useStripe = stripeActive ?? (await stripeIsActiveAction());

    if (useStripe) {
      // §2 — the popup opens at once with its summary; the payment form fills
      // in when the session lands, rather than the CTA spinning first.
      const attempt = ++attemptRef.current;
      setClientSecret(null);
      setDialogError(null);
      setDialogOpen(true);
      setPending(false);

      const res = await createStripeCheckoutAction({
        plan: TRIAL_OFFER_PLAN,
        cadence: TRIAL_OFFER_CADENCE,
        mode: "trial",
        tracking,
      });
      if (attempt !== attemptRef.current) return;
      if (!res.ok) {
        setDialogError(res.error);
        return;
      }
      trackCheckout(res.sessionId);
      if (res.kind === "embedded") {
        setClientSecret(res.clientSecret);
      } else {
        // No publishable key on this deploy: Stripe's hosted page instead.
        window.location.assign(res.url);
      }
      return;
    }

    const res = await createHostedFieldsCheckoutAction({
      plan: TRIAL_OFFER_PLAN,
      cadence: TRIAL_OFFER_CADENCE,
      // Forced rather than left to TRANZILA_TRIAL_ENABLED: every word on this
      // screen promises free days, so a spent trial must be refused and said
      // so — never quietly turned into an immediate charge.
      mode: "trial",
    });
    setPending(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    trackCheckout(res.sessionId);
    setTranzila(res);
  };

  const closeDialog = React.useCallback(() => {
    attemptRef.current += 1;
    setDialogOpen(false);
    setClientSecret(null);
    setDialogError(null);
  }, []);

  // Tranzila verified and provisioned server-side. Reconcile, then a full
  // navigation so the dashboard layout re-evaluates access on the server.
  const onTranzilaComplete = async () => {
    const sessionId = tranzila?.sessionId ?? "";
    setTranzila(null);
    if (sessionId) {
      trackMeta(
        "Subscribe",
        {
          content_type: ContentType.subscription,
          content_ids: [TRIAL_OFFER_CONTENT_ID],
          value: 0, // trial start
          currency: META_CURRENCY,
        },
        eventId.subscribe(sessionId),
      );
      await reconcileTranzilaCheckoutAction(sessionId);
    }
    window.location.assign("/dashboard?tranzila=success");
  };

  return (
    <div
      dir="rtl"
      className="min-h-dvh bg-[#F4F5FA] bg-[radial-gradient(1200px_600px_at_85%_-10%,var(--color-primary-bg)_0%,transparent_60%)]"
    >
      <div className="mx-auto grid w-full max-w-[1320px] gap-4 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-6 sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pt-[max(1.5rem,env(safe-area-inset-top))] lg:min-h-dvh lg:grid-cols-2 lg:gap-6">
        {/* The offer — RTL start (right). */}
        <main className="flex flex-col items-center justify-center px-2 pb-4 pt-6 sm:px-6 lg:py-10">
          <div className="w-full max-w-[520px] text-center">
            <img
              src="/assets/logo.svg"
              alt="Label"
              width={128}
              height={32}
              className="mx-auto h-8 w-auto select-none"
              draggable={false}
            />

            <h1 className="mt-7 text-[30px] font-bold leading-[1.12] tracking-tight text-[#0E1015] sm:mt-9 sm:text-[40px]">
              התחילו {TRIAL_OFFER_DAYS} ימי ניסיון חינם
              <br />
              <span className="text-[var(--color-primary-strong)]">
                ללא עלות או התחייבות
              </span>
            </h1>

            {notice && (
              <p className="mx-auto mt-4 max-w-[460px] rounded-xl bg-[var(--color-primary-bg)] px-4 py-2.5 text-[13.5px] leading-relaxed text-[var(--color-primary-accessible)]">
                {notice}
              </p>
            )}

            <p className="mx-auto mt-4 max-w-[440px] text-balance text-[15px] leading-relaxed text-[#4B5063]">
              גלו איך Label עוזרת לכם לנהל לקוחות, משימות, פגישות, הצעות מחיר
              ותקשורת – הכל במקום אחד.
            </p>

            <ul className="mx-auto mt-6 flex w-fit flex-col gap-3 text-start">
              {ASSURANCES.map((line) => (
                <li
                  key={line}
                  className="flex items-center gap-2.5 text-[14.5px] text-[#1F2233]"
                >
                  <FilledCheck />
                  <span>{line}</span>
                </li>
              ))}
            </ul>

            <button
              type="button"
              onClick={() => void start()}
              disabled={pending}
              className="mt-8 inline-flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-[var(--color-primary)] text-[16.5px] font-semibold text-white shadow-[0_16px_32px_-14px_rgba(139,155,255,0.85)] outline-none transition-[filter,opacity] hover:brightness-105 focus-visible:ring-4 focus-visible:ring-[var(--color-primary-soft)] disabled:cursor-wait disabled:opacity-80"
            >
              <span>התחילו ניסיון חינם</span>
              {pending ? <SpinnerIcon size={18} /> : <ArrowLeftIcon size={18} />}
            </button>

            {onBack && (
              <button
                type="button"
                onClick={onBack}
                disabled={pending}
                className="mt-3 inline-flex h-12 w-full items-center justify-center rounded-2xl border border-[var(--color-primary)]/30 bg-white text-[15px] font-medium text-[var(--color-primary-strong)] outline-none transition-colors hover:bg-[var(--color-primary-bg)] focus-visible:ring-4 focus-visible:ring-[var(--color-primary)]/30 disabled:opacity-60"
              >
                חזור
              </button>
            )}

            {error && (
              <p
                role="alert"
                className="mt-3 text-[13px] font-medium text-[#B3261E]"
              >
                {error}
              </p>
            )}

            <p className="mt-5 rounded-2xl border border-[#FBCFD3] bg-[#FFF3F4] px-4 py-3 text-[13.5px] leading-relaxed text-[#D92D3A]">
              התחייבות להחזר כספי מלא ל-{TRIAL_OFFER_DAYS} ימים. תוכלו להתנסות
              בראש שקט, ורק לאחר מכן להחליט אם להמשיך.
            </p>

            <p className="mx-auto mt-4 flex max-w-[460px] items-start justify-center gap-1.5 text-[12px] leading-relaxed text-[#6B7280]">
              <LockIcon size={13} className="mt-[3px] shrink-0" />
              <span>
                פרטי האשראי נדרשים כדי למנוע שימוש לרעה של תקופת הניסיון
                ולהבטיח שימוש הוגן במערכת.
              </span>
            </p>

            {secondary}
          </div>
        </main>

        {/* How it works + social proof — RTL end (left). */}
        <aside className="flex flex-col justify-center rounded-[28px] border border-[#E9EAF2] bg-white/85 px-5 py-8 shadow-[0_20px_60px_-40px_rgba(40,40,90,0.35)] backdrop-blur-sm sm:px-9 lg:my-4 lg:py-10">
          <HowItWorks />
          <Testimonials />
        </aside>
      </div>

      {footer}

      <TrialCheckoutDialog
        open={dialogOpen}
        clientSecret={clientSecret}
        error={dialogError}
        onClose={closeDialog}
      />

      {tranzila && (
        <HostedFieldsCheckoutModal
          session={tranzila}
          heading="התחלת תקופת ניסיון"
          submitLabel="התחילו ניסיון חינם"
          onClose={() => setTranzila(null)}
          onComplete={() => void onTranzilaComplete()}
          // Includes the "stranded" case — card verified, provisioning failed
          // — whose point is telling the customer NOT to enter the card again.
          onError={(message) => {
            setTranzila(null);
            setError(message);
          }}
        />
      )}
    </div>
  );
}

function HowItWorks() {
  return (
    <section>
      <h2 className="text-center text-[24px] font-bold text-[#0E1015] sm:text-[26px]">
        איך זה עובד?
      </h2>
      <ol className="relative mx-auto mt-7 flex max-w-[480px] flex-col gap-6">
        {/* The timeline rail, threaded behind the step numbers. */}
        <span
          aria-hidden
          className="absolute bottom-5 start-5 top-5 w-px bg-gradient-to-b from-[var(--color-primary)]/30 to-[var(--color-primary)]"
        />
        {STEPS.map((step, i) => (
          <li key={step.title} className="relative flex items-start gap-4">
            <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[var(--color-primary)]/30 bg-[var(--color-primary-bg)] text-[15px] font-bold text-[var(--color-primary-strong)]">
              {i + 1}
            </span>
            <div className="pt-0.5 text-start">
              <p className="text-[15.5px] font-bold text-[#0E1015]">
                {step.title}
              </p>
              <p className="mt-1 text-[13.5px] leading-relaxed text-[#5B5F73]">
                {step.body}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

const PER_PAGE = 2;

function Testimonials() {
  const pages = Math.ceil(TESTIMONIALS.length / PER_PAGE);
  const [page, setPage] = React.useState(0);
  const shown = TESTIMONIALS.slice(page * PER_PAGE, page * PER_PAGE + PER_PAGE);

  return (
    <section className="mt-9 border-t border-[#EDEEF3] pt-8">
      <h2 className="text-center text-[20px] font-bold text-[#0E1015] sm:text-[22px]">
        מה אומרים המשתמשים שלנו
      </h2>

      <div className="mx-auto mt-4 flex max-w-[480px] items-center justify-between gap-3 rounded-full border border-[#EDEEF3] bg-white py-1.5 pe-2 ps-4">
        <p className="flex items-center gap-2 text-[13px] text-[#4B5063]">
          <span className="h-2 w-2 shrink-0 rounded-full bg-[#22C55E]" />
          <span>
            <bdi className="font-bold text-[#0E1015]">{BUSINESS_COUNT}</bdi>{" "}
            בעלי עסקים כבר עובדים עם Label
          </span>
        </p>
        <span className="flex shrink-0">
          {TESTIMONIALS.slice(0, 3).map((t, i) => (
            <img
              key={t.name}
              src={t.img}
              alt=""
              width={30}
              height={30}
              className={`h-[30px] w-[30px] rounded-full border-2 border-white bg-[#F5F5F5] object-cover ${
                i > 0 ? "-ms-2" : ""
              }`}
            />
          ))}
        </span>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {shown.map((t) => (
          <figure
            key={t.name}
            className="flex flex-col rounded-2xl border border-[#EDEEF3] bg-white p-4 text-start"
          >
            <figcaption className="flex items-center gap-3">
              <img
                src={t.img}
                alt=""
                width={44}
                height={44}
                className="h-11 w-11 shrink-0 rounded-full bg-[#F5F5F5] object-cover"
              />
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-bold text-[#0E1015]">
                  {t.name}
                </span>
                <span className="block truncate text-[12px] text-[#6B7280]">
                  {t.role}
                </span>
                <span
                  className="mt-0.5 flex gap-0.5 text-[#F5B400]"
                  aria-label="5 כוכבים"
                >
                  {Array.from({ length: 5 }, (_, i) => (
                    <Star key={i} />
                  ))}
                </span>
              </span>
            </figcaption>
            <blockquote className="mt-3 text-[13px] leading-relaxed text-[#4B5063]">
              {t.quote}
            </blockquote>
          </figure>
        ))}
      </div>

      {pages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={() => setPage((p) => (p - 1 + pages) % pages)}
            aria-label="הקודם"
            className="grid h-9 w-9 place-items-center rounded-full border border-[#E7E8EC] bg-white text-[#1F2233] transition-colors hover:bg-[#F7F7FC]"
          >
            <ArrowRightIcon size={16} />
          </button>
          <span className="flex items-center gap-1.5">
            {Array.from({ length: pages }, (_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setPage(i)}
                aria-label={`עמוד ${i + 1}`}
                aria-current={i === page}
                className={`h-2 rounded-full transition-all ${
                  i === page ? "w-5 bg-[var(--color-primary)]" : "w-2 bg-[#D9DBE5]"
                }`}
              />
            ))}
          </span>
          <button
            type="button"
            onClick={() => setPage((p) => (p + 1) % pages)}
            aria-label="הבא"
            className="grid h-9 w-9 place-items-center rounded-full border border-[#E7E8EC] bg-white text-[#1F2233] transition-colors hover:bg-[#F7F7FC]"
          >
            <ArrowLeftIcon size={16} />
          </button>
        </div>
      )}
    </section>
  );
}

function Star() {
  return (
    <svg width={13} height={13} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2.5l2.9 5.9 6.5.95-4.7 4.58 1.1 6.47L12 17.9 6.1 20.9l1.1-6.47-4.7-4.58 6.5-.95L12 2.5z" />
    </svg>
  );
}
