"use client";

import * as React from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { Divider } from "@/components/ui/Divider";
import { GoogleLogo, MailIcon } from "@/components/icons";
import { createClient } from "@/lib/supabase/client";
import { MetaViewContent } from "@/components/tracking/MetaViewContent";
import { FunnelBeacon } from "@/components/tracking/FunnelBeacon";
import { signUpWithPassword } from "./actions";

export default function SignupPage() {
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  const localMismatch =
    confirm.length > 0 && password !== confirm
      ? "נראה שהסיסמה שאימתת שונה והסיסמה שלך"
      : false;

  const handleSubmit = (formData: FormData) => {
    setError(null);
    startTransition(async () => {
      const result = await signUpWithPassword(formData);
      if (result?.error) setError(result.error);
    });
  };

  const handleGoogle = async () => {
    setError(null);
    const supabase = createClient();
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=/dashboard`,
      },
    });
    if (oauthError) setError(oauthError.message);
  };

  return (
    <div className="flex flex-col gap-7">
      {/* Brief: ViewContent — registration page fully opened, once/session. */}
      <MetaViewContent />
      {/* §13 funnel stage 2 — "התחילו הרשמה". Reaching this page is the
          strongest signal of intent we have before an account exists. */}
      <FunnelBeacon event="signup_started" />
      <h1 className="text-[32px] font-bold leading-[1.15] sm:text-[44px] tracking-tight text-[var(--color-fg)]">
        <span className="font-light">ברוכים השבים,</span>
        <br />
        צרו חשבון חדש
      </h1>

      <button
        type="button"
        onClick={handleGoogle}
        disabled={pending}
        className="flex h-[52px] w-full items-center justify-center gap-3 rounded-[14px] bg-white text-[15px] font-medium text-[var(--color-fg)] shadow-[0px_1px_3px_rgba(0,0,0,0.1),0px_1px_2px_-1px_rgba(0,0,0,0.1)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-60"
      >
        <GoogleLogo size={20} />
        הרשמה באמצעות גוגל
      </button>

      <Divider>או הרשמה באמצעות אימייל</Divider>

      <form className="flex flex-col gap-4" action={handleSubmit}>
        <Input
          name="email"
          label="דוא״ל"
          type="email"
          placeholder="sellostore@company.com"
          dir="ltr"
          startIcon={<MailIcon size={18} />}
          autoComplete="email"
          required
        />

        <PasswordInput
          name="password"
          label="סיסמה"
          placeholder="לפחות 8 תווים"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          required
          minLength={8}
        />

        <PasswordInput
          name="confirm"
          label="אמת את הסיסמה שלך"
          placeholder="****************"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
          required
          error={localMismatch}
        />

        {error && (
          <p className="text-[13px] text-[var(--color-error)]" role="alert">
            {error}
          </p>
        )}

        <Button type="submit" className="mt-2" loading={pending}>
          יצירת חשבון
        </Button>
      </form>

      <p className="text-[14px] text-[var(--color-fg-muted)]">
        כבר יש לך חשבון?{" "}
        <Link
          href="/login"
          className="font-medium text-[var(--color-primary-strong)] hover:underline"
        >
          התחברו כאן
        </Link>
      </p>
    </div>
  );
}
