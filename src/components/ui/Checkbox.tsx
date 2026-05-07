"use client";

import * as React from "react";

type Props = {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
};

export function Checkbox({ id, checked, onChange, label }: Props) {
  return (
    <label htmlFor={id} className="inline-flex items-center gap-2 cursor-pointer select-none">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="sr-only peer"
      />
      <span
        className={[
          "h-[18px] w-[18px] rounded-full border flex items-center justify-center transition-colors",
          checked
            ? "bg-[var(--color-primary)] border-[var(--color-primary)]"
            : "bg-white border-[var(--color-border)]",
        ].join(" ")}
        aria-hidden="true"
      >
        <svg
          width="11"
          height="11"
          viewBox="0 0 12 12"
          fill="none"
          className={checked ? "opacity-100" : "opacity-0"}
        >
          <path
            d="M2.5 6.2 4.8 8.5 9.5 3.5"
            stroke="white"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span className="text-[14px] text-[var(--color-fg)]">{label}</span>
    </label>
  );
}
