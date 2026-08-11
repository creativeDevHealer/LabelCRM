"use client";

import * as React from "react";

/**
 * The check glyph, shared by both controls below. Scales with the box so the
 * tick never looks stranded inside a larger target.
 */
function CheckGlyph({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" fill="none" aria-hidden>
      <path
        d="M2.5 6.2 4.8 8.5 9.5 3.5"
        stroke="white"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Bare checkbox control — no label, sized for table rows and list pickers.
 *
 * Separate from `Checkbox` below because a row control has different needs: the
 * clickable area is the whole row (so this must NOT wrap itself in a label),
 * it has to render a disabled state, and a "select all" header needs the
 * indeterminate state that native checkboxes can only be given imperatively.
 *
 * The native input stays in the DOM (`sr-only`) rather than being replaced by a
 * div, so keyboard navigation, form semantics and screen readers all keep
 * working — the styled box is purely visual and follows it via `peer-*`.
 */
export function CheckBox({
  checked,
  indeterminate = false,
  disabled = false,
  onChange,
  ariaLabel,
  className = "",
}: {
  checked: boolean;
  /** Some-but-not-all selected — renders a dash instead of a tick. */
  indeterminate?: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
  className?: string;
}) {
  const ref = React.useRef<HTMLInputElement>(null);

  // `indeterminate` has no HTML attribute — it is a DOM property only, so it
  // must be assigned after render on every change.
  React.useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate && !checked;
  }, [indeterminate, checked]);

  const filled = checked || indeterminate;

  return (
    <span className={`relative inline-grid shrink-0 place-items-center ${className}`}>
      <input
        ref={ref}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.checked)}
        className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
      <span
        aria-hidden
        className={[
          "grid h-[18px] w-[18px] place-items-center rounded-[6px] border transition-all duration-150",
          // The focus ring is driven off the real input so keyboard users get
          // the same affordance they would from a native control.
          "peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--color-primary-soft)] peer-focus-visible:ring-offset-1",
          filled
            ? "border-[var(--color-primary)] bg-[var(--color-primary)]"
            : "border-[var(--color-border)] bg-white peer-hover:border-[var(--color-primary-soft)]",
          disabled ? "opacity-40" : "",
        ].join(" ")}
      >
        {checked ? (
          <CheckGlyph />
        ) : indeterminate ? (
          <span className="h-[2px] w-[9px] rounded-full bg-white" />
        ) : null}
      </span>
    </span>
  );
}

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
