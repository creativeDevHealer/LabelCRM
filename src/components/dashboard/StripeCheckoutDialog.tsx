"use client";

import * as React from "react";
import {
  loadStripe,
  type Stripe,
  type StripeCheckoutSession,
  type StripeCheckoutLoadActionsSuccess,
  type StripeExpressCheckoutElementConfirmEvent,
} from "@stripe/stripe-js";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { stripePublishableKey } from "@/lib/stripe/config";

/**
 * Stripe checkout, rendered in Hebrew inside a Label dialog.
 *
 * Three constraints shaped this, in order:
 *
 * 1. The hosted Checkout page cannot be framed — Stripe serves it with
 *    `frame-ancestors 'none'` — so keeping the customer on our page means one
 *    of Stripe's in-page integrations, not an iframe of the hosted URL.
 * 2. Checkout has NO Hebrew locale. `he` is rejected by the API outright, in
 *    both hosted and embedded modes. Elements, however, does support `he`.
 * 3. That leaves `ui_mode: "elements"`, where Stripe still owns the session —
 *    prices, trial, totals, promotion codes, metadata, and everything the
 *    webhook later reads — and we own only the layout around its Elements.
 *
 * So this file is layout and nothing more: the card fields, the wallet
 * buttons, 3-D Secure and SCA all remain Stripe's, mounted into our divs.
 */

/**
 * `loadStripe` must be called OUTSIDE the component: calling it during render
 * yields a new promise on every pass, and each one loads a fresh Stripe.
 *
 * The locale is the entire reason this dialog exists — see the header. It is
 * fixed to `he` rather than `auto` because the app is Hebrew-only; `auto`
 * would hand an English-browser user in Israel an English payment form inside
 * an otherwise Hebrew screen.
 */
let stripePromise: Promise<Stripe | null> | null = null;
function getStripeJs(): Promise<Stripe | null> | null {
  const key = stripePublishableKey();
  if (!key) return null;
  stripePromise ??= loadStripe(key, { locale: "he" });
  return stripePromise;
}

/** Close enough to the app's own inputs that Stripe's fields do not read as a
 *  foreign widget dropped into the dialog. */
const APPEARANCE = {
  variables: {
    fontFamily: "inherit",
    borderRadius: "12px",
    colorPrimary: "#4F46E5",
    colorDanger: "#B3261E",
    spacingUnit: "4px",
  },
} as const;

export function StripeCheckoutDialog({
  clientSecret,
  onClose,
}: {
  /** Client secret of the open Checkout Session, or null when none is. */
  clientSecret: string | null;
  onClose: () => void;
}) {
  const [session, setSession] = React.useState<StripeCheckoutSession | null>(
    null,
  );
  const [ready, setReady] = React.useState(false);
  const [hasWallets, setHasWallets] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const actionsRef = React.useRef<StripeCheckoutLoadActionsSuccess | null>(
    null,
  );
  const submittingRef = React.useRef(false);
  const paymentSlot = React.useRef<HTMLDivElement>(null);
  const walletSlot = React.useRef<HTMLDivElement>(null);

  /**
   * Confirm the session.
   *
   * `returnUrl` is deliberately NOT passed: the session already carries the
   * `return_url` set server-side, complete with the `{CHECKOUT_SESSION_ID}`
   * placeholder Stripe substitutes. Passing one here would override it with a
   * URL carrying no session id, and the landing page reconciles on that id.
   *
   * Guarded by a ref rather than the `submitting` state so the identity stays
   * stable — the wallet handler captures this once, at mount.
   */
  const confirm = React.useCallback(
    async (extra?: {
      expressCheckoutConfirmEvent?: StripeExpressCheckoutElementConfirmEvent;
    }) => {
      const actions = actionsRef.current;
      if (!actions || submittingRef.current) return;
      submittingRef.current = true;
      setSubmitting(true);
      setError(null);

      const result = await actions.confirm(extra);

      if (result.type === "error") {
        // Stripe's messages are already localised by the `he` locale above, so
        // they are surfaced as-is rather than replaced by a generic Hebrew
        // line that would hide "your card was declined" behind "payment
        // failed".
        setError(result.error.message ?? "התשלום נכשל. נסו שוב.");
        submittingRef.current = false;
        setSubmitting(false);
        return;
      }

      // On success Stripe navigates to the session's return_url. When a
      // payment needs no redirect it may not, so go there ourselves rather
      // than leave the customer sitting on a completed form.
      //
      // The session id MUST be carried: the landing page reconciles the
      // purchase against it, and without one the customer waits on the webhook
      // — which, behind the paywall, means staring at the wall they just paid
      // to clear.
      if (result.session.status.type === "complete") {
        window.location.assign(
          `/dashboard?stripe=success&session=${encodeURIComponent(result.session.id)}`,
        );
        return;
      }

      submittingRef.current = false;
      setSubmitting(false);
    },
    [],
  );

  React.useEffect(() => {
    if (!clientSecret) return;
    const stripeJs = getStripeJs();
    if (!stripeJs) return;

    let disposed = false;
    const mounted: Array<{ destroy: () => void }> = [];

    void (async () => {
      const stripe = await stripeJs;
      if (!stripe || disposed) return;

      const sdk = stripe.initCheckoutElementsSdk({
        clientSecret,
        elementsOptions: { appearance: APPEARANCE },
      });

      const loaded = await sdk.loadActions();
      if (disposed) return;
      if (loaded.type === "error") {
        setError(loaded.error.message ?? "טעינת טופס התשלום נכשלה.");
        return;
      }

      actionsRef.current = loaded.actions;
      setSession(loaded.actions.getSession());
      sdk.on("change", (updated) => setSession(updated));

      // Wallets first, matching every other checkout the customer has used.
      // `availablePaymentMethods` is undefined when the device offers none,
      // which is how the whole row — and its "or" divider — stays hidden
      // rather than leaving an empty gap above the card fields.
      if (walletSlot.current) {
        const wallets = sdk.createExpressCheckoutElement();
        wallets.on("ready", (event) => {
          setHasWallets(Boolean(event.availablePaymentMethods));
        });
        wallets.on("confirm", (event) => {
          void confirm({ expressCheckoutConfirmEvent: event });
        });
        wallets.mount(walletSlot.current);
        mounted.push(wallets);
      }

      if (paymentSlot.current) {
        const payment = sdk.createPaymentElement();
        payment.mount(paymentSlot.current);
        mounted.push(payment);
      }

      setReady(true);
    })();

    return () => {
      disposed = true;
      mounted.forEach((el) => el.destroy());
      actionsRef.current = null;
      submittingRef.current = false;
      setReady(false);
      setHasWallets(false);
      setSession(null);
      setError(null);
      setSubmitting(false);
    };
  }, [clientSecret, confirm]);

  React.useEffect(() => {
    if (!clientSecret) return;
    const onKey = (e: KeyboardEvent) => {
      // Never while confirming: a payment is in flight and the customer cannot
      // tell whether Escape cancelled the charge or only the dialog.
      if (e.key === "Escape" && !submitting) onClose();
    };
    document.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [clientSecret, submitting, onClose]);

  if (!clientSecret || !getStripeJs()) return null;

  const total = session?.total.total.amount ?? null;
  const isTrial = session?.recurring?.trial != null;

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="תשלום מאובטח"
      className="dialog-anim-backdrop fixed inset-0 z-[220] flex items-start justify-center overflow-y-auto bg-black/40 p-4 backdrop-blur-sm sm:items-center"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="dialog-anim-card my-auto w-full max-w-[520px] overflow-hidden rounded-3xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.3)]">
        <div className="flex items-center justify-between border-b border-[var(--color-border)] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold text-[var(--color-fg)]">
              תשלום מאובטח
            </h2>
            {total && (
              <p className="mt-0.5 text-[13px] text-[var(--color-fg-muted)]">
                {isTrial ? `לחיוב בתום הניסיון: ${total}` : `סה״כ: ${total}`}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="סגירה"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--color-fg-muted)] outline-none transition hover:bg-[var(--color-surface-muted)] focus-visible:ring-2 focus-visible:ring-[var(--color-primary-soft)] disabled:opacity-40"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="max-h-[74dvh] overflow-y-auto px-5 py-4">
          {!ready && !error && (
            <div className="flex items-center justify-center gap-2 py-10 text-[14px] text-[var(--color-fg-muted)]">
              <ButtonSpinner loading />
              <span>טוען טופס תשלום…</span>
            </div>
          )}

          {/* Kept in the DOM even before `ready`: Stripe mounts INTO these
              nodes, so they must already exist when the elements are created.
              Hidden rather than conditionally rendered for that reason. */}
          <div className={ready ? "" : "hidden"}>
            <div ref={walletSlot} />

            {hasWallets && (
              <div className="my-4 flex items-center gap-3">
                <span className="h-px flex-1 bg-[var(--color-border)]" />
                <span className="text-[12.5px] text-[var(--color-fg-muted)]">
                  או שלמו בכרטיס
                </span>
                <span className="h-px flex-1 bg-[var(--color-border)]" />
              </div>
            )}

            <div ref={paymentSlot} />

            {error && (
              <p
                role="alert"
                className="mt-3 rounded-xl bg-[#FFE9E7] px-3 py-2 text-[13px] text-[#B3261E]"
              >
                {error}
              </p>
            )}

            <button
              type="button"
              onClick={() => void confirm()}
              disabled={submitting || session?.canConfirm === false}
              className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[var(--color-primary)] text-[15px] font-semibold text-white outline-none transition-colors hover:bg-[var(--color-primary-strong)] focus-visible:ring-2 focus-visible:ring-[var(--color-primary-soft)] disabled:opacity-60"
            >
              {submitting && <ButtonSpinner loading />}
              <span>{isTrial ? "התחלת תקופת ניסיון" : "אישור תשלום"}</span>
            </button>

            <p className="mt-3 text-center text-[12px] text-[var(--color-fg-muted)]">
              התשלום מעובד באופן מאובטח על ידי Stripe.
            </p>
          </div>

          {/* A load failure leaves nothing mounted, so the error needs a home
              outside the hidden block too. */}
          {error && !ready && (
            <p
              role="alert"
              className="rounded-xl bg-[#FFE9E7] px-3 py-2 text-[13px] text-[#B3261E]"
            >
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
