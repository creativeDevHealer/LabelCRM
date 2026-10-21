"use client";

import * as React from "react";
import {
  OPS_BY_TYPE,
  defaultOpForType,
  defaultValueForOp,
  valueShape,
  type FilterColumnDef,
  type FilterCondition,
  type FilterGroup,
  type FilterLogic,
  type FilterNode,
  type FilterOp,
  type FilterTree,
  type FilterValue,
} from "@/lib/dashboard-utils";
import {
  AdvancedFiltersInlineContext,
  PanelHeader,
} from "@/components/dashboard/Toolbar";
import { Dropdown } from "@/components/ui/Dropdown";
import { DatePickerField } from "@/components/ui/DatePickerField";

/**
 * Recursive, type-aware filter editor.
 *
 * Each leaf condition resolves its operator catalog from the column's
 * declared `type` (text / number / date / dropdown / user). The value
 * editor is picked from the operator's value shape:
 *   - none   : no input rendered
 *   - single : text / number / date / select depending on column type
 *   - range  : two inputs side-by-side
 *   - multi  : tag input (comma-separated) for "אחד מהערכים" / "אף אחד מהערכים"
 *
 * Groups can be nested arbitrarily. The root group's logic (AND / OR) is
 * also user-editable so a tree can start in either mode without forcing
 * a sub-group wrapper.
 */
export function FilterChainPanel<C extends string>({
  tree,
  columnDefs,
  currentUserName = "",
  teamMembers = [],
  onAddCondition,
  onAddGroup,
  onUpdateCondition,
  onUpdateGroupLogic,
  onRemoveNode,
  onClear,
}: {
  tree: FilterTree<C>;
  columnDefs: FilterColumnDef<C>[];
  /** Used to populate the "User" type value picker. */
  currentUserName?: string;
  teamMembers?: string[];
  onAddCondition: (groupId: string, column: C) => void;
  onAddGroup: (groupId: string) => void;
  onUpdateCondition: (
    conditionId: string,
    patch: Partial<FilterCondition<C>>,
  ) => void;
  onUpdateGroupLogic: (groupId: string, logic: FilterLogic) => void;
  onRemoveNode: (nodeId: string) => void;
  onClear: () => void;
}) {
  // Inline under the toolbar ("סינונים מתקדמים", Spec 8 §6) the area spans
  // the page, so it caps lower to keep the table in view.
  const inline = React.useContext(AdvancedFiltersInlineContext);
  return (
    <>
      <PanelHeader title="סינון נתונים" action="נקה הכל" onAction={onClear} />
      <div
        className={
          inline
            ? "flex max-h-[45vh] flex-col gap-3 overflow-y-auto p-3 sm:p-4"
            : "flex max-h-[60vh] flex-col gap-3 overflow-y-auto p-3"
        }
      >
        <GroupEditor
          group={tree}
          depth={0}
          isRoot
          columnDefs={columnDefs}
          currentUserName={currentUserName}
          teamMembers={teamMembers}
          onAddCondition={onAddCondition}
          onAddGroup={onAddGroup}
          onUpdateCondition={onUpdateCondition}
          onUpdateGroupLogic={onUpdateGroupLogic}
          onRemoveNode={onRemoveNode}
        />
      </div>
    </>
  );
}

function GroupEditor<C extends string>({
  group,
  depth,
  isRoot,
  columnDefs,
  currentUserName,
  teamMembers,
  onAddCondition,
  onAddGroup,
  onUpdateCondition,
  onUpdateGroupLogic,
  onRemoveNode,
}: {
  group: FilterGroup<C>;
  depth: number;
  isRoot?: boolean;
  columnDefs: FilterColumnDef<C>[];
  currentUserName: string;
  teamMembers: string[];
  onAddCondition: (groupId: string, column: C) => void;
  onAddGroup: (groupId: string) => void;
  onUpdateCondition: (
    conditionId: string,
    patch: Partial<FilterCondition<C>>,
  ) => void;
  onUpdateGroupLogic: (groupId: string, logic: FilterLogic) => void;
  onRemoveNode: (nodeId: string) => void;
}) {
  return (
    <div
      className={[
        "flex flex-col gap-3",
        isRoot
          ? ""
          : "rounded-xl border border-dashed border-[var(--color-border)] bg-white p-3",
      ].join(" ")}
      style={{ marginInlineStart: isRoot ? 0 : 0 }}
    >
      {!isRoot && (
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-[var(--color-fg-muted)]">
            קבוצה
          </span>
          <button
            type="button"
            onClick={() => onRemoveNode(group.id)}
            aria-label="הסר קבוצה"
            className="grid h-5 w-5 place-items-center rounded-full text-[#FF2056] transition-colors hover:bg-[#FF2056]/10"
          >
            <XGlyph />
          </button>
        </div>
      )}

      {group.children.length === 0 && (
        <p className="px-1 py-1 text-center text-[12px] text-[var(--color-fg-muted)]">
          אין תנאי סינון פעיל
        </p>
      )}

      {group.children.map((child, idx) => (
        <React.Fragment key={child.id}>
          {idx > 0 && (
            <LogicToggle
              value={group.logic}
              onChange={(l) => onUpdateGroupLogic(group.id, l)}
            />
          )}
          {child.kind === "condition" ? (
            <ConditionEditor
              condition={child}
              columnDefs={columnDefs}
              currentUserName={currentUserName}
              teamMembers={teamMembers}
              onChange={(patch) => onUpdateCondition(child.id, patch)}
              onRemove={() => onRemoveNode(child.id)}
            />
          ) : (
            <GroupEditor
              group={child}
              depth={depth + 1}
              columnDefs={columnDefs}
              currentUserName={currentUserName}
              teamMembers={teamMembers}
              onAddCondition={onAddCondition}
              onAddGroup={onAddGroup}
              onUpdateCondition={onUpdateCondition}
              onUpdateGroupLogic={onUpdateGroupLogic}
              onRemoveNode={onRemoveNode}
            />
          )}
        </React.Fragment>
      ))}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() =>
            onAddCondition(group.id, columnDefs[0]?.value as C)
          }
          className="h-9 flex-1 rounded-lg border border-dashed border-[var(--color-border)] text-[12.5px] font-medium text-[var(--color-fg-muted)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary-strong)]"
        >
          + תנאי
        </button>
        {depth < 4 && (
          <button
            type="button"
            onClick={() => onAddGroup(group.id)}
            className="h-9 flex-1 rounded-lg border border-dashed border-[var(--color-border)] text-[12.5px] font-medium text-[var(--color-fg-muted)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary-strong)]"
          >
            + קבוצה
          </button>
        )}
      </div>
    </div>
  );
}

function LogicToggle({
  value,
  onChange,
}: {
  value: FilterLogic;
  onChange: (l: FilterLogic) => void;
}) {
  return (
    <div className="flex justify-center">
      <div className="inline-flex rounded-full bg-[var(--color-bg-soft)] p-0.5">
        {(["AND", "OR"] as FilterLogic[]).map((l) => (
          <button
            key={l}
            type="button"
            onClick={() => onChange(l)}
            className={[
              "rounded-full px-3 py-1 text-[11px] font-bold transition-colors",
              value === l
                ? "bg-white text-[var(--color-primary-strong)] shadow-[0_1px_2px_rgba(15,17,21,0.08)]"
                : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
            ].join(" ")}
          >
            {l === "AND" ? "וגם" : "או"}
          </button>
        ))}
      </div>
    </div>
  );
}

function ConditionEditor<C extends string>({
  condition,
  columnDefs,
  currentUserName,
  teamMembers,
  onChange,
  onRemove,
}: {
  condition: FilterCondition<C>;
  columnDefs: FilterColumnDef<C>[];
  currentUserName: string;
  teamMembers: string[];
  onChange: (patch: Partial<FilterCondition<C>>) => void;
  onRemove: () => void;
}) {
  const inline = React.useContext(AdvancedFiltersInlineContext);
  const colDef = columnDefs.find((c) => c.value === condition.column);
  const colType = colDef?.type ?? condition.type;
  const ops = OPS_BY_TYPE[colType];

  // Column change resets the value; the operator survives only when the NEW
  // column's type offers it. (QA BUG-002 — this used to test the OLD
  // column's catalog, so text → "סוג איש קשר" kept "מכיל" on a dropdown
  // column, which the evaluator matched against nothing: the table emptied
  // the moment the column was picked.)
  const handleColumn = (nextCol: C) => {
    const def = columnDefs.find((c) => c.value === nextCol);
    if (!def) return;
    const nextOps = OPS_BY_TYPE[def.type];
    const nextOp = nextOps.includes(condition.op)
      ? condition.op
      : defaultOpForType(def.type);
    onChange({
      column: nextCol,
      type: def.type,
      op: nextOp,
      value: defaultValueForOp(nextOp),
    });
  };

  const handleOp = (nextOp: FilterOp) => {
    // Keep the value across ops with the same shape so users don't lose
    // text they've typed when flipping between "contains" / "equals".
    const sameShape = valueShape(condition.op) === valueShape(nextOp);
    onChange({
      // Re-sync the cached type too, so a condition saved with a stale type
      // heals as soon as it is edited.
      type: colType,
      op: nextOp,
      value: sameShape ? condition.value : defaultValueForOp(nextOp),
    });
  };

  return (
    <div className="rounded-xl border border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/40 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[12px] font-semibold text-[var(--color-fg-muted)]">
          תנאי
        </span>
        <button
          type="button"
          onClick={onRemove}
          aria-label="הסר תנאי"
          className="grid h-5 w-5 place-items-center rounded-full text-[#FF2056] transition-colors hover:bg-[#FF2056]/10"
        >
          <XGlyph />
        </button>
      </div>
      {/* Inline (full-width) the column / operator / value pickers share a
          row from `sm` up; in a popover they stack. */}
      <div
        className={
          inline ? "grid gap-2 sm:grid-cols-3" : "flex flex-col gap-2"
        }
      >
        <Dropdown
          value={condition.column}
          onChange={(v) => handleColumn(v as C)}
          options={columnDefs.map((c) => ({
            value: c.value,
            label: c.label,
          }))}
          size="sm"
          ariaLabel="עמודה"
          className="!bg-white"
        />
        <Dropdown
          // An operator the column's type doesn't offer (an older saved
          // view) shows as unpicked; the evaluator ignores that condition.
          value={ops.includes(condition.op) ? condition.op : ""}
          onChange={(v) => handleOp(v as FilterOp)}
          options={ops.map((o) => ({ value: o, label: o }))}
          placeholder="בחר אופרטור"
          size="sm"
          ariaLabel="אופרטור"
          className="!bg-white"
        />
        <ValueEditor
          op={condition.op}
          type={colType}
          value={condition.value}
          onChange={(v) => onChange({ value: v })}
          colDef={colDef}
          currentUserName={currentUserName}
          teamMembers={teamMembers}
        />
      </div>
    </div>
  );
}

function ValueEditor<C extends string>({
  op,
  type,
  value,
  onChange,
  colDef,
  currentUserName,
  teamMembers,
}: {
  op: FilterOp;
  type: "text" | "number" | "date" | "dropdown" | "user";
  value: FilterValue;
  onChange: (v: FilterValue) => void;
  colDef: FilterColumnDef<C> | undefined;
  currentUserName: string;
  teamMembers: string[];
}) {
  const shape = valueShape(op);
  if (shape === "none") {
    return null;
  }

  const inputCls =
    "h-9 w-full rounded-lg border border-[var(--color-border-soft)] bg-white px-3 text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]";

  if (shape === "range") {
    const cur = value.kind === "range" ? value : { from: "", to: "" };
    const isDate = type === "date";
    return (
      <div className="grid grid-cols-2 gap-2">
        <input
          type={isDate ? "date" : "number"}
          value={cur.from}
          onChange={(e) =>
            onChange({ kind: "range", from: e.target.value, to: cur.to })
          }
          placeholder="מ-"
          className={inputCls}
        />
        <input
          type={isDate ? "date" : "number"}
          value={cur.to}
          onChange={(e) =>
            onChange({ kind: "range", from: cur.from, to: e.target.value })
          }
          placeholder="עד"
          className={inputCls}
        />
      </div>
    );
  }

  if (shape === "multi") {
    // Multi-select: dropdown / user types render a chip picker. Free-text
    // columns get a comma-separated input.
    const list = value.kind === "many" ? value.v : [];
    const options =
      type === "user"
        ? (currentUserName
            ? [currentUserName, ...teamMembers.filter((m) => m !== currentUserName)]
            : teamMembers
          ).map((m) => ({ value: m, label: m }))
        : (colDef?.options ?? []);
    if (options.length > 0) {
      return (
        <ChipMultiPicker
          options={options}
          value={list}
          onChange={(next) => onChange({ kind: "many", v: next })}
        />
      );
    }
    return (
      <input
        value={list.join(", ")}
        onChange={(e) =>
          onChange({
            kind: "many",
            v: e.target.value
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
          })
        }
        placeholder="ערכים מופרדים בפסיק"
        className={inputCls}
      />
    );
  }

  // shape === "single"
  const single = value.kind === "single" ? value.v : "";

  if (type === "date") {
    return (
      <DatePickerField
        value={single || null}
        onChange={(iso) => onChange({ kind: "single", v: iso ?? "" })}
        placeholder="בחר תאריך"
      />
    );
  }
  if (type === "number") {
    return (
      <input
        type="number"
        value={single}
        onChange={(e) => onChange({ kind: "single", v: e.target.value })}
        placeholder="0"
        className={inputCls}
      />
    );
  }
  if (type === "dropdown" || type === "user") {
    const options =
      type === "user"
        ? (currentUserName
            ? [currentUserName, ...teamMembers.filter((m) => m !== currentUserName)]
            : teamMembers
          ).map((m) => ({ value: m, label: m }))
        : (colDef?.options ?? []);
    return (
      <Dropdown
        value={single}
        onChange={(v) => onChange({ kind: "single", v })}
        options={options}
        placeholder="בחר ערך"
        size="sm"
        ariaLabel="ערך"
        className="!bg-white"
      />
    );
  }
  return (
    <input
      value={single}
      onChange={(e) => onChange({ kind: "single", v: e.target.value })}
      placeholder="ערך לסינון..."
      className={inputCls}
    />
  );
}

function ChipMultiPicker({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const toggle = (v: string) => {
    if (value.includes(v)) onChange(value.filter((x) => x !== v));
    else onChange([...value, v]);
  };
  return (
    <div className="flex flex-wrap gap-1.5 rounded-lg border border-[var(--color-border-soft)] bg-white p-2">
      {options.map((o) => {
        const active = value.includes(o.value);
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => toggle(o.value)}
            className={[
              "rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors",
              active
                ? "bg-[var(--color-fg)] text-white"
                : "bg-[var(--color-bg-soft)] text-[var(--color-fg)] hover:bg-[var(--color-border-soft)]",
            ].join(" ")}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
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

// `FilterNode` re-export keeps callers that only need to type their props
// from chasing an extra import.
export type { FilterNode };
