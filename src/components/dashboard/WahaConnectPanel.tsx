"use client";

/**
 * WAHA WhatsApp connect panel.
 *
 * The whole flow lives here: press Connect → a QR appears → scan it from
 * WhatsApp → the panel flips to "connected". No credentials to paste, which
 * is the point of moving off Green API's instance-id/token form.
 *
 * While a scan is pending we poll `wahaStatusAction`. The webhook also updates
 * the integration row, but polling means the screen still advances when the
 * deployment isn't publicly reachable (local dev) or a webhook is delayed.
 */

import * as React from "react";

import {
  connectWahaAction,
  disconnectWahaAction,
  wahaStatusAction,
  type WahaStatus,
} from "@/app/dashboard/integrations/waha-actions";
import { restartWahaSessionAction } from "@/app/dashboard/integrations/waha-health-actions";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

const POLL_MS = 3000;

/** Hebrew label per session state, in the user's language rather than WAHA's. */
const STATUS_LABEL: Record<string, string> = {
  WORKING: "מחובר",
  STARTING: "מתחבר…",
  SCAN_QR_CODE: "ממתין לסריקת הקוד",
  PASSKEY_REQUIRED: "נדרש אישור במכשיר",
  PASSKEY_CONFIRMATION_REQUIRED: "נדרש אישור במכשיר",
  STOPPED: "מנותק",
  FAILED: "החיבור נכשל",
  NOT_FOUND: "לא מחובר",
  DISCONNECTED: "לא מחובר",
};

export function WahaConnectPanel({
  heading,
  onConnected,
}: {
  heading: string;
  /** Fired once the session reaches WORKING, so a host screen (onboarding)
   *  can show "מחובר" without waiting for a reload. */
  onConnected?: () => void;
}) {
  const [status, setStatus] = React.useState<WahaStatus | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** QA 31/08 §12 — disconnect is confirmed, never immediate. */
  const [confirmDisconnect, setConfirmDisconnect] = React.useState(false);

  const refresh = React.useCallback(async () => {
    try {
      setStatus(await wahaStatusAction());
    } catch {
      /* transient — the poll will try again */
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  // Poll only while something is actually in flight, so a connected (or
  // never-connected) panel isn't hitting the server every 3s forever.
  const pending =
    status?.status === "SCAN_QR_CODE" ||
    status?.status === "STARTING" ||
    status?.status === "PASSKEY_REQUIRED" ||
    status?.status === "PASSKEY_CONFIRMATION_REQUIRED";

  const isWorking = status?.status === "WORKING";
  React.useEffect(() => {
    if (isWorking) onConnected?.();
  }, [isWorking, onConnected]);

  React.useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(t);
  }, [pending, refresh]);

  async function onConnect() {
    setBusy(true);
    setError(null);
    const res = await connectWahaAction();
    if (res.error) setError(res.error);
    if (res.status) setStatus(res.status);
    setBusy(false);
  }

  /**
   * QA 31/08 §12 — "the account should not be disconnected immediately without
   * confirmation." Disconnecting deletes the WAHA session, which means the
   * customer has to re-pair by scanning a QR from the physical phone. That is
   * not something to lose to a misclick, so it goes through the shared
   * ConfirmDialog in `danger` tone (which focuses CANCEL, not confirm).
   */
  async function onDisconnect() {
    setConfirmDisconnect(false);
    setBusy(true);
    setError(null);
    const res = await disconnectWahaAction();
    if (res.error) setError(res.error);
    await refresh();
    setBusy(false);
  }

  async function onRestart() {
    setBusy(true);
    setError(null);
    const res = await restartWahaSessionAction();
    if (res.error) setError(res.error);
    await refresh();
    setBusy(false);
  }

  if (status && !status.available) {
    return (
      <div className="text-right">
        <h4 className="text-[16px] font-bold text-[var(--color-fg)]">{heading}</h4>
        <p className="mt-3 text-[13px] leading-relaxed text-[var(--color-fg-muted)]">
          חיבור וואטסאפ אינו מוגדר בשרת. יש להגדיר את שרת WAHA לפני שניתן
          לחבר מספר.
        </p>
      </div>
    );
  }

  const connected = status?.status === "WORKING";
  // The status poll reports an unreachable WhatsApp server on `status.error`.
  // Without surfacing it, Connect looked like a button that silently does
  // nothing — no QR and no reason.
  const shownError = error ?? status?.error ?? null;

  return (
    <div className="text-right">
      <h4 className="text-[16px] font-bold text-[var(--color-fg)]">{heading}</h4>

      <p
        className="mt-3 text-[13px] text-[var(--color-fg-muted)]"
        aria-live="polite"
      >
        סטטוס: {STATUS_LABEL[status?.status ?? "DISCONNECTED"] ?? status?.status}
        {connected && status?.phone ? ` — ${status.phone}` : ""}
      </p>

      {/* Spec 8 §1 — the WhatsApp tour's anchor: just the connect action,
          and the QR once one is showing, rather than the whole tall card, so
          the highlight stays compact and a phone's tour sheet never covers
          it. A plain wrapper: the children's top margins collapse through
          it, so the layout is unchanged. */}
      <div data-tour="whatsapp-connect-action">
        {status?.qr && (
          <div className="mt-5 flex flex-col items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={status.qr}
              alt="קוד QR לחיבור וואטסאפ"
              width={240}
              height={240}
              className="rounded-2xl border border-[var(--color-border-soft)] bg-white p-3"
            />
            <p className="text-center text-[12px] leading-relaxed text-[var(--color-fg-muted)]">
              פתחו את וואטסאפ בטלפון ← הגדרות ← מכשירים מקושרים ← קישור מכשיר,
              וסרקו את הקוד.
            </p>
          </div>
        )}

        {shownError && (
          <p role="alert" className="mt-4 text-[13px] text-[var(--color-error)]">
            {shownError}
          </p>
        )}

        <div className="mt-5 flex gap-3">
          {!connected && (
            <button
              type="button"
              onClick={onConnect}
              disabled={busy}
              className="inline-flex h-11 flex-1 items-center justify-center rounded-2xl bg-[#0F1115] px-6 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {busy ? "רגע…" : status?.configured ? "רענון הקוד" : "חבר וואטסאפ"}
            </button>
          )}
          {status?.configured && status.status === "FAILED" && (
            <button
              type="button"
              onClick={onRestart}
              disabled={busy}
              className="inline-flex h-11 items-center justify-center rounded-2xl border border-[var(--color-border)] px-6 text-[14px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-50"
            >
              נסה שוב
            </button>
          )}
          {status?.configured && (
            <button
              type="button"
              onClick={() => setConfirmDisconnect(true)}
              disabled={busy}
              className="inline-flex h-11 items-center justify-center rounded-2xl border border-[var(--color-border)] px-6 text-[14px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-50"
            >
              ניתוק
            </button>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmDisconnect}
        tone="danger"
        busy={busy}
        title="לנתק את הוואטסאפ?"
        body="החיבור לוואטסאפ ינותק והשיחות יפסיקו להתעדכן במערכת. כדי לחבר מחדש תצטרכו לסרוק שוב קוד QR מהטלפון. השיחות שכבר נשמרו יישארו במערכת."
        confirmLabel="ניתוק"
        cancelLabel="ביטול"
        onConfirm={() => void onDisconnect()}
        onCancel={() => setConfirmDisconnect(false)}
      />
    </div>
  );
}
