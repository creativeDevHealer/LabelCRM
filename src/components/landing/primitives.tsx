import * as React from "react";
import Link from "next/link";
import { ArrowLeftIcon } from "@/components/icons";

/* ---------- Brand ---------- */

/** Full Label wordmark (pinwheel mark + "Label"), from the real brand asset. */
export function Logo({
  className = "",
  size = 30,
}: {
  className?: string;
  size?: number;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/assets/logo.svg"
      alt="Label"
      width={(136 / 34) * size}
      height={size}
      style={{ height: size, width: "auto" }}
      className={className}
    />
  );
}

/** The Label pinwheel mark only (no wordmark). */
export function LabelSymbol({
  className = "",
  size = 30,
}: {
  className?: string;
  size?: number;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/assets/logo-symbol.svg"
      alt=""
      aria-hidden
      width={size}
      height={size}
      style={{ height: size, width: size }}
      className={className}
    />
  );
}

/* ---------- Layout container ---------- */

export function Container({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`mx-auto w-full max-w-[1200px] px-5 sm:px-8 ${className}`}>
      {children}
    </div>
  );
}

/* ---------- Small eyebrow (spaced label above a heading) ---------- */

export function Eyebrow({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <p
      className={`mb-4 text-center text-[15px] font-medium tracking-[0.3em] text-[var(--color-fg)] sm:text-[17px] ${className}`}
    >
      {children}
    </p>
  );
}

/* ---------- Section heading (two-tone, second line in primary) ---------- */

export function SectionHeading({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <h2
      className={`text-center text-[32px] leading-[1.15] tracking-tight text-[var(--color-fg)] sm:text-[42px] ${className}`}
      style={{ fontWeight: 600 }}
    >
      {children}
    </h2>
  );
}

/* Highlighted (primary-coloured) run of a heading. */
export function Hi({ children }: { children: React.ReactNode }) {
  return <span className="text-[var(--color-primary)]">{children}</span>;
}

/* ---------- CTAs ---------- */

/** Primary trial CTA — the lime "start free" pill used across the page. */
export function LimeCta({
  children,
  href = "/signup",
  className = "",
  style,
}: {
  children: React.ReactNode;
  href?: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <Link
      href={href}
      className={`inline-flex h-[56px] items-center justify-center gap-2 rounded-full bg-[var(--color-lime)] px-9 text-[17px] text-[var(--color-fg)] shadow-[0_10px_30px_-8px_rgba(181,232,83,0.7)] transition-transform hover:-translate-y-0.5 hover:shadow-[0_16px_36px_-8px_rgba(181,232,83,0.8)] ${className}`}
      style={{ fontWeight: 600, ...style }}
    >
      {children}
    </Link>
  );
}

/** Soft CTA — lavender-filled pill with a thin dark outline and a left arrow
 *  (hero + assistant), matching the design. */
export function SoftCta({
  children,
  href = "/signup",
  className = "",
  style,
}: {
  children: React.ReactNode;
  href?: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <Link
      href={href}
      className={`inline-flex h-[56px] items-center justify-center gap-3 rounded-[23px] border border-black px-10 text-[16px] text-[var(--color-fg)] transition-all hover:-translate-y-0.5 hover:brightness-[1.03] ${className}`}
      style={{
        fontWeight: 500,
        background: "rgba(139, 155, 255, 0.56)",
        boxShadow: "inset 0px 0px 0px 4px #FFFFFF",
        ...style,
      }}
    >
      {children}
      <ArrowLeftIcon size={18} />
    </Link>
  );
}

/* ---------- Tone helpers for pills ---------- */

export const TONE: Record<
  string,
  { bg: string; fg: string }
> = {
  violet: { bg: "#efeaff", fg: "#6d5ae0" },
  pink: { bg: "#ffe4ee", fg: "#d84f86" },
  peach: { bg: "#ffe9dc", fg: "#d67a45" },
  green: { bg: "#e2f7e6", fg: "#3f9d54" },
  blue: { bg: "#e2f0ff", fg: "#3d7fd0" },
};
