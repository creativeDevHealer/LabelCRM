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
type AssetSpec = { src: string; scale?: number };

const ASSET_BY_ID: Record<string, AssetSpec> = {
  make: { src: "/assets/make.png" },
  morning: { src: "/assets/morning.png" },
  icount: { src: "/assets/icount.png" },
  voicenter: { src: "/assets/voicecenter.png", scale: 1.6 },
  "google-calendar": { src: "/assets/calendar.png" },
  // The Meta artwork covers the Facebook + Instagram family; reusing
  // it here for Facebook Lead Forms keeps the brand recognisable
  // without needing a separate "Facebook Lead Forms" PNG.
  "facebook-lead-forms": { src: "/assets/meta.png" },
  "whatsapp-business": { src: "/assets/whatsapp.png" },
  zapier: { src: "/assets/zappier.png" },
};

export function BrandIcon({
  id,
  fallback,
}: {
  id: string;
  fallback?: string;
}) {
  // Prefer the PNG asset if we shipped one. The PNG fills the entire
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

