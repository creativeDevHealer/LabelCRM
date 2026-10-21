"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { Checkbox } from "@/components/ui/Checkbox";
import { Divider } from "@/components/ui/Divider";
import { GoogleLogo, MailIcon } from "@/components/icons";
import { createClient } from "@/lib/supabase/client";
import { signInWithPassword } from "./actions";

export default function LoginPage() {
  return (
    <React.Suspense fallback={null}>
      <LoginForm />
    </React.Suspense>
  );
}

function LoginForm() {
  const searchParams = useSearchParams();
  const next = searchParams.get("next") ?? "/dashboard";
  const queryError = searchParams.get("error");
  const resetFlag = searchParams.get("reset");
  const emailFromQuery = searchParams.get("email")?.trim() ?? "";

  const [remember, setRemember] = React.useState(true);
  const [error, setError] = React.useState<string | null>(
    queryError ? decodeURIComponent(queryError) : null,
  );
  const [info, setInfo] = React.useState<string | null>(
    resetFlag === "success" ? "הסיסמה עודכנה בהצלחה. ניתן להתחבר עם הסיסמה החדשה." : null,
  );
  const [pending, startTransition] = React.useTransition();

  const handleSubmit = (formData: FormData) => {
    setError(null);
    setInfo(null);
    formData.set("next", next);
    startTransition(async () => {
      const result = await signInWithPassword(formData);
      if (result?.error) setError(result.error);
    });
  };

  const handleGoogle = async () => {
    setError(null);
    const supabase = createClient();
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
      },
    });
    if (oauthError) setError(oauthError.message);
  };

  return (
    <div className="flex flex-col gap-7">
      <h1 className="text-[32px] font-bold leading-[1.15] sm:text-[44px] tracking-tight text-[var(--color-fg)]">
        <span className="font-light">ברוכים השבים,</span>
        <br />
        התחברו כדי להתחיל
      </h1>

      <button
        type="button"
        onClick={handleGoogle}
        disabled={pending}
        className="flex h-[52px] w-full items-center justify-center gap-3 rounded-[14px] bg-white text-[15px] font-medium text-[var(--color-fg)] shadow-[0px_1px_3px_rgba(0,0,0,0.1),0px_1px_2px_-1px_rgba(0,0,0,0.1)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-60"
      >
        <GoogleLogo size={20} />
        התחברו באמצעות גוגל
      </button>

      <Divider>או התחברו באמצעות סיסמה</Divider>

      <form className="flex flex-col gap-4" action={handleSubmit}>
        <Input
          name="email"
          label="דוא״ל"
          type="email"
          placeholder="sellostore@company.com"
          dir="ltr"
          startIcon={<MailIcon size={18} />}
          autoComplete="email"
          defaultValue={emailFromQuery}
          required
        />

        <PasswordInput
          name="password"
          label="סיסמה"
          placeholder="****************"
          autoComplete="current-password"
          required
        />

        <div className="flex items-center justify-between pt-1">
          <Checkbox
            id="remember"
            checked={remember}
            onChange={setRemember}
            label="זכרו אותי"
          />
          <Link
            href="/forgot-password"
            className="text-[14px] text-[var(--color-primary-strong)] hover:underline"
          >
            שכחת את הסיסמה?
          </Link>
        </div>

        {info && (
          <p className="text-[13px] text-[var(--color-success)]">{info}</p>
        )}
        {error && (
          <p className="text-[13px] text-[var(--color-error)]" role="alert">
            {error}
          </p>
        )}

        <Button type="submit" className="mt-2" loading={pending}>
          התחברות
        </Button>
      </form>

      <p className="text-[14px] text-[var(--color-fg-muted)]">
        אין לך חשבון?{" "}
        <Link
          href="/onboarding/profile"
          className="font-medium text-[var(--color-primary-strong)] hover:underline"
        >
          צרו חשבון חדש
        </Link>
      </p>
    </div>
  );
}
