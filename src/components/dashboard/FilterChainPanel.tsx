"use client";

import * as React from "react";
import {
  FILTER_OPERATORS,
  type FilterConditionBase,
  type FilterLogic,
  type FilterOp,
} from "@/lib/dashboard-utils";
import { PanelHeader, PanelSelect } from "@/components/dashboard/Toolbar";

/**
 * Shared multi-condition filter panel. Drops in as the body of a
 * `ToolbarPopover` (panel header is included). Each view brings its own
 * column-key union via the generic parameter `C` and a flat `columnOptions`
 * list — built-in columns + custom-field columns are pre-merged by the
 * caller so the panel doesn't need to know about either category.
 *
 * Behavior matches the previous in-file copies in ContactsView / TasksView /
 * DocumentsView byte-for-byte: AND/OR pill between conditions (AND binds
 * tighter when evaluated), "מכיל / שווה ל / מתחיל ב / לא ריק" operators, and
 * a `+ הוסף תנאי חדש` button at the bottom.
 */
export function FilterChainPanel<C extends string>({
  filters,
  columnOptions,
  onAdd,
  onUpdate,
  onRemove,
  onClear,
}: {
  filters: FilterConditionBase<C>[];
  columnOptions: { value: string; label: string }[];
  onAdd: () => void;
  onUpdate: (id: string, patch: Partial<FilterConditionBase<C>>) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
}) {
  return (
    <>
      <PanelHeader title="סינון נתונים" action="נקה הכל" onAction={onClear} />
      <div className="flex flex-col gap-3 p-3">
        {filters.length === 0 && (
          <p className="px-1 py-2 text-center text-[13px] text-[var(--color-fg-muted)]">
            אין תנאי סינון פעיל
          </p>
        )}
        {filters.map((f, idx) => (
          <React.Fragment key={f.id}>
            {idx > 0 && (
              <div className="flex justify-center">
                <div className="inline-flex rounded-full bg-[var(--color-bg-soft)] p-0.5">
                  {(["AND", "OR"] as FilterLogic[]).map((l) => (
                    <button
                      key={l}
                      type="button"
                      onClick={() => onUpdate(f.id, { logic: l })}
                      className={[
                        "rounded-full px-3 py-1 text-[11px] font-bold transition-colors",
                        f.logic === l
                          ? "bg-white text-[var(--color-primary-strong)] shadow-[0_1px_2px_rgba(15,17,21,0.08)]"
                          : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
                      ].join(" ")}
                    >
                      {l === "AND" ? "וגם" : "או"}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="rounded-xl border border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/40 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[12px] font-semibold text-[var(--color-fg-muted)]">
                  תנאי {idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => onRemove(f.id)}
                  aria-label="הסר תנאי"
                  className="grid h-5 w-5 place-items-center rounded-full text-[#FF2056] transition-colors hover:bg-[#FF2056]/10"
                >
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>
              <div className="flex flex-col gap-2">
                <PanelSelect
                  value={f.column}
                  onChange={(v) => onUpdate(f.id, { column: v as C })}
                  options={columnOptions}
                />
                <PanelSelect
                  value={f.op}
                  onChange={(v) => onUpdate(f.id, { op: v as FilterOp })}
                  options={FILTER_OPERATORS.map((o) => ({
                    value: o,
                    label: o,
                  }))}
                />
                <input
                  value={f.value ?? ""}
                  onChange={(e) =>
                    onUpdate(f.id, { value: e.target.value })
                  }
                  placeholder="ערך לסינון..."
                  disabled={f.op === "לא ריק"}
                  className="h-9 rounded-lg border border-[var(--color-border-soft)] bg-white px-3 text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)] disabled:opacity-50"
                />
              </div>
            </div>
          </React.Fragment>
        ))}
        <button
          type="button"
          onClick={onAdd}
          className="h-10 rounded-xl border border-dashed border-[var(--color-border)] text-[13px] font-medium text-[var(--color-fg-muted)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary-strong)]"
        >
          + הוסף תנאי חדש
        </button>
      </div>
    </>
  );
}
