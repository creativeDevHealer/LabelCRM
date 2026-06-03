"use client";

import * as React from "react";
import { PanelHeader, PanelItem } from "@/components/dashboard/Toolbar";

/**
 * Shared SortPanel / GroupPanel — drop-in bodies for the sort and group
 * `ToolbarPopover` instances. Each takes a list of selectable columns plus
 * the current value/toggle callback; the shared `PanelHeader` and
 * `PanelItem` chrome makes the styling identical across views.
 */
export function SortPanel({
  columns,
  value,
  onChange,
  onClose,
}: {
  columns: { key: string; label: string }[];
  /** `null` means "no sort selected". */
  value: string | null;
  /** Called with the new key (or `null` to clear when the active item is
   *  re-clicked). Caller is responsible for tracking ascending/descending. */
  onChange: (next: string | null) => void;
  /** Closes the surrounding popover. Sort selection commits immediately. */
  onClose: () => void;
}) {
  return (
    <>
      <PanelHeader title="בחר עמודה למיון" />
      <div className="py-1.5">
        {columns.map((col) => (
          <PanelItem
            key={col.key}
            active={value === col.key}
            onClick={() => {
              onChange(value === col.key ? null : col.key);
              onClose();
            }}
          >
            {col.label}
          </PanelItem>
        ))}
      </div>
    </>
  );
}

export function GroupPanel({
  options,
  value,
  onChange,
  onClose,
  title = "קבץ לפי",
  clearLabel = "נקה קיבוץ",
}: {
  options: { key: string; label: string }[];
  value: string | null;
  onChange: (next: string | null) => void;
  onClose: () => void;
  /** Overridable panel header — Tasks/Documents use "קבץ לפי", Pipelines
   *  may want different copy. */
  title?: string;
  /** Label for the right-side header action shown when a value is set. */
  clearLabel?: string;
}) {
  return (
    <>
      <PanelHeader
        title={title}
        action={value ? clearLabel : undefined}
        onAction={
          value
            ? () => {
                onChange(null);
                onClose();
              }
            : undefined
        }
      />
      <div className="py-1.5">
        {options.map((opt) => (
          <PanelItem
            key={opt.key}
            active={value === opt.key}
            onClick={() => {
              onChange(value === opt.key ? null : opt.key);
              onClose();
            }}
          >
            {opt.label}
          </PanelItem>
        ))}
      </div>
    </>
  );
}
