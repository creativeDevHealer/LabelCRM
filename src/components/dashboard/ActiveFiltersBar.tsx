"use client";

import * as React from "react";
import {
  countConditions,
  valueShape,
  type FilterCondition,
  type FilterGroup,
  type FilterNode,
  type FilterTree,
  type FilterValue,
} from "@/lib/dashboard-utils";

/**
 * Active-filters chip strip — appears below the toolbar when the filter
 * tree has at least one condition. Walks the tree depth-first and renders
 * one chip per leaf condition; AND/OR pills appear between siblings of
 * the same group. Nested groups are shown wrapped in subtle "( … )"
 * brackets so the precedence stays visible.
 *
 * Generic over the column union (Contacts/Tasks/Documents all use different
 * unions). `labelOf` resolves the column key into its display label —
 * caller already has this lookup for the panel select.
 */
export function ActiveFiltersBar<C extends string>({
  tree,
  labelOf,
  onRemove,
  onClear,
  onSave,
  onSaveAs,
  saveDisabled = false,
  saveTitle,
}: {
  tree: FilterTree<C>;
  labelOf: (key: C) => string;
  onRemove: (id: string) => void;
  onClear: () => void;
  onSave?: () => void;
  onSaveAs?: () => void;
  saveDisabled?: boolean;
  saveTitle?: string;
}) {
  if (countConditions(tree) === 0) return null;
  return (
    // Wraps on narrow screens: the chip strip keeps the rest of the first
    // line (and scrolls sideways), the save / clear actions drop below it.
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/50 px-4 py-3 sm:px-8">
      <span className="shrink-0 text-[13px] font-medium text-[var(--color-fg-muted)]">
        סינונים פעילים:
      </span>
      <div className="scrollbar-modern -my-1 flex min-w-0 flex-1 basis-60 items-center gap-2.5 overflow-x-auto py-2">
        <GroupChips
          group={tree}
          isRoot
          labelOf={labelOf}
          onRemove={onRemove}
        />
      </div>

      {onSave && (
        <button
          type="button"
          onClick={onSave}
          disabled={saveDisabled}
          title={saveTitle}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-[12px] border border-[var(--color-primary)] bg-[var(--color-primary)] px-3.5 py-1.5 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <span>שמור פילוח</span>
          <SaveGlyph />
        </button>
      )}
      {onSaveAs && (
        <button
          type="button"
          onClick={onSaveAs}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-[12px] border border-dashed border-[var(--color-primary)] bg-white px-3.5 py-1.5 text-[13px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-primary-bg)]"
        >
          <span>שמור כפילוח חדש</span>
          <PlusGlyph />
        </button>
      )}
      <button
        type="button"
        onClick={onClear}
        className="shrink-0 text-[13px] font-medium text-[var(--color-primary-strong)] hover:underline"
      >
        נקה הכל
      </button>
    </div>
  );
}

function GroupChips<C extends string>({
  group,
  isRoot,
  labelOf,
  onRemove,
}: {
  group: FilterGroup<C>;
  isRoot?: boolean;
  labelOf: (key: C) => string;
  onRemove: (id: string) => void;
}) {
  if (group.children.length === 0) return null;
  return (
    <>
      {!isRoot && (
        <span className="shrink-0 text-[16px] font-bold text-[var(--color-fg-muted)]">
          (
        </span>
      )}
      {group.children.map((child, idx) => (
        <React.Fragment key={child.id}>
          {idx > 0 && (
            <span className="shrink-0 rounded-full bg-[var(--color-bg-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--color-fg-muted)]">
              {group.logic === "AND" ? "וגם" : "או"}
            </span>
          )}
          <NodeChip
            node={child}
            labelOf={labelOf}
            onRemove={onRemove}
          />
        </React.Fragment>
      ))}
      {!isRoot && (
        <span className="shrink-0 text-[16px] font-bold text-[var(--color-fg-muted)]">
          )
        </span>
      )}
    </>
  );
}

function NodeChip<C extends string>({
  node,
  labelOf,
  onRemove,
}: {
  node: FilterNode<C>;
  labelOf: (key: C) => string;
  onRemove: (id: string) => void;
}) {
  if (node.kind === "group") {
    return <GroupChips group={node} labelOf={labelOf} onRemove={onRemove} />;
  }
  return (
    <ConditionChip
      condition={node}
      labelOf={labelOf}
      onRemove={() => onRemove(node.id)}
    />
  );
}

function ConditionChip<C extends string>({
  condition,
  labelOf,
  onRemove,
}: {
  condition: FilterCondition<C>;
  labelOf: (key: C) => string;
  onRemove: () => void;
}) {
  const shape = valueShape(condition.op);
  return (
    <span className="flex shrink-0 items-stretch overflow-hidden rounded-[12px] bg-white text-[13px] shadow-[0px_1px_3px_rgba(0,0,0,0.1),0px_1px_2px_-1px_rgba(0,0,0,0.1)]">
      <span className="flex items-center bg-[#EBEEF3] px-4 py-2 font-bold text-[var(--color-fg-muted)]">
        {labelOf(condition.column)}
      </span>
      <span className="flex items-center gap-1 px-3">
        <span className="font-bold text-[var(--color-fg)]">{condition.op}</span>
        {shape !== "none" && (
          <span className="font-bold text-[var(--color-primary-strong)]">
            {renderValueLabel(condition.value)}
          </span>
        )}
      </span>
      <button
        type="button"
        onClick={onRemove}
        aria-label="הסר סינון"
        className="flex items-center pl-3 pr-1 text-[var(--color-fg-subtle)] transition-colors hover:text-[var(--color-fg)]"
      >
        <XGlyph />
      </button>
    </span>
  );
}

function renderValueLabel(value: FilterValue): string {
  switch (value.kind) {
    case "none":
      return "";
    case "single":
      return `"${value.v || "..."}"`;
    case "range":
      return `${value.from || "?"} → ${value.to || "?"}`;
    case "many":
      return value.v.length > 0 ? value.v.join(", ") : "—";
  }
}

function XGlyph() {
  return (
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
  );
}

function SaveGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
      <path d="M17 21v-8H7v8M7 3v5h8" />
    </svg>
  );
}

function PlusGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
