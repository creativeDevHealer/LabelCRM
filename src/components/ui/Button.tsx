import * as React from "react";

type Variant = "primary" | "secondary" | "ghost";

type Props = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  fullWidth?: boolean;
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
  ...rest
}: Props) {
  return (
    <button
      className={[
        "h-[52px] rounded-[14px] px-5 text-[15px] font-medium transition-colors",
        "disabled:opacity-60 disabled:cursor-not-allowed",
        fullWidth ? "w-full" : "",
        styles[variant],
        className,
      ].join(" ")}
      {...rest}
    />
  );
}
