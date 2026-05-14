import * as React from "react";

type IconProps = React.SVGProps<SVGSVGElement> & { size?: number };

const svg = (
  { size = 20, className, ...rest }: IconProps,
  children: React.ReactNode,
  viewBox = "0 0 24 24",
) => (
  <svg
    width={size}
    height={size}
    viewBox={viewBox}
    fill="none"
    stroke="currentColor"
    strokeWidth={1.6}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
    {...rest}
  >
    {children}
  </svg>
);

/* ---------- Brand ---------- */

/**
 * Placeholder Label brand mark — purple 8-point burst.
 * Swap with the real brand SVG when provided.
 */
export function LabelMark(props: IconProps) {
  const { size = 28, className, ...rest } = props;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
      {...rest}
    >
      <defs>
        <linearGradient id="labelMarkGrad" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#A89BFB" />
          <stop offset="1" stopColor="#7C6CF0" />
        </linearGradient>
      </defs>
      <g fill="url(#labelMarkGrad)">
        {/* 4 elongated petals + 4 short petals */}
        <path d="M16 1.5l1.6 11.4a3 3 0 0 0 2.5 2.5L31.5 17l-11.4 1.6a3 3 0 0 0-2.5 2.5L16 32.5l-1.6-11.4a3 3 0 0 0-2.5-2.5L.5 17l11.4-1.6a3 3 0 0 0 2.5-2.5L16 1.5z" />
        <path
          opacity=".7"
          d="M26.4 5.6l-1.7 5.3a2 2 0 0 1-1.3 1.3l-5.3 1.7 5.3 1.7a2 2 0 0 1 1.3 1.3l1.7 5.3 1.7-5.3a2 2 0 0 1 1.3-1.3L33.7 14l-5.3-1.7a2 2 0 0 1-1.3-1.3l-1.7-5.4z"
          transform="translate(-3 -3) scale(.8)"
        />
      </g>
    </svg>
  );
}

export function GoogleLogo({ size = 20, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
    >
      <path
        fill="#4285F4"
        d="M22.5 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h5.92a5.07 5.07 0 0 1-2.2 3.32v2.76h3.55c2.08-1.92 3.28-4.74 3.28-8.11z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.27-2.66l-3.55-2.76c-.98.66-2.24 1.06-3.72 1.06-2.86 0-5.28-1.93-6.15-4.53H2.18v2.84A11 11 0 0 0 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.85 14.11A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.35-2.11V7.05H2.18A11 11 0 0 0 1 12c0 1.78.43 3.46 1.18 4.95l3.67-2.84z"
      />
      <path
        fill="#EA4335"
        d="M12 5.42c1.62 0 3.07.56 4.21 1.65l3.15-3.15C17.45 2.13 14.97 1 12 1A11 11 0 0 0 2.18 7.05l3.67 2.84C6.72 7.35 9.14 5.42 12 5.42z"
      />
    </svg>
  );
}

/* ---------- Form ---------- */

export const MailIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m4 7 8 6 8-6" />
    </>,
  );

export const LockIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <rect x="4" y="10" width="16" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </>,
  );

export const EyeOffIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <path d="M3 3l18 18" />
      <path d="M10.6 6.1A11 11 0 0 1 22 12c-.7 1.5-1.7 2.9-2.9 4M6.7 6.7C4.7 8 3 9.9 2 12c2 4 6 7 10 7 1.7 0 3.3-.4 4.7-1.2" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </>,
  );

export const EyeIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7z" />
      <circle cx="12" cy="12" r="3" />
    </>,
  );

export const SearchIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>,
  );

export const BellIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <path d="M6 8a6 6 0 1 1 12 0c0 6 2 7 2 7H4s2-1 2-7" />
      <path d="M10 19a2 2 0 0 0 4 0" />
    </>,
  );

export const SendIcon = (p: IconProps) => {
  const { size = 18, className, ...rest } = p;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
      {...rest}
    >
      <path d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12 2-12 2z" />
    </svg>
  );
};

export const MicIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <rect x="9" y="3" width="6" height="12" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
    </>,
  );

/* ---------- Stat icons ---------- */

export const BriefcaseIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
      <path d="M3 12h18" />
    </>,
  );

export const TargetIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" />
    </>,
  );

export const TrendingUpIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <path d="M3 17 10 10l4 4 7-8" />
      <path d="M14 6h7v7" />
    </>,
  );

export const TrendUpTinyIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <path d="M3 17 9 11l4 4 8-9" />
      <path d="M14 6h7v7" />
    </>,
  );

/* ---------- Onboarding ---------- */

export const UserIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>,
  );

export const UserPlusIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <circle cx="10" cy="8" r="4" />
      <path d="M2 21a8 8 0 0 1 16 0" />
      <path d="M19 8v6" />
      <path d="M22 11h-6" />
    </>,
  );

export const BuildingIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M9 8h.01M15 8h.01M9 12h.01M15 12h.01M9 16h.01M15 16h.01" />
    </>,
  );

export const ChevronDownIcon = (p: IconProps) =>
  svg(p, <path d="m6 9 6 6 6-6" />);

export const ArrowLeftIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <path d="M19 12H5" />
      <path d="m12 19-7-7 7-7" />
    </>,
  );

export const XIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </>,
  );

export const CheckIcon = (p: IconProps) => svg(p, <path d="M20 6 9 17l-5-5" />);

export const ArrowRightIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </>,
  );

export const SpinnerIcon = (p: IconProps) => {
  const { size = 18, className = "", ...rest } = p;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={`animate-spin ${className}`}
      aria-hidden="true"
      {...rest}
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeWidth="2.5"
        opacity="0.25"
      />
      <path
        d="M21 12a9 9 0 0 1-9 9"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
};

export const BoltIcon = (p: IconProps) => {
  const { size = 20, className, ...rest } = p;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
      {...rest}
    >
      <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z" />
    </svg>
  );
};

export const LayersIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <path d="m12 2 9 5-9 5-9-5 9-5z" />
      <path d="m3 17 9 5 9-5" />
      <path d="m3 12 9 5 9-5" />
    </>,
  );

export const ShieldCheckIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </>,
  );

export const CircleCheckIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 3 3 5-6" />
    </>,
  );

export const SparklesIcon = (p: IconProps) => {
  const { size = 20, className, ...rest } = p;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
      {...rest}
    >
      <path d="M12 3 13.5 8.5 19 10l-5.5 1.5L12 17l-1.5-5.5L5 10l5.5-1.5L12 3z" />
      <path d="M19 14l.9 2.6L22.5 17.5l-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9L19 14z" />
    </svg>
  );
};

/* ---------- Sidebar ---------- */

export const GridIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>,
  );

export const UsersIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>,
  );

export const CheckSquareIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <path d="m9 11 3 3 6-6" />
      <rect x="3" y="3" width="18" height="18" rx="3" />
    </>,
  );

export const FileTextIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M9 13h6" />
      <path d="M9 17h6" />
    </>,
  );

export const SlidersIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="18" x2="20" y2="18" />
      <circle cx="9" cy="6" r="2" fill="currentColor" />
      <circle cx="15" cy="12" r="2" fill="currentColor" />
      <circle cx="7" cy="18" r="2" fill="currentColor" />
    </>,
  );

export const CalendarIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <line x1="3" y1="10" x2="21" y2="10" />
      <line x1="8" y1="3" x2="8" y2="7" />
      <line x1="16" y1="3" x2="16" y2="7" />
    </>,
  );

export const RefreshCycleIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
      <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M3 21v-5h5" />
    </>,
  );

export const UserCogIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <circle cx="10" cy="8" r="4" />
      <path d="M2 21a8 8 0 0 1 11-7.4" />
      <path d="m17 19 1.5-1.5L20 19" />
      <path d="M17 14l1.5 1.5L20 14" />
      <circle cx="18.5" cy="16.5" r="2.2" />
    </>,
  );

export const PlugIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <path d="M9 2v4" />
      <path d="M15 2v4" />
      <path d="M6 6h12v6a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4z" />
      <path d="M12 16v6" />
    </>,
  );

export const SettingsIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>,
  );

export const PanelToggleIcon = (p: IconProps) =>
  svg(
    p,
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <line x1="9" y1="3" x2="9" y2="21" />
    </>,
  );

export const CrownIcon = (p: IconProps) => {
  const { size = 16, className, ...rest } = p;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
      {...rest}
    >
      <path d="M3 7l4 4 5-7 5 7 4-4-2 13H5L3 7z" />
    </svg>
  );
};

export const UploadFileIcon = (p: IconProps) => {
  const { size = 64, className, ...rest } = p;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      aria-hidden="true"
      {...rest}
    >
      {/* back document */}
      <rect
        x="18"
        y="10"
        width="28"
        height="36"
        rx="3"
        fill="#F4F6FA"
        stroke="#D9DCE3"
        strokeWidth="1.5"
      />
      {/* front document */}
      <rect
        x="10"
        y="18"
        width="28"
        height="36"
        rx="3"
        fill="#FFFFFF"
        stroke="#D9DCE3"
        strokeWidth="1.5"
      />
      {/* lines on front doc */}
      <rect x="15" y="28" width="14" height="2" rx="1" fill="#E5E7EB" />
      <rect x="15" y="33" width="10" height="2" rx="1" fill="#E5E7EB" />
      <rect x="15" y="38" width="12" height="2" rx="1" fill="#E5E7EB" />
      {/* plus circle on bottom */}
      <circle cx="46" cy="46" r="10" fill="#A89BFB" />
      <path
        d="M46 41v10M41 46h10"
        stroke="white"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
};
