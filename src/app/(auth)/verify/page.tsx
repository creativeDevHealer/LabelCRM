"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { OtpInput } from "@/components/ui/OtpInput";
import { resendSignupOtp, verifySignupOtp } from "./actions";

export default function VerifyPage() {
  return (
    <React.Suspense fallback={null}>
      <VerifyForm />
    </React.Suspense>
  );
}

function VerifyForm() {
  const searchParams = useSearchParams();
  const email = searchParams.get("email") ?? "";
  const invite = searchParams.get("invite") ?? "";

  const [code, setCode] = React.useState<string[]>(["", "", "", "", "", ""]);
  const [error, setError] = React.useState<string | null>(null);
  const [info, setInfo] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const [resending, startResending] = React.useTransition();
  // Seconds left before "send again" is allowed. Supabase enforces its own
  // per-email limit; without a visible cooldown the button stays clickable,
  // users press it repeatedly, and every press after the first is refused —
  // which reads as "resend is broken" rather than "too soon".
  const [cooldown, setCooldown] = React.useState(0);

  React.useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const token = code.join("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);

    const formData = new FormData();
    formData.set("email", email);
    formData.set("token", token);
    if (invite) formData.set("invite", invite);

    startTransition(async () => {
      const result = await verifySignupOtp(formData);
      if (result?.error) setError(result.error);
    });
  };

  const handleResend = () => {
    setError(null);
    setInfo(null);
    startResending(async () => {
      const result = await resendSignupOtp(email);
      if (result?.error) {
        setError(result.error);
        return;
      }
      setInfo("שלחנו קוד חדש לתיבת הדוא׳ל שלך. הגעה עשויה לקחת דקה.");
      setCooldown(60);
    });
  };

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4">
        <h1 className="text-[32px] font-bold leading-[1.15] sm:text-[44px] tracking-tight text-[var(--color-fg)]">
          יש לאמת את המייל/טלפון
        </h1>
        <p className="text-[15px] leading-relaxed text-[var(--color-fg-muted)]">
          שלחנו קוד בן 6 ספרות לכתובת/מספר{" "}
          <span dir="ltr" className="font-medium text-[var(--color-fg)]">
            {email || "name@mail.com"}
          </span>
          .
          <br />
          אנא הזן אותו כאן למטה.
        </p>

        {/* QA 31/08 §5 — during QA the verification mail landed in Spam. Users
            who don't find it in the inbox assume it was never sent and abandon
            the signup, so the hint has to sit next to the instructions rather
            than behind a "didn't get a code?" click. */}
        <p
          className="flex items-start gap-2.5 rounded-2xl bg-[var(--color-primary-bg)] px-4 py-3 text-[13.5px] leading-relaxed text-[var(--color-fg)]"
          role="note"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="mt-[2px] shrink-0 text-[var(--color-primary-strong)]"
          >
            <rect x="2.5" y="4.5" width="19" height="15" rx="2.5" />
            <path d="m3 6.5 8.15 5.6a1.5 1.5 0 0 0 1.7 0L21 6.5" />
          </svg>
          <span>
            לא רואים את המייל בתיבת הדואר הנכנס? כדאי לבדוק גם בתיקיית הספאם
            (דואר זבל) או בקטגוריית הקידומים. אם מצאתם אותו שם, סמנו
            &quot;דיווח שאינו ספאם&quot; כדי שההודעות הבאות יגיעו לתיבה הראשית.
          </span>
        </p>
      </div>

      <form className="flex flex-col gap-6" onSubmit={handleSubmit}>
        <OtpInput value={code} onChange={setCode} length={6} autoFocus />

        <p className="text-[14px] text-[var(--color-fg-muted)]">
          לא קיבלת קוד?{" "}
          <button
            type="button"
            onClick={handleResend}
            disabled={resending || !email || cooldown > 0}
            className="font-medium text-[var(--color-primary-strong)] hover:underline disabled:cursor-not-allowed disabled:opacity-60"
          >
            {resending
              ? "שולח..."
              : cooldown > 0
                ? `שלח שוב (${cooldown})`
                : "שלח שוב"}
          </button>
        </p>

        {error && (
          <p className="text-[13px] text-[var(--color-error)]" role="alert">
            {error}
          </p>
        )}
        {info && (
          <p className="text-[13px] text-[var(--color-success)]">{info}</p>
        )}

        <Button
          type="submit"
          disabled={token.length !== 6}
          loading={pending}
        >
          אימות וסיום הרשמה
        </Button>

        <div className="flex items-center gap-3">
          <span className="h-px flex-1 bg-[var(--color-border)]" />
          <span className="text-[12.5px] text-[var(--color-fg-subtle)]">
            הקוד תקף ל-10 דקות בלבד לאחר השליחה
          </span>
          <span className="h-px flex-1 bg-[var(--color-border)]" />
        </div>
      </form>
    </div>
  );
}
