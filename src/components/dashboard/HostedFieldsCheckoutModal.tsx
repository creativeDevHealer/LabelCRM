"use client";

import * as React from "react";
import { XIcon } from "@/components/icons";
import {
  loadHostedFieldsSdk,
  type HostedFieldsInstance,
} from "@/lib/tranzila/hosted-fields-sdk";
import {
  activateHostedFieldsAction,
  type HostedFieldsCheckoutResult,
} from "@/app/dashboard/settings/hosted-fields-actions";

type Session = Extract<HostedFieldsCheckoutResult, { ok: true }>;

type Props = {
  /** Null while the session/handshake is still being created. */
  session: Session | null;
  heading: string;
  submitLabel: string;
  onClose: () => void;
  onComplete: () => void;
  onError: (message: string) => void;
};

/* Only font size/family/color are settable inside the secure iframe; 16px min
 * avoids iOS zoom-on-focus. Everything else is drawn on our container. */
const FIELD_STYLES = {
  input: {
    "font-size": "16px",
    "font-family": "inherit",
    color: "#0e1015",
    "text-align": "right",
  },
};

const CARD = "hf-card-number";
const EXPIRY = "hf-expiry";
const CVV = "hf-cvv";
const CHARGE_TIMEOUT_MS = 45_000;

function FieldShell({ id, label }: { id: string; label: string }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-right text-[13px] font-semibold text-[var(--color-fg)]">
        {label}
      </label>
      <div
        id={id}
        dir="ltr"
        className="flex h-[46px] items-center rounded-[12px] border border-[var(--color-border)] bg-white px-3 transition focus-within:border-[var(--color-primary)]"
      />
    </div>
  );
}

export function HostedFieldsCheckoutModal({
  session,
  heading,
  submitLabel,
  onClose,
  onComplete,
  onError,
}: Props) {
  const [ready, setReady] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [stranded, setStranded] = React.useState(false);
  const [holderId, setHolderId] = React.useState("");
  const fieldsRef = React.useRef<HostedFieldsInstance | null>(null);
  const createdRef = React.useRef(false);

  React.useEffect(() => {
    if (!session || createdRef.current) return;
    createdRef.current = true;

    loadHostedFieldsSdk()
      .then((sdk) => {
        const fields = sdk.create({
          sandbox: false,
          styles: FIELD_STYLES,
          fields: {
            credit_card_number: { selector: `#${CARD}`, placeholder: "0000 0000 0000 0000" },
            expiry: { selector: `#${EXPIRY}`, placeholder: "MM/YY" },
            cvv: { selector: `#${CVV}`, placeholder: "123" },
          },
        });
        fields.onEvent("ready", () => setReady(true));
        fieldsRef.current = fields;
      })
      .catch((err: unknown) => {
        createdRef.current = false;
        onError(err instanceof Error ? err.message : "טעינת טופס התשלום נכשלה.");
      });
  }, [session, onError]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  const handleSubmit = React.useCallback(
    (event: React.FormEvent) => {
      event.preventDefault();
      const fields = fieldsRef.current;
      if (!fields || !session || submitting || stranded) return;

      setSubmitting(true);
      let settled = false;
      const timeout = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        setSubmitting(false);
        onError("התקשורת עם חברת האשראי נמשכת זמן רב מדי. נסו שוב.");
      }, CHARGE_TIMEOUT_MS);

      fields.charge(
        {
          terminal_name: session.terminal,
          amount: session.sum, // echoed from the handshake; mismatch → 912791
          thtk: session.thtk,
          tran_mode: session.tranMode,
          tokenize: "true",
          currency_code: "ILS",
          response_language: "hebrew",
          notify_url: session.notifyUrl,
          ...(holderId ? { card_holder_id_number: holderId } : {}),
        },
        async (err, response) => {
          const txn = response?.transaction_response;
          if (err || !txn?.success) {
            if (settled) return;
            settled = true;
            window.clearTimeout(timeout);
            setSubmitting(false);
            const first = err ? err.messages?.[0]?.message ?? err.error_description : txn?.error;
            onError(first || "העסקה לא אושרה. בדקו את פרטי הכרטיס ונסו שוב.");
            return;
          }

          window.clearTimeout(timeout);
          const result = await activateHostedFieldsAction({
            sessionId: session.sessionId,
            index: txn.transaction_id ?? "",
          });
          if (settled) return;
          settled = true;
          setSubmitting(false);

          if (result.approved) {
            onComplete();
            return;
          }
          setStranded(true);
          onError(
            "הכרטיס אומת בהצלחה אך אירעה תקלה בהשלמת התהליך. אין צורך להזין את הכרטיס שוב — התהליך יושלם אוטומטית תוך זמן קצר.",
          );
        },
      );
    },
    [session, holderId, submitting, stranded, onComplete, onError],
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="dialog-anim-backdrop fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div dir="rtl" className="dialog-anim-card relative flex w-full max-w-[440px] flex-col rounded-3xl bg-white p-6 shadow-[0_20px_60px_rgba(15,17,21,0.25)]">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-[16px] font-bold text-[var(--color-fg)]">{heading}</h3>
          <button type="button" aria-label="סגירה" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]">
            <XIcon size={18} />
          </button>
        </div>

        {session ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <FieldShell id={CARD} label="מספר כרטיס" />
            <div className="grid grid-cols-2 gap-3">
              <FieldShell id={EXPIRY} label="תוקף (MM/YY)" />
              <FieldShell id={CVV} label="CVV" />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="hf-holder-id" className="block text-right text-[13px] font-semibold text-[var(--color-fg)]">
                תעודת זהות (9 ספרות)
              </label>
              <input
                id="hf-holder-id"
                dir="ltr"
                inputMode="numeric"
                maxLength={9}
                value={holderId}
                onChange={(e) => setHolderId(e.target.value.replace(/[^0-9]/g, ""))}
                placeholder="000000000"
                className="h-[46px] w-full rounded-[12px] border border-[var(--color-border)] bg-white px-3 text-right outline-none focus:border-[var(--color-primary)]"
              />
            </div>

            {!stranded && (
              <button
                type="submit"
                disabled={!ready || submitting}
                className="h-[52px] w-full rounded-full bg-[var(--color-primary)] text-[15px] font-bold text-white transition hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? "מעבדים תשלום..." : submitLabel}
              </button>
            )}
          </form>
        ) : (
          <div className="grid h-[280px] place-items-center text-[14px] text-[var(--color-fg-muted)]">
            טוענים טופס תשלום מאובטח...
          </div>
        )}
      </div>
    </div>
  );
}
