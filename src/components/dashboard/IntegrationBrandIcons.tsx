/**
 * Brand glyphs for the integration catalog cards. Each integration's
 * `id` maps to a minimal inline SVG that captures its visual identity.
 * Fills use `currentColor` so the icon inherits the tile's foreground
 * color (set by `iconFg` in the catalog entry).
 *
 * These are simplified marks, not pixel-perfect copies of the official
 * brand assets — that lets us keep them as inline SVG instead of
 * shipping image files, and avoids any licensing/trademark friction
 * around using the real logos.
 */
/**
 * Map of integration ids to PNG assets in /public/assets. When an
 * integration appears here, the BrandIcon renders the asset directly
 * instead of falling through to its inline-SVG variant — the real
 * brand artwork is preferred whenever available.
 *
 * `scale` is a per-asset zoom factor applied via CSS transform — some
 * PNGs (e.g. voicecenter) ship with transparent padding baked into the
 * file, so they look small inside the tile even when set to fill it.
 * Scaling visually crops to the brand mark and bypasses that padding
 * without needing to re-export the asset.
 */
import type { ReactElement } from "react";

type AssetSpec = { src: string; scale?: number };

const ASSET_BY_ID: Record<string, AssetSpec> = {
  make: { src: "/assets/make.png" },
  morning: { src: "/assets/morning.png" },
  icount: { src: "/assets/icount.png" },
  voicenter: { src: "/assets/voicecenter.png", scale: 1.6 },
  // The Meta artwork covers the Facebook + Instagram family; reusing
  // it here for Facebook Lead Forms keeps the brand recognisable
  // without needing a separate "Facebook Lead Forms" PNG.
  "facebook-lead-forms": { src: "/assets/meta.png" },
  zapier: { src: "/assets/zappier.png" },
};

/**
 * Inline brand marks for integrations without (or better than) a PNG.
 * Rendered on the tile's white background, so multicolour marks read
 * true to brand. Takes precedence over ASSET_BY_ID.
 */
const SVG_BY_ID: Record<string, ReactElement> = {
  // QA 29-09 §3.2 — a calendar mark for the onboarding row, where the
  // connection is presented as the user's calendar specifically.
  "google-calendar-app": (
    <svg viewBox="0 0 48 48" className="h-[62%] w-[62%]" aria-hidden="true">
      <rect x="6" y="6" width="36" height="36" rx="5" fill="#FFFFFF" stroke="#4285F4" strokeWidth="3" />
      <path d="M6 15h36" stroke="#4285F4" strokeWidth="3" />
      <rect x="6" y="6" width="36" height="9" rx="5" fill="#4285F4" />
      <path d="M33 42h4a5 5 0 0 0 5-5v-4z" fill="#34A853" />
      <text x="24" y="35" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontSize="15" fontWeight="700" fill="#4285F4">31</text>
    </svg>
  ),
  // Google — the canonical 4-colour "G" (one Google connection powers
  // both Calendar sync and Gmail email).
  "google-calendar": (
    <svg viewBox="0 0 48 48" className="h-[60%] w-[60%]" aria-hidden="true">
      <path
        fill="#FFC107"
        d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"
      />
      <path
        fill="#FF3D00"
        d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238C29.211 35.091 26.715 36 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.611 20.083H42V20H24v8h11.303c-.792 2.237-2.231 4.166-4.087 5.571l6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"
      />
    </svg>
  ),
  // WhatsApp — green chat bubble + white handset.
  "whatsapp-waha": (
    <svg viewBox="0 0 24 24" className="h-[64%] w-[64%]" aria-hidden="true">
      <path
        fill="#25D366"
        d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38a9.9 9.9 0 0 0 4.79 1.22h.01c5.46 0 9.9-4.45 9.9-9.91C21.95 6.45 17.5 2 12.04 2z"
      />
      <path
        fill="#fff"
        d="M16.57 13.99c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.25-.64.81-.79.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.13-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.4-.42-.56-.43-.14 0-.31-.01-.47-.01-.17 0-.43.06-.66.31-.23.25-.86.85-.86 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.68-1.18.21-.58.21-1.07.14-1.18-.06-.11-.22-.17-.47-.29z"
      />
    </svg>
  ),
  // Landing-page webhooks — a lead funnel.
  "lead-webhooks": (
    <svg
      viewBox="0 0 24 24"
      className="h-[58%] w-[58%]"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M3 4.5h18l-7.2 8.4V20l-3.6-1.8v-5.3L3 4.5z"
        fill="#EEF2FF"
        stroke="#4F46E5"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  ),
};

export function BrandIcon({
  id,
  fallback,
}: {
  id: string;
  fallback?: string;
}) {
  // Prefer a dedicated inline brand mark when we have one — crisp at any
  // size and true to brand colour on the white tile.
  const svg = SVG_BY_ID[id];
  if (svg) {
    return <span className="grid h-full w-full place-items-center">{svg}</span>;
  }
  // Otherwise prefer the PNG asset if we shipped one. The PNG fills the entire
  // circular tile (`h-full w-full`) with `object-cover` so it reads
  // like an avatar — flush to the edge, no inner padding. The
  // surrounding span's `iconBg` becomes invisible behind the image.
  // `scale` (if set) zooms past the asset's transparent padding so the
  // visible brand mark fills the tile instead of sitting small inside.
  const asset = ASSET_BY_ID[id];
  if (asset) {
    return (
      <span className="grid h-full w-full place-items-center overflow-hidden rounded-full">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={asset.src}
          alt=""
          className="h-full w-full object-cover"
          style={
            asset.scale ? { transform: `scale(${asset.scale})` } : undefined
          }
        />
      </span>
    );
  }
  // Fallback: render the single character from the catalog if no
  // dedicated brand mark is defined yet.
  return (
    <span className="text-[20px] font-bold text-white">
      {fallback ?? "•"}
    </span>
  );
}

