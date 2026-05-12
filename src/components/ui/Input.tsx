import * as React from "react";

type Props = React.InputHTMLAttributes<HTMLInputElement> & {
  label?: string;
  /** Icon shown at the visual end of the input (left in RTL). */
  endIcon?: React.ReactNode;
  /** Icon shown at the visual start of the input (right in RTL). */
  startIcon?: React.ReactNode;
  error?: string | boolean;
};

export const Input = React.forwardRef<HTMLInputElement, Props>(function Input(
  { label, endIcon, startIcon, error, className = "", id, ...rest },
  ref,
) {
  const autoId = React.useId();
  const inputId = id ?? autoId;
  const hasError = Boolean(error);

  return (
    <div className="flex flex-col gap-2">
      {label && (
        <label
          htmlFor={inputId}
          className="text-[13px] font-medium text-[var(--color-fg)]"
        >
          {label}
        </label>
      )}
      <div
        className={[
          "relative h-[52px] rounded-[14px] border bg-white transition-colors",
          hasError
            ? "border-[var(--color-error)]"
            : "border-[var(--color-border)] focus-within:border-[var(--color-primary)]",
        ].join(" ")}
      >
        {startIcon && (
          <span className="pointer-events-none absolute inset-y-0 right-4 z-10 flex items-center text-[var(--color-fg-subtle)]">
            {startIcon}
          </span>
        )}
        {endIcon && (
          <span className="absolute inset-y-0 left-4 z-10 flex items-center text-[var(--color-fg-subtle)]">
            {endIcon}
          </span>
        )}
        <input
          ref={ref}
          id={inputId}
          className={[
            "h-full w-full rounded-[14px] bg-transparent text-[15px] text-[var(--color-fg)] placeholder:text-[var(--color-fg-subtle)] outline-none",
            startIcon ? "pr-12" : "pr-4",
            endIcon ? "pl-12" : "pl-4",
            className,
          ].join(" ")}
          {...rest}
        />
      </div>
      {typeof error === "string" && error && (
        <p className="text-[13px] text-[var(--color-error)]">{error}</p>
      )}
    </div>
  );
});
