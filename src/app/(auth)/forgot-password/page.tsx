"use client";

import * as React from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { MailIcon } from "@/components/icons";
import { requestPasswordReset } from "./actions";

export default function ForgotPasswordPage() {
  const [error, setError] = React.useState<string | null>(null);
  const [sent, setSent] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  const handleSubmit = (formData: FormData) => {
    setError(null);
    startTransition(async () => {
      const result = await requestPasswordReset(formData);
      if ("error" in result) setError(result.error);
      else setSent(true);
    });
  };

  if (sent) {
    return (
      <div className="flex flex-col gap-6">
        <h1 className="text-[32px] font-bold leading-[1.15] sm:text-[44px] tracking-tight text-[var(--color-fg)]">
          שלחנו לך דוא״ל
        </h1>
        <p className="text-[15px] leading-relaxed text-[var(--color-fg-muted)]">
          בדוק את תיבת הדוא״ל שלך ולחץ על הקישור לאיפוס הסיסמה.
        </p>
        <Link
          href="/login"
          className="text-[14px] font-medium text-[var(--color-primary-strong)] hover:underline"
        >
          חזרה להתחברות
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-3">
        <h1 className="text-[32px] font-bold leading-[1.15] sm:text-[44px] tracking-tight text-[var(--color-fg)]">
          שכחת את הסיסמה?
        </h1>
        <p className="text-[15px] leading-relaxed text-[var(--color-fg-muted)]">
          הזן את כתובת הדוא״ל שלך, נשלח לך קישור לאיפוס הסיסמה.
        </p>
      </div>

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

        {error && (
          <p className="text-[13px] text-[var(--color-error)]" role="alert">
            {error}
          </p>
        )}

        <Button type="submit" className="mt-2" loading={pending}>
          שלח קישור איפוס
        </Button>
      </form>

      <p className="text-[14px] text-[var(--color-fg-muted)]">
        <Link
          href="/login"
          className="font-medium text-[var(--color-primary-strong)] hover:underline"
        >
          חזרה להתחברות
        </Link>
      </p>
    </div>
  );
}
