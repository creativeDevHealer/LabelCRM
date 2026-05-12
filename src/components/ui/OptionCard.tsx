"use client";

import * as React from "react";
import { CheckIcon } from "../icons";

export type OptionCardData = {
  value: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
};

type RadioProps = {
  type: "radio";
  options: OptionCardData[];
  value: string | null;
  onChange: (value: string) => void;
};

type CheckboxProps = {
  type: "checkbox";
  options: OptionCardData[];
  value: string[];
  onChange: (value: string[]) => void;
};

type Props = (RadioProps | CheckboxProps) & {
  /** "stack" = vertical list, "grid" = 2-col grid. */
  layout?: "stack" | "grid";
};

/**
 * Card-style choice list. Card layout in RTL (right→left):
 *
 *   [text title + description] [icon] [selection indicator]
 *
 * - `icon` is optional; when provided its background colour reflects
 *   the selection state.
 * - The selection indicator is a small circle at the END (left in
 *   RTL): hollow for unselected, filled purple for selected (radio
 *   shows a dot, checkbox shows a check).
 */
export function OptionCardGroup(props: Props) {
  const isSelected = (v: string) =>
    props.type === "radio" ? props.value === v : props.value.includes(v);

  const toggle = (v: string) => {
    if (props.type === "radio") {
      props.onChange(v);
    } else {
      const next = props.value.includes(v)
        ? props.value.filter((x) => x !== v)
        : [...props.value, v];
      props.onChange(next);
    }
  };

  const layout =
    props.layout ?? (props.type === "radio" ? "stack" : "grid");

  return (
    <div
      role={props.type === "radio" ? "radiogroup" : "group"}
      dir="rtl"
      className={
        layout === "stack" ? "flex flex-col gap-2" : "grid grid-cols-2 gap-2"
      }
    >
      {props.options.map((opt) => {
        const selected = isSelected(opt.value);
        return (
          <button
            key={opt.value}
            type="button"
            role={props.type === "radio" ? "radio" : "checkbox"}
            aria-checked={selected}
            onClick={() => toggle(opt.value)}
            className={[
              "flex w-full items-center justify-between gap-3 rounded-xl border bg-white px-4 py-3 text-right transition-all",
              selected
                ? "border-[var(--color-primary)] shadow-[0_1px_3px_rgba(124,108,240,0.08)]"
                : "border-[var(--color-border)] hover:bg-[var(--color-bg-soft)]",
            ].join(" ")}
          >
            {/* Icon + text grouped together on the RIGHT (start in RTL).
                Within the group: icon first → rightmost, text to its left. */}
            <span className="flex items-center gap-3">
              {opt.icon && (
                <span
                  className={[
                    "grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors",
                    selected
                      ? "bg-[var(--color-primary-bg)] text-[var(--color-primary-strong)]"
                      : "bg-[var(--color-bg-soft)] text-[var(--color-fg)]",
                  ].join(" ")}
                >
                  {opt.icon}
                </span>
              )}

              <span className="flex flex-col items-start gap-0.5">
                <span className="text-[15px] font-medium text-[var(--color-fg)]">
                  {opt.label}
                </span>
                {opt.description && (
                  <span className="text-[13px] text-[var(--color-fg-muted)]">
                    {opt.description}
                  </span>
                )}
              </span>
            </span>

            {/* Selection indicator — on the LEFT (end in RTL).
                Radio: outer purple ring + smaller purple dot (white bg).
                Checkbox: solid purple fill + white check. */}
            <span
              className={[
                "grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 transition-colors",
                selected
                  ? "border-[var(--color-primary)] bg-[var(--color-primary)]"
                  : "border-[var(--color-border)] bg-white",
              ].join(" ")}
            >
              {selected &&
                (props.type === "radio" ? (
                  <span className="h-2 w-2 rounded-full bg-white" />
                ) : (
                  <CheckIcon
                    size={12}
                    className="text-white"
                    strokeWidth={3}
                  />
                ))}
            </span>
          </button>
        );
      })}
    </div>
  );
}
