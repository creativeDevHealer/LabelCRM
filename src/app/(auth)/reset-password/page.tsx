"use client";

import * as React from "react";
import { Button } from "@/components/ui/Button";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { updatePassword } from "./actions";

export default function ResetPasswordPage() {
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  const localMismatch =
    confirm.length > 0 && password !== confirm
      ? "נראה שהסיסמא שאימתת שונה והסיסמא שלך"
      : false;

  const handleSubmit = (formData: FormData) => {
    setError(null);
    startTransition(async () => {
      const result = await updatePassword(formData);
      if (result?.error) setError(result.error);
    });
  };

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-3">
        <h1 className="text-[44px] font-bold leading-[1.15] tracking-tight text-[var(--color-fg)]">
          בחר סיסמא חדשה
        </h1>
        <p className="text-[15px] leading-relaxed text-[var(--color-fg-muted)]">
          הזן סיסמא חדשה. לאחר השמירה תועבר לדשבורד.
        </p>
      </div>

      <form className="flex flex-col gap-4" action={handleSubmit}>
        <PasswordInput
          name="password"
          label="סיסמא חדשה"
          placeholder="לפחות 8 תווים"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          required
          minLength={8}
        />

        <PasswordInput
          name="confirm"
          label="אמת את הסיסמא"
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

        <Button type="submit" className="mt-2" disabled={pending}>
          {pending ? "שומר..." : "שמור סיסמא"}
        </Button>
      </form>
    </div>
  );
}
