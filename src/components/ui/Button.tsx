import * as React from "react";
import { SpinnerIcon } from "@/components/icons";

type Variant = "primary" | "secondary" | "ghost";

type Props = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  fullWidth?: boolean;
  /**
   * When true, the button's children are replaced with ONLY a spinner
   * (no text, no icon — matches the spec). The button is also forced
   * `disabled` so the action can't fire twice. Width is preserved
   * (children are invisible, not removed from layout) so the button
   * doesn't shrink mid-click.
   */
  loading?: boolean;
};

const styles: Record<Variant, string> = {
  primary:
    "bg-[var(--color-primary)] text-white hover:bg-[var(--color-primary-strong)] active:bg-[var(--color-primary-strong)] shadow-[inset_4px_4px_8px_rgba(255,255,255,0.35),0_1px_2px_rgba(124,108,240,0.18)] backdrop-blur-[32px]",
  secondary:
    "bg-white text-[var(--color-fg)] border border-[var(--color-border)] hover:bg-[var(--color-bg-soft)]",
  ghost: "bg-transparent text-[var(--color-fg)] hover:bg-black/5",
};

export function Button({
  variant = "primary",
  fullWidth = true,
  className = "",
  loading = false,
  disabled,
  children,
  ...rest
}: Props) {
  return (
    <button
      // Loading buttons are always disabled — prevents double-submit
      // when the user clicks quickly. Caller-supplied `disabled` still
      // applies (e.g. validation-blocked forms).
      disabled={loading || disabled}
      aria-busy={loading || undefined}
      className={[
        "relative h-[52px] rounded-[14px] px-5 text-[15px] font-medium transition-colors",
        "disabled:opacity-60 disabled:cursor-not-allowed",
        fullWidth ? "w-full" : "",
        styles[variant],
        className,
      ].join(" ")}
      {...rest}
    >
      {/* Children stay in the layout (invisible) so the button's
          intrinsic width doesn't collapse mid-click. The absolutely-
          positioned spinner overlays the center. */}
      <span
        className={[
          "inline-flex items-center justify-center gap-2",
          loading ? "invisible" : "",
        ].join(" ")}
      >
        {children}
      </span>
      {loading && (
        <span
          aria-hidden="true"
          className="absolute inset-0 grid place-items-center"
        >
          <SpinnerIcon size={20} />
        </span>
      )}
    </button>
  );
}
