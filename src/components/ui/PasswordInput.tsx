"use client";

import * as React from "react";
import { Input } from "./Input";
import { EyeIcon, EyeOffIcon, LockIcon } from "../icons";

type Props = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "type" | "endIcon" | "startIcon"
> & {
  label?: string;
  error?: string | boolean;
};

export function PasswordInput({ label, error, ...rest }: Props) {
  const [shown, setShown] = React.useState(false);

  return (
    <Input
      {...rest}
      label={label}
      error={error}
      type={shown ? "text" : "password"}
      startIcon={<LockIcon size={18} />}
      endIcon={
        <button
          type="button"
          tabIndex={-1}
          onClick={() => setShown((v) => !v)}
          className="-m-2 p-2 text-[var(--color-fg-subtle)] transition-colors hover:text-[var(--color-fg)]"
          aria-label={shown ? "הסתר סיסמה" : "הצג סיסמה"}
        >
          {shown ? <EyeIcon size={18} /> : <EyeOffIcon size={18} />}
        </button>
      }
    />
  );
}
