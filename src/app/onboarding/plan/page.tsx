"use client";

/* eslint-disable @next/next/no-img-element */
import * as React from "react";
import { useRouter } from "next/navigation";
import { CircleCheckIcon, SpinnerIcon } from "@/components/icons";
import { reconcileTranzilaCheckoutAction } from "@/app/dashboard/settings/billing-actions";
import {
  createHostedFieldsCheckoutAction,
  type HostedFieldsCheckoutResult,
} from "@/app/dashboard/settings/hosted-fields-actions";
import { HostedFieldsCheckoutModal } from "@/components/dashboard/HostedFieldsCheckoutModal";
import { StripeCheckoutDialog } from "@/components/dashboard/StripeCheckoutDialog";
import {
  skipEligibilityAction,
  skipPaymentAction,
  type SkipEligibility,
} from "./actions";
import { captureAttribution, trackMeta } from "@/lib/tracking/meta/client";
import {
  ContentType,
  eventId,
  META_CURRENCY,
} from "@/lib/tracking/meta/constants";
import {
  createStripeCheckoutAction,
  stripeIsActiveAction,
} from "@/app/dashboard/settings/stripe-billing-actions";

/**
 * Dev Corrections §3-§6 — the onboarding card sells חבילת צמיחה, so its
 * bullets have to be that plan's bullets. The previous list promised "ניהול
 * לקוחות, לידים ומשימות ללא הגבלה", which is now the מתקדם tier's claim and
 * would be an unqualified unlimited promise on a ₪129 plan.
 */
const PLAN_FEATURES = [
  "עד 5,000 אנשי קשר ו-2,500 משימות פעילות",
  "עוזר AI חכם שמבין עברית מושלמת",
  "ניהול פרויקטים, מסמכים לחתימה ויומן פגישות",
  "תפוצות וצ'אט וואטסאפ בתוך המערכת",
  "תמיכה אנושית מהירה (בעברית כמובן)",
];

export default function PlanPage() {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [checkout, setCheckout] = React.useState<Extract<
    HostedFieldsCheckoutResult,
    { ok: true }
  > | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  /** Client secret of an open Embedded Checkout session, or null. */
  const [stripeSecret, setStripeSecret] = React.useState<string | null>(null);
  // Null until the server answers. The skip control is deliberately absent
  // rather than disabled while we ask — offering it and then withdrawing it
  // would be worse than showing it a beat late.
  const [skip, setSkip] = React.useState<SkipEligibility | null>(null);
  const [skipping, setSkipping] = React.useState(false);
  // §1 — resolved from the server so the cutover needs no client redeploy.
  const [stripeActive, setStripeActive] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    void stripeIsActiveAction().then((active) => {
      if (alive) setStripeActive(active);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Onboarding always starts the growth/monthly trial.
  const CONTENT_ID = "label.growth.monthly";

  React.useEffect(() => {
    let alive = true;
    void skipEligibilityAction().then((res) => {
      if (alive) setSkip(res);
    });
    return () => {
      alive = false;
    };
  }, []);

  const handleSkip = async () => {
    setError(null);
    setSkipping(true);
    const res = await skipPaymentAction();
    if (!res.granted) {
      setSkipping(false);
      setError(res.error ?? "לא ניתן לדלג על התשלום בשלב זה.");
      // The offer was withdrawn server-side (already subscribed, nothing
      // imported) — stop showing a button that cannot work.
      setSkip((s) => (s ? { ...s, eligible: false } : s));
      return;
    }
    // Full navigation, not router.push: the layout resolves billing on the
    // server, and it has to re-run now that the grant exists.
    window.location.assign("/dashboard");
  };

  const handleStart = async () => {
    setError(null);
    setPending(true);
    // Capture UTM/fb context now (browser) for the server-side revenue events.
    captureAttribution();

    // §1.4 — new subscriptions go through Stripe once it is configured. The
    // Meta InitiateCheckout fires on the session id Stripe hands back, so
    // attribution survives either the dialog or the redirect fallback.
    if (stripeActive) {
      const stripeRes = await createStripeCheckoutAction({
        plan: "growth",
        cadence: "monthly",
        mode: "trial",
      });
      setPending(false);
      if (!stripeRes.ok) {
        setError(stripeRes.error);
        return;
      }
      trackMeta(
        "InitiateCheckout",
        {
          content_type: ContentType.subscription,
          content_ids: [CONTENT_ID],
          value: 0,
          currency: META_CURRENCY,
        },
        eventId.initiateCheckout(stripeRes.sessionId),
      );
      // Embedded opens the payment form in a dialog over this step; hosted is
      // the fallback and still bounces to Stripe. InitiateCheckout has already
      // fired on the session id either way, so attribution is identical.
      if (stripeRes.kind === "embedded") setStripeSecret(stripeRes.clientSecret);
      else window.location.assign(stripeRes.url);
      return;
    }

    const res = await createHostedFieldsCheckoutAction({
      plan: "growth",
      cadence: "monthly",
      // Forced rather than left to TRANZILA_TRIAL_ENABLED. Every word on this
      // card promises 30 free days, so if the trial is somehow already spent
      // the checkout must refuse and say so — never quietly fall back to
      // charging ₪49.90 behind a button that reads "התחל תקופת ניסיון בחינם".
      mode: "trial",
    });
    setPending(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    trackMeta(
      "InitiateCheckout",
      {
        content_type: ContentType.subscription,
        content_ids: [CONTENT_ID],
        value: 0,
        currency: META_CURRENCY,
      },
      eventId.initiateCheckout(res.sessionId),
    );
    setCheckout(res);
  };

  // The Hosted Fields modal verified + provisioned server-side.
  const onCheckoutComplete = async () => {
    const sessionId = checkout?.sessionId ?? "";
    setCheckout(null);
    if (sessionId) {
      trackMeta(
        "Subscribe",
        {
          content_type: ContentType.subscription,
          content_ids: [CONTENT_ID],
          value: 0, // trial start
          currency: META_CURRENCY,
        },
        eventId.subscribe(sessionId),
      );
      await reconcileTranzilaCheckoutAction(sessionId);
    }
    router.push("/dashboard?tranzila=success");
  };

  return (
    // Spec 8 §22 — block padding floored by the iOS safe-area insets.
    <div className="flex h-dvh gap-0 overflow-hidden bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:p-6 sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pt-[max(1.5rem,env(safe-area-inset-top))]">
      {/* Form panel — RTL start (right) */}
      <main className="relative z-10 flex flex-1 flex-col overflow-hidden rounded-xl bg-white px-5 py-6 sm:px-10 sm:py-8 lg:px-16 lg:py-10">
        <header className="flex shrink-0 justify-start">
          <img src="/assets/logo.svg" alt="Label" width={100} height={35} />
        </header>

        <div className="scrollbar-modern mt-8 flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto pl-1 sm:mt-10 sm:gap-8">
          <div className="flex flex-col items-center gap-3 text-center">
            <h1 className="text-[28px] leading-[1.15] tracking-tight text-[var(--color-fg)] sm:text-[36px] lg:text-[44px] lg:leading-[1.05]">
              <span className="font-light">הכל מוכן!</span>
              <br />
              <span className="font-bold">בואו נתחיל להגדיל הכנסות</span>
            </h1>
            <p className="max-w-[480px] text-[14px] leading-relaxed text-[var(--color-fg-muted)] sm:text-[15px]">
              המערכת מוגדרת לפי היעדים שהזנת. נשאר רק לבחור מסלול.
            </p>
          </div>

          {/* Pricing card */}
          <div className="relative mx-auto w-full max-w-[480px] rounded-2xl border border-[var(--color-primary)] bg-white p-6 text-center shadow-[0_8px_24px_rgba(168,155,251,0.12)] sm:p-8">
            {/* "מומלץ" corner badge — rounded top-right matches the card's
                corner radius; other corners stay sharp so the badge sits flush
                in the corner with no whitespace. */}
            <span className="absolute right-0 top-0 inline-flex items-center rounded-tr-2xl rounded-bl-2xl bg-[var(--color-primary)] px-5 py-2 text-[12px] font-medium text-white">
              מומלץ
            </span>

            <div className="flex flex-col items-center gap-1">
              <span className="text-[15px] font-semibold text-[var(--color-fg)]">
                מסלול Pro
              </span>
              <h2 className="text-[28px] font-bold leading-[1.1] tracking-tight text-[var(--color-primary-strong)] sm:text-[34px] lg:text-[40px] lg:leading-[1.05]">
                ללא עלות ל30 ימים!
              </h2>
              <p className="mt-1 text-[16px] font-semibold text-[var(--color-fg)]">
                גישה מלאה לכל המערכת
              </p>
              <p className="text-[13px] text-[var(--color-fg-muted)]">
                ללא התחייבות, ביטול בכל עת.
              </p>
            </div>

            <div className="my-6 h-px w-full bg-[var(--color-border)]" />

            <ul className="flex flex-col gap-4 text-right">
              {PLAN_FEATURES.map((feature) => (
                <li
                  key={feature}
                  className="flex items-center justify-start gap-3 text-[15px] text-[var(--color-fg)]"
                >
                  <CircleCheckIcon
                    size={22}
                    className="shrink-0 text-[var(--color-primary-strong)]"
                  />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>

            <button
              type="button"
              onClick={handleStart}
              disabled={pending}
              className="mt-8 inline-flex h-[52px] w-full items-center justify-center gap-3 rounded-xl bg-[var(--color-primary)] text-[15px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-80"
            >
              <span>התחל תקופת ניסיון בחינם</span>
              {pending && <SpinnerIcon size={18} />}
            </button>

            <p className="mt-4 text-[13px] text-[var(--color-fg-muted)]">
              ₪49.90 לחודש לאחר תקופת הניסיון
            </p>

            {error && (
              <p role="alert" className="mt-3 text-[13px] font-medium text-red-600">
                {error}
              </p>
            )}
          </div>

          {/* "Pay later" — only for users who just imported their CRM.
              Placed below the plan, not beside it, so it reads as the quieter
              second option rather than a competing offer. */}
          {skip?.eligible && (
            <div className="mx-auto flex w-full max-w-[480px] flex-col items-center gap-2 pb-2 text-center">
              <button
                type="button"
                onClick={() => void handleSkip()}
                disabled={skipping || pending}
                className="inline-flex h-[48px] w-full items-center justify-center gap-3 rounded-xl border border-[var(--color-border)] bg-white text-[15px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-70"
              >
                <span>דלג ושלם מאוחר יותר</span>
                {skipping && <SpinnerIcon size={18} />}
              </button>
              <p className="text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
                ייבאנו {skip.importedContacts.toLocaleString("he-IL")} אנשי קשר
                לחשבון שלך. אפשר להיכנס עכשיו ולראות אותם — נבקש אמצעי תשלום
                בהמשך.
              </p>
            </div>
          )}
        </div>
      </main>

      <StripeCheckoutDialog
        clientSecret={stripeSecret}
        // Cancelling leaves the user on the plan step with nothing charged.
        onClose={() => setStripeSecret(null)}
      />

      {checkout && (
        <HostedFieldsCheckoutModal
          session={checkout}
          heading="התחלת תקופת ניסיון"
          submitLabel="התחל ניסיון חינם"
          onClose={() => setCheckout(null)}
          onComplete={() => void onCheckoutComplete()}
          onError={(message) => {
            setCheckout(null);
            setError(message);
          }}
        />
      )}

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

        {/* Title block */}
        <div
          className="absolute z-20 flex flex-col gap-2"
          style={{ top: "22%", right: "56px" }}
        >
          <span className="text-[14px] font-medium text-[var(--color-primary-strong)]">
            לדבר עם נתוני העסק שלך
          </span>
          <h2 className="text-[36px] font-bold leading-[1.1] tracking-tight text-[var(--color-fg)]">
            ניהול עסק. עכשיו בגרסת הדיאלוג.
          </h2>
        </div>

        {/* Dashboard preview */}
        <div
          className="pointer-events-none absolute z-10"
          style={{ bottom: 0, left: 0, width: "70%" }}
        >
          <img
            src="/assets/onboarding-loading-layout.png"
            alt=""
            className="block h-auto w-full select-none"
          />
        </div>
      </aside>
    </div>
  );
}
