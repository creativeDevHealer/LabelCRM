"use client";

type Option = { value: string; label: string };

type Props = {
  options: Option[];
  value: string | null;
  onChange: (value: string) => void;
};

/**
 * Pill-shaped segmented control. The selected option gets a white background
 * with subtle shadow + colored text; unselected options stay flat.
 */
export function SegmentedButtons({ options, value, onChange }: Props) {
  return (
    <div
      role="radiogroup"
      dir="rtl"
      className="flex h-[52px] gap-1 rounded-xl bg-[var(--color-bg-soft)] p-1"
    >
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(opt.value)}
            className={[
              "flex-1 rounded-xl text-[14px] font-medium transition-colors",
              selected
                ? "bg-white text-[var(--color-primary-strong)] shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
                : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
            ].join(" ")}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
