"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { OtpInput } from "@/components/ui/OtpInput";
import { Button } from "@/components/ui/Button";
import {
  sendAdminCodeAction,
  verifyAdminCodeAction,
} from "@/app/admin/verify/actions";

/**
 * §4 — the code request + entry form.
 *
 * Reuses the customer app's `OtpInput` (already left-to-right inside an RTL
 * page, which is what a transcribed 6-digit code needs) and `Button`, per §1's
 * "use the existing Label UI components".
 *
 * A code is NOT requested automatically on mount: React's Strict Mode runs
 * effects twice in development, which would trip the send throttle and greet
 * every developer with a cooldown error. The admin presses "send" once.
 */
export function AdminVerifyForm({ email }: { email: string }) {
  const router = useRouter();
  const [digits, setDigits] = React.useState<string[]>(Array(6).fill(""));
  const [sentTo, setSentTo] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const code = digits.join("");

  const send = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await sendAdminCodeAction();
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? "שליחת הקוד נכשלה.");
      return;
    }
    setSentTo(res.target ?? email);
    setNotice("הקוד נשלח. בדקו את תיבת הדוא״ל.");
  };

  const verify = async () => {
    if (code.length < 6) return;
    setBusy(true);
    setError(null);
    const res = await verifyAdminCodeAction(code);
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? "האימות נכשל.");
      setDigits(Array(6).fill(""));
      return;
    }
    // `refresh()` first so the layout re-runs its server-side access check with
    // the new session cookie before the push lands.
    router.refresh();
    router.push("/admin");
  };

  // Submit as soon as the sixth digit lands — the extra click after typing a
  // code is pure friction.
  React.useEffect(() => {
    if (code.length === 6 && !busy && sentTo) void verify();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  return (
    <div className="space-y-4">
      {!sentTo ? (
        <>
          <p
            className="rounded-xl bg-[var(--color-bg-soft)] px-3 py-2.5 text-[13px] text-[var(--color-fg-muted)]"
            translate="no"
          >
            {email}
          </p>
          <Button onClick={send} loading={busy}>
            שליחת קוד אימות
          </Button>
        </>
      ) : (
        <>
          <p className="text-[13px] text-[var(--color-fg-muted)]">
            הזינו את הקוד שנשלח אל{" "}
            <span className="font-medium text-[var(--color-fg)]" translate="no">
              {sentTo}
            </span>
          </p>
          <OtpInput value={digits} onChange={setDigits} autoFocus />
          <Button onClick={verify} loading={busy} disabled={code.length < 6}>
            אישור
          </Button>
          <button
            type="button"
            onClick={send}
            disabled={busy}
            className="w-full text-[13px] text-[var(--color-primary-accessible)] underline-offset-2 hover:underline disabled:opacity-60"
          >
            שליחת קוד חדש
          </button>
        </>
      )}

      {notice && !error && (
        <p className="text-[13px] text-[var(--color-success)]">{notice}</p>
      )}
      {error && (
        <p role="alert" className="text-[13px] text-[var(--color-error)]">
          {error}
        </p>
      )}
    </div>
  );
}
