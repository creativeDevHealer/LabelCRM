"use client";

import * as React from "react";

type Props = {
  length?: number;
  value: string[];
  onChange: (value: string[]) => void;
  autoFocus?: boolean;
};

/**
 * OTP input — laid out LEFT-TO-RIGHT inside an otherwise RTL page.
 *
 * The page is Hebrew, but a 6-digit code is not Hebrew text: it is read and
 * transcribed left-to-right from an email. Rendering the cells RTL put the
 * first digit in the rightmost box, so anyone copying a code by eye entered it
 * mirrored. Only the surrounding prose is RTL; the code itself follows the
 * digits.
 *
 * Logical index 0 = first digit = leftmost cell, and arrow keys follow the
 * same visual order.
 */
export function OtpInput({ length = 6, value, onChange, autoFocus }: Props) {
  const refs = React.useRef<(HTMLInputElement | null)[]>([]);

  React.useEffect(() => {
    if (autoFocus) refs.current[0]?.focus();
  }, [autoFocus]);

  const setAt = (i: number, char: string) => {
    const next = [...value];
    next[i] = char;
    onChange(next);
  };

  const focus = (i: number) => {
    const el = refs.current[i];
    if (el) {
      el.focus();
      el.select();
    }
  };

  const handleChange =
    (i: number) => (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value.replace(/\D/g, "");
      if (!raw) {
        setAt(i, "");
        return;
      }
      if (raw.length === 1) {
        setAt(i, raw);
        if (i < length - 1) focus(i + 1);
        return;
      }
      // Multi-character input (paste fallback)
      const next = [...value];
      for (let k = 0; k < raw.length && i + k < length; k++) {
        next[i + k] = raw[k];
      }
      onChange(next);
      const target = Math.min(i + raw.length, length - 1);
      focus(target);
    };

  const handleKeyDown =
    (i: number) => (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Backspace" && !value[i] && i > 0) {
        setAt(i - 1, "");
        focus(i - 1);
        return;
      }
      // Visual order is LTR, so the arrows mean what they look like.
      if (e.key === "ArrowLeft" && i > 0) {
        e.preventDefault();
        focus(i - 1);
      }
      if (e.key === "ArrowRight" && i < length - 1) {
        e.preventDefault();
        focus(i + 1);
      }
    };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, length);
    if (!text) return;
    e.preventDefault();
    const next = Array.from({ length }, (_, k) => text[k] ?? "");
    onChange(next);
    focus(Math.min(text.length, length - 1));
  };

  return (
    <div dir="ltr" className="flex items-center gap-2.5">
      {Array.from({ length }).map((_, i) => {
        const filled = Boolean(value[i]);
        return (
          <input
            key={i}
            ref={(el) => {
              refs.current[i] = el;
            }}
            dir="ltr"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={1}
            value={value[i] ?? ""}
            onChange={handleChange(i)}
            onKeyDown={handleKeyDown(i)}
            onPaste={handlePaste}
            onFocus={(e) => e.currentTarget.select()}
            className={[
              "h-[58px] w-[58px] rounded-[14px] border bg-white text-center text-[22px] font-semibold transition-colors",
              "outline-none focus:border-[var(--color-primary)]",
              filled
                ? "border-[var(--color-primary)] text-[var(--color-fg)]"
                : "border-[var(--color-border)] text-[var(--color-fg-subtle)]",
            ].join(" ")}
          />
        );
      })}
    </div>
  );
}
