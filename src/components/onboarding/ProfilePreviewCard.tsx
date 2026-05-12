/* eslint-disable @next/next/no-img-element */

type Props = {
  fullName: string;
  company: string;
  occupationLabel: string | null;
};

/**
 * Preview card for the onboarding left panel.
 *
 * Renders the design's static `onboarding-step1-layout.png` (1297×1241,
 * containing the card chrome, labels, skeleton lines, and avatar) as the
 * visual base. Typed values are layered on top of the three input rects
 * via percentage-positioned overlays — empty fields just expose the
 * layout's own empty placeholders.
 *
 * Coordinates below are the rect positions inside the PNG. They scale
 * proportionally regardless of how the parent sizes the image.
 */

const LAYOUT_W = 1297;
const LAYOUT_H = 1241;

const FIELDS = [
  { key: "full-name", x: 0, y: 375, w: 585, h: 75, padStart: 0 },
  { key: "company", x: 0, y: 526, w: 585, h: 75, padStart: 0 },
  // Occupation has a briefcase icon at the START (right in RTL) — reserve
  // room on that side so long values don't overlap the icon.
  { key: "occupation", x: 0, y: 670, w: 585, h: 75, padStart: 18 },
];

export function ProfilePreviewCard({
  fullName,
  company,
  occupationLabel,
}: Props) {
  const values = [fullName, company, occupationLabel ?? ""];

  return (
    <div className="relative w-full">
      <img
        src="/assets/onboarding-step1-layout.png"
        alt=""
        className="pointer-events-none block h-auto w-full select-none"
      />

      {FIELDS.map((field, i) => {
        const value = values[i].trim();
        if (!value) return null;
        return (
          <div
            key={field.key}
            className="pointer-events-none absolute flex items-center overflow-hidden"
            style={{
              left: `${(field.x / LAYOUT_W) * 100}%`,
              top: `${(field.y / LAYOUT_H) * 100}%`,
              width: `${(field.w / LAYOUT_W) * 100}%`,
              height: `${(field.h / LAYOUT_H) * 100}%`,
              paddingInlineStart: `${20 + field.padStart}px`,
              paddingInlineEnd: "20px",
              direction: "rtl",
              justifyContent: "flex-start",
            }}
          >
            <span
              className="overflow-hidden whitespace-nowrap text-[15px] font-medium leading-none text-[var(--color-fg)]"
              style={{ textOverflow: "ellipsis" }}
            >
              {value}
            </span>
          </div>
        );
      })}
    </div>
  );
}
