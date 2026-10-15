"use client";

/* eslint-disable @next/next/no-img-element */
import * as React from "react";
import type {
  Appearance,
  CustomFontSource,
  Stripe,
  StripeCheckoutLoadActionsSuccess,
  StripeCheckoutPaymentElementOptions,
  StripeCheckoutSession,
} from "@stripe/stripe-js";
import { CrownIcon, LockIcon, XIcon } from "@/components/icons";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { getStripeJs } from "@/lib/stripe/browser";
import {
  TRIAL_OFFER_DAYS,
  TRIAL_OFFER_FEATURES,
  TRIAL_OFFER_YEARLY_PRICE,
  formatShekels,
} from "@/lib/billing/trial-offer";

/**
 * The trial payment popup — Dev Corrections (10) §2, §3.
 *
 * "30-day free trial → Basic plan billed annually", opened from the CTA on the
 * paywall. The dashboard uses an order summary beside the payment form; the
 * onboarding flow uses a compact single-column checkout.
 *
 * What the popup does NOT ask for is as deliberate as what it shows. §2: the
 * email and phone were collected at signup/onboarding, and the brief says not
 * to show those fields when Stripe can do without them. It can: the Checkout
 * Session is created with a Customer that already carries both (see
 * `ensureStripeCustomer`, which also fills them in on an older Customer that
 * lacks them), and a session with a Customer never asks for an email.
 * Stripe's receipt and every later payment email go to that same address.
 * The cardholder name the reference mock shows is left out on the same
 * principle: Stripe does not need it to verify a card.
 *
 * Do NOT also pass the email as a Stripe.js `defaultValues` entry: on a
 * session that already has a Customer email, Stripe rejects it with an
 * IntegrationError and the payment form never loads.
 *
 * The payment methods are Stripe's Payment Element in tab layout: card, plus
 * Apple Pay and Google Pay on devices that genuinely offer them (the tab
 * simply does not render elsewhere — see docs/stripe-setup.md §7 for the
 * domain registration a wallet tab needs). One CTA confirms whichever tab is
 * selected; on a wallet tab, Stripe opens the wallet sheet from it.
 *
 * Stripe still owns the session — the trial, the totals, 3-D Secure, the
 * metadata the webhook reads. This file is layout.
 */

type CheckoutSdk = ReturnType<Stripe["initCheckoutElementsSdk"]>;

/** The app's `--color-primary` (globals.css), as literals: Stripe renders in
 *  an iframe and cannot read the page's CSS variables. Keep in step with the
 *  tokens — the paywall used to carry its own darker violet, and the client
 *  flagged it as off-brand next to the rest of onboarding. */
const ACCENT = "#8B9BFF";
const ACCENT_SOFT = "#C8C0FB"; // --color-primary-soft
const ACCENT_BG = "#F1EEFF"; // --color-primary-bg
const ACCENT_GLOW = "rgba(139, 155, 255, 0.22)";

/**
 * Close enough to the popup's own type and borders that Stripe's frame does
 * not read as a foreign widget. Stripe renders inside an iframe, so nothing
 * here inherits from the page — the font has to be handed over explicitly.
 */
const APPEARANCE: Appearance = {
  theme: "stripe",
  labels: "floating",
  variables: {
    fontFamily: "TalentFS, system-ui, -apple-system, 'Segoe UI', sans-serif",
    fontSizeBase: "14px",
    colorPrimary: ACCENT,
    colorText: "#0E1015",
    colorTextSecondary: "#6B7280",
    colorTextPlaceholder: "#9CA3AF",
    colorDanger: "#B3261E",
    colorBackground: "#FFFFFF",
    borderRadius: "12px",
    spacingUnit: "4px",
    gridRowSpacing: "12px",
  },
  rules: {
    ".Tab": {
      border: "1px solid #E7E8EC",
      boxShadow: "none",
      padding: "12px 14px",
    },
    ".Tab:hover": { borderColor: ACCENT_SOFT },
    ".Tab--selected": {
      borderColor: ACCENT,
      backgroundColor: ACCENT_BG,
      boxShadow: `0 0 0 1px ${ACCENT}`,
    },
    ".Tab--selected:hover": { borderColor: ACCENT },
    ".Tab--selected:focus": {
      borderColor: ACCENT,
      boxShadow: `0 0 0 1px ${ACCENT}, 0 0 0 4px ${ACCENT_GLOW}`,
    },
    ".TabLabel--selected": { color: ACCENT },
    ".TabIcon--selected": { fill: ACCENT, color: ACCENT },
    ".Input": { border: "1px solid #E7E8EC", boxShadow: "none" },
    ".Input:focus": {
      borderColor: ACCENT,
      boxShadow: `0 0 0 3px ${ACCENT_GLOW}`,
    },
  },
};

/**
 * The app font, loaded into Stripe's frame. Needs an absolute URL (the frame
 * lives on js.stripe.com) and a CORS header on /fonts, set in next.config.
 * If either is missing Stripe falls back to the system stack above — a
 * cosmetic loss, never a broken form.
 */
function appFonts(): CustomFontSource[] {
  const origin = window.location.origin;
  return [
    {
      family: "TalentFS",
      src: `url(${origin}/fonts/TalentFS/TalentFS-Regular.ttf)`,
      weight: "400",
      display: "swap",
    },
    {
      family: "TalentFS",
      src: `url(${origin}/fonts/TalentFS/TalentFS-Light.ttf)`,
      weight: "300",
      display: "swap",
    },
  ];
}

/**
 * Wallets first (QA 29-09 §4.3, Spec 8 §3.1): Stripe only renders a wallet tab
 * where the device can actually pay with it, and selects the FIRST available
 * tab — so Apple Pay / Google Pay open by default where supported and the
 * card form everywhere else. Link is off: it would add a "save with Link"
 * email field to the card form, the exact re-asking §2 rules out.
 */
const PAYMENT_OPTIONS: StripeCheckoutPaymentElementOptions = {
  layout: { type: "tabs" },
  paymentMethodOrder: ["apple_pay", "google_pay", "card"],
  wallets: { applePay: "auto", googlePay: "auto", link: "never" },
};

export function TrialCheckoutDialog({
  open,
  clientSecret,
  error: sessionError,
  compact = false,
  onClose,
}: {
  open: boolean;
  /** The open Checkout Session, or null while it is still being created —
   *  the popup opens at once and the form fills in when the session lands. */
  clientSecret: string | null;
  /** The session could not be created. */
  error?: string | null;
  /** Compact single-column checkout used at the end of onboarding. */
  compact?: boolean;
  onClose: () => void;
}) {
  const [session, setSession] = React.useState<StripeCheckoutSession | null>(
    null,
  );
  const [formReady, setFormReady] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const actionsRef = React.useRef<StripeCheckoutLoadActionsSuccess | null>(
    null,
  );
  const submittingRef = React.useRef(false);
  const paymentSlot = React.useRef<HTMLDivElement>(null);
  const titleId = React.useId();

  /**
   * `returnUrl` is deliberately not passed: the session already carries the
   * server-set `return_url` with Stripe's `{CHECKOUT_SESSION_ID}` placeholder,
   * which the dashboard reconciles on. Ref-guarded so a double press cannot
   * confirm twice.
   */
  const confirm = React.useCallback(async () => {
    const actions = actionsRef.current;
    if (!actions || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);

    const result = await actions.confirm();

    if (result.type === "error") {
      // Already Hebrew (the `he` locale), and specific — "your card was
      // declined" is more use to the customer than a generic failure line.
      setError(result.error.message ?? "אימות אמצעי התשלום נכשל. נסו שוב.");
      submittingRef.current = false;
      setSubmitting(false);
      return;
    }

    // A trial needs no redirect for most cards, so Stripe may leave us here
    // with a completed session. Carry its id: the dashboard reconciles on it,
    // and without it the customer would wait on the webhook behind the wall.
    if (result.session.status.type === "complete") {
      window.location.assign(
        `/dashboard?stripe=success&session=${encodeURIComponent(result.session.id)}`,
      );
      return;
    }

    submittingRef.current = false;
    setSubmitting(false);
  }, []);

  React.useEffect(() => {
    if (!open || !clientSecret) return;
    const stripeJs = getStripeJs();
    if (!stripeJs) {
      setError("טופס התשלום אינו זמין כרגע.");
      return;
    }

    let disposed = false;
    let payment: { destroy: () => void } | null = null;

    void (async () => {
      const stripe = await stripeJs;
      if (!stripe || disposed) return;

      const sdk: CheckoutSdk = stripe.initCheckoutElementsSdk({
        clientSecret,
        elementsOptions: { appearance: APPEARANCE, fonts: appFonts() },
      });

      // Rejects (rather than resolving to an error) on an integration
      // mistake; either way the customer needs a message, not a spinner.
      const loaded = await sdk.loadActions().catch(() => ({
        type: "error" as const,
        error: { message: undefined as string | undefined },
      }));
      if (disposed) return;
      if (loaded.type === "error") {
        setError(loaded.error.message ?? "טעינת טופס התשלום נכשלה.");
        return;
      }

      actionsRef.current = loaded.actions;
      if (!compact) {
        setSession(loaded.actions.getSession());
        sdk.on("change", setSession);
      }

      const slot = paymentSlot.current;
      if (!slot) return;
      const element = sdk.createPaymentElement(PAYMENT_OPTIONS);
      element.on("ready", () => {
        if (!disposed) setFormReady(true);
      });
      element.on("loaderror", () => {
        if (!disposed) setError("טעינת טופס התשלום נכשלה. נסו שוב.");
      });
      element.mount(slot);
      payment = element;
    })();

    return () => {
      disposed = true;
      payment?.destroy();
      actionsRef.current = null;
      submittingRef.current = false;
      setFormReady(false);
      setSession(null);
      setError(null);
      setSubmitting(false);
    };
  }, [open, clientSecret, compact]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // Never mid-confirm: the customer could not tell whether Escape
      // cancelled the verification or only hid it.
      if (e.key === "Escape" && !submitting) onClose();
    };
    document.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, submitting, onClose]);

  if (!open) return null;

  // What Stripe will actually charge when the trial ends, once the session
  // has loaded — it includes any extra seats, which the catalogue price does
  // not. Until then (and for anything that is not a yearly plan) the
  // catalogue figure stands in.
  const recurring = session?.recurring;
  const divisor = session?.minorUnitsAmountDivisor || 100;
  const charged =
    recurring?.interval === "year" && recurring.dueNext.total.minorUnitsAmount > 0
      ? recurring.dueNext.total.minorUnitsAmount / divisor
      : TRIAL_OFFER_YEARLY_PRICE;
  const days = recurring?.trial?.trialPeriodDays ?? TRIAL_OFFER_DAYS;

  const shownError = sessionError ?? error;
  const loading = !shownError && !formReady;

  return (
    <>
    {/* The dim + blur lives on its own empty layer, NOT on the scroll
        container below. Stripe animates its iframe's height on every tab
        switch (wallet ⇄ card); with `backdrop-filter` on an ancestor of that
        iframe, each resize frame re-rasterises the blurred layer and some
        GPUs (Android Chrome, emulators) drop the whole dialog for a frame —
        the popup flickered out on every tab change. */}
    <div
      aria-hidden="true"
      className="dialog-anim-backdrop fixed inset-0 z-[220] bg-[rgba(17,19,43,0.5)] backdrop-blur-[3px]"
    />
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-[220] overflow-y-auto sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      {/* Top-anchored at every width, never vertically centred: the card form
          is taller than a wallet tab, so a centred popup jumped up and down
          as the customer switched payment methods. Anchored, it only grows
          downward. */}
      <div
        className="flex min-h-full items-start justify-center px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-6 sm:pt-[max(1.5rem,6vh)]"
        onClick={(e) => {
          if (e.target === e.currentTarget && !submitting) onClose();
        }}
      >
        <div
          className={`dialog-anim-card relative flex w-full flex-col bg-white shadow-[0_30px_80px_-20px_rgba(17,19,43,0.45)] ${
            compact
              ? "max-w-[460px] rounded-[28px]"
              : "max-w-[460px] rounded-[28px] lg:max-w-[1000px]"
          }`}
        >
          <div
            className={`sticky top-0 z-10 items-start gap-3 border-b border-[#EDEEF3] bg-white px-4 pb-4 pt-[max(0.75rem,env(safe-area-inset-top))] sm:static sm:px-7 sm:py-4 ${
              compact
                ? "flex flex-row-reverse justify-between rounded-t-[28px]"
                : "flex flex-row-reverse justify-between rounded-t-[28px] lg:grid lg:grid-cols-[1fr_auto_1fr] lg:rounded-t-[28px]"
            }`}
          >
            <div
              className={
                compact
                  ? "text-start"
                  : "text-start lg:col-start-2 lg:text-center"
              }
            >
              <h2
                id={titleId}
                className="text-[16px] font-bold text-[#0E1015] sm:text-[17px]"
              >
                {compact ? (
                  "התחילו את תקופת הניסיון בחינם"
                ) : (
                  <>
                    <span className="lg:hidden">התחילו את תקופת הניסיון בחינם</span>
                    <span className="hidden lg:inline">סיכום הזמנה</span>
                  </>
                )}
              </h2>
              <p
                className={`mt-1 text-[13.5px] leading-relaxed text-[#4B5063] ${
                  compact ? "" : "lg:hidden"
                }`}
              >
                לא יבוצע חיוב היום. אמצעי התשלום יישמר לסיום תקופת הניסיון.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              aria-label="סגירה"
              className={`grid h-9 w-9 place-items-center rounded-full text-[#6B7280] outline-none transition-colors hover:bg-[#F3F4F8] focus-visible:ring-2 focus-visible:ring-[var(--color-primary-soft)] disabled:opacity-40 ${
                compact ? "" : "lg:col-start-3 lg:justify-self-end"
              }`}
            >
              <XIcon size={18} />
            </button>
          </div>

          <div
            className={`flex-1 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-7 ${
              compact
                ? ""
                : "flex flex-col gap-4 sm:gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-x-8"
            }`}
          >
            {!compact && (
              <PlanSummary
                charged={charged}
                days={days}
                className="hidden lg:col-start-2 lg:row-start-1 lg:block"
              />
            )}

            <section
              className={
                compact
                  ? "flex flex-col"
                  : "flex flex-col lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:border-e lg:border-[#EDEEF3] lg:pe-8"
              }
            >
              {!compact && (
                <>
                  <h3 className="hidden text-[24px] font-bold leading-tight text-[#0E1015] sm:text-[28px] lg:block">
                    אימות פרטים
                  </h3>
                  <p className="mt-2 hidden text-[14.5px] leading-relaxed text-[#4B5063] lg:block">
                    הזינו את פרטי אמצעי התשלום שלכם כדי להתחיל את תקופת הניסיון
                    החינמית.
                  </p>
                </>
              )}

              {!compact && (
                <p className="mt-2 hidden text-[12.5px] leading-relaxed text-[#6B7280] lg:block">
                  על ידי הרשמה אתם מסכימים ל
                  <a
                    href="/terms"
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-[var(--color-primary-accessible)] underline underline-offset-2"
                  >
                    תנאי השימוש
                  </a>{" "}
                  ול
                  <a
                    href="/privacy"
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-[var(--color-primary-accessible)] underline underline-offset-2"
                  >
                    מדיניות הפרטיות
                  </a>{" "}
                  שלנו.
                </p>
              )}

              <div className={compact ? "" : "mt-6"}>
                <p className="text-[15px] font-bold text-[#0E1015]">
                  פרטי אמצעי תשלום
                </p>
                <p className="mt-0.5 text-[13px] text-[#6B7280]">
                  לא ייגבה תשלום במהלך {days} ימי הניסיון.
                </p>

                <div
                  className={`relative mt-3 min-h-[188px] rounded-2xl border p-3 sm:p-4 ${
                    compact
                      ? "border-[var(--color-primary)] bg-white"
                      : "border-[var(--color-primary)] bg-white lg:border-[#EDEEF3] lg:bg-[#FCFCFE]"
                  }`}
                >
                  {loading && (
                    <div className="absolute inset-0 flex items-center justify-center gap-2 text-[13.5px] text-[#6B7280]">
                      <ButtonSpinner loading />
                      <span>טוען את טופס התשלום…</span>
                    </div>
                  )}
                  {/* Stripe mounts into this node, so it exists from the
                      start; hidden (not unmounted) until the frame is ready
                      so the tabs don't pop in over the spinner. */}
                  <div
                    ref={paymentSlot}
                    className={formReady ? "" : "invisible"}
                  />
                </div>
              </div>

              <p
                className={`mt-4 text-[12.5px] leading-relaxed text-[#4B5063] ${
                  compact ? "" : "lg:hidden"
                }`}
              >
                בהרשמה אתם מאשרים ל-Label לחייב בהתאם לתנאים עד לביטול.
                קראו את{" "}
                <a
                  href="/terms"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-[var(--color-primary-accessible)] underline underline-offset-2"
                >
                  תנאי השימוש
                </a>{" "}
                ואת{" "}
                <a
                  href="/privacy"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-[var(--color-primary-accessible)] underline underline-offset-2"
                >
                  מדיניות הפרטיות
                </a>
                .
              </p>

              {shownError && (
                <p
                  role="alert"
                  className="mt-3 rounded-xl bg-[#FFECEC] px-3 py-2 text-[13px] text-[#B3261E]"
                >
                  {shownError}
                </p>
              )}

              {/* Live as soon as the form is: pressing it with a field still
                  empty makes Stripe mark that field, which tells the customer
                  what is missing — a greyed-out button tells them nothing. */}
              <button
                type="button"
                onClick={() => void confirm()}
                disabled={!formReady || submitting}
                className="mt-5 inline-flex h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[var(--color-primary)] text-[16px] font-semibold text-white shadow-[0_12px_28px_-12px_rgba(139,155,255,0.8)] outline-none transition-[filter,opacity] hover:brightness-105 focus-visible:ring-4 focus-visible:ring-[var(--color-primary-soft)] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:brightness-100"
              >
                {submitting ? <ButtonSpinner loading /> : null}
                <span>התחילו עכשיו בחינם</span>
                {!submitting && <LockIcon size={16} />}
              </button>

              <p className="mt-3 flex items-center justify-center gap-1.5 text-[12.5px] text-[#6B7280]">
                <LockIcon size={13} />
                <span>התשלום מאובטח ומוצפן בתקן PCI</span>
              </p>

              <div
                className={`flex flex-col ${compact ? "" : "lg:hidden"}`}
              >
                  <a
                    href="/terms"
                    className="mt-3 self-center text-[12.5px] text-[var(--color-primary-accessible)] underline underline-offset-2"
                  >
                    ביטולים והחזרים
                  </a>
                  <ul className="mt-5 grid gap-2 border-t border-[#E7E8EC] pt-4">
                    {[
                      "לא יבוצע חיוב במהלך תקופת הניסיון",
                      "אפשר לבטל בכל עת בהגדרות החיוב",
                      "פרטי התשלום מטופלים בצורה מאובטחת",
                    ].map((assurance) => (
                      <li
                        key={assurance}
                        className="flex items-center gap-2 text-[13px] text-[#1F2233]"
                      >
                        <FilledCheck size={18} />
                        <span>{assurance}</span>
                      </li>
                    ))}
                  </ul>
              </div>
            </section>

            {!compact && (
              <IncludedFeatures className="hidden lg:col-start-2 lg:row-start-2 lg:block" />
            )}
          </div>
        </div>
      </div>
    </div>
    </>
  );
}

function PlanSummary({
  charged,
  days,
  className = "",
}: {
  charged: number;
  days: number;
  className?: string;
}) {
  return (
    <div
      className={`rounded-2xl border border-[#EDEEF3] bg-[#F7F7FC] p-4 sm:p-5 ${className}`}
    >
      <div className="flex items-center justify-between gap-3">
        <img
          src="/assets/logo.svg"
          alt="Label"
          width={96}
          height={24}
          className="h-6 w-auto select-none"
          draggable={false}
        />
        <span className="rounded-full bg-[var(--color-primary-bg)] px-3 py-1 text-[12px] font-semibold text-[var(--color-primary-strong)]">
          החבילה הבסיסית
        </span>
      </div>

      <div className="mt-4 flex justify-center">
        <span className="inline-flex items-center gap-2 rounded-xl bg-[#E4F8EC] px-5 py-2.5 text-[18px] font-bold text-[#11985A]">
          <CrownIcon size={20} />
          <span>נסו עכשיו בחינם</span>
        </span>
      </div>

      <p className="mt-3 text-center text-[13.5px] font-semibold text-[#11985A]">
        ניסיון חינם ל-{days} ימים, ללא עלות וללא התחייבות.
      </p>
      {/* QA 29-09 §4.2 — the monthly equivalent is the headline price; the
          yearly total is only explained beneath it. Both follow `charged`
          (the live Stripe figure), never a hard-coded amount. */}
      <p className="mt-3 text-center text-[13px] text-[#4B5063]">
        לאחר {days} ימים תתחיל החבילה הבסיסית:
      </p>
      <p className="mt-1 text-center text-[#0E1015]">
        <bdi className="text-[18px] font-semibold">{formatShekels(charged / 12)} ₪</bdi>{" "}
        <span className="text-[13px] text-[#4B5063]">/ לחודש</span>
      </p>
      <p className="mt-0.5 text-center text-[12.5px] text-[#6B7280]">
        ×12 – חיוב שנתי (<bdi>{formatShekels(charged)} ₪</bdi> לשנה)
      </p>
    </div>
  );
}

function IncludedFeatures({ className = "" }: { className?: string }) {
  return (
    <div
      className={`rounded-2xl border border-[#EDEEF3] bg-[#F7F7FC] p-4 sm:p-5 ${className}`}
    >
      <p className="text-[16px] font-bold text-[#0E1015]">מה כלול בחבילה?</p>
      <ul className="mt-3 grid gap-2.5">
        {TRIAL_OFFER_FEATURES.map((feature) => (
          <li
            key={feature}
            className="flex items-center gap-2.5 text-[14px] text-[#1F2233]"
          >
            <FilledCheck />
            <span>{feature}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Violet disc with a white tick — the reference's check mark. */
export function FilledCheck({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle cx="10" cy="10" r="10" fill={ACCENT} />
      <path
        d="M6 10.3 8.6 12.8 14 7.4"
        fill="none"
        stroke="#fff"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
