"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import {
  DndContext,
  closestCenter,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  arrayMove,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { XIcon } from "@/components/icons";
import {
  type Pipeline,
  type PipelineStage,
  type PipelineStageType,
  type PipelineStatus,
  STAGE_TYPES,
  STAGE_TYPE_ORDER,
  STATUS_COLOR_PALETTE,
} from "@/lib/db/pipeline-types";

type Props = {
  pipeline: Pipeline;
  onClose: () => void;
  onSave: (patch: {
    name?: string;
    description?: string;
    stages?: PipelineStage[];
    statuses?: PipelineStatus[];
  }) => void | Promise<void>;
  onDuplicate: () => void;
  onDelete: () => void;
};

type Section = "general" | "stages" | "statuses";

/**
 * Process config — name, description, stages, statuses, dynamic fields.
 * Left rail switches between sections so the dialog stays scannable.
 */
export function PipelineConfigDialog({
  pipeline,
  onClose,
  onSave,
  onDuplicate,
  onDelete,
}: Props) {
  const [section, setSection] = React.useState<Section>("general");
  const [name, setName] = React.useState(pipeline.name);
  const [description, setDescription] = React.useState(pipeline.description);
  const [stages, setStages] = React.useState<PipelineStage[]>(pipeline.stages);
  const [statuses, setStatuses] = React.useState<PipelineStatus[]>(
    pipeline.statuses,
  );
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const menuBtnRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [menuCoords, setMenuCoords] = React.useState<{
    top: number;
    left: number;
  } | null>(null);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setName(pipeline.name);
    setDescription(pipeline.description);
    setStages(pipeline.stages);
    setStatuses(pipeline.statuses);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pipeline.id]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (menuOpen) setMenuOpen(false);
        else onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, menuOpen]);

  React.useEffect(() => {
    if (!menuOpen) return;
    const rect = menuBtnRef.current?.getBoundingClientRect();
    if (rect) setMenuCoords({ top: rect.bottom + 6, left: rect.left });
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuBtnRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [menuOpen]);

  const save = () =>
    onSave({
      name: name.trim() || pipeline.name,
      description: description.trim(),
      stages,
      statuses,
    });

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex w-full max-w-[860px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
        style={{ maxHeight: "calc(100vh - 80px)" }}
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-6 py-4">
          <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
            הגדרות תהליך
          </h2>
          <div className="flex items-center gap-2">
            <button
              ref={menuBtnRef}
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label="פעולות מהירות"
              aria-expanded={menuOpen}
              className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
            >
              <DotsVerticalGlyph />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="סגור"
              className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              <XIcon size={18} />
            </button>
          </div>
        </div>

        <div className="flex flex-1 min-h-0">
          {/* Section rail */}
          <nav className="w-[180px] shrink-0 border-l border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/40 px-3 py-4">
            <SectionTab
              active={section === "general"}
              onClick={() => setSection("general")}
              label="כללי"
            />
            <SectionTab
              active={section === "stages"}
              onClick={() => setSection("stages")}
              label="סטטוסים"
              badge={stages.length}
            />
            <SectionTab
              active={section === "statuses"}
              onClick={() => setSection("statuses")}
              label="סטטוסים"
              badge={statuses.length}
            />
          </nav>

          <div className="flex-1 overflow-y-auto px-6 py-5">
            {section === "general" && (
              <GeneralSection
                name={name}
                description={description}
                onName={setName}
                onDescription={setDescription}
              />
            )}
            {section === "stages" && (
              <StagesSection stages={stages} onChange={setStages} />
            )}
            {section === "statuses" && (
              <StatusesSection statuses={statuses} onChange={setStatuses} />
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-4 border-t border-[var(--color-border-soft)] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="text-[14px] font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
          >
            ביטול
          </button>
          <button
            type="button"
            onClick={save}
            className="h-10 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90"
          >
            שמור שינויים
          </button>
        </div>
      </div>

      {menuOpen && menuCoords &&
        createPortal(
          <div
            ref={menuRef}
            dir="rtl"
            role="menu"
            style={{ top: menuCoords.top, left: menuCoords.left }}
            className="fixed z-[90] w-[200px] overflow-hidden rounded-2xl bg-white py-2 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            <div className="px-4 pb-2 text-[12px] font-medium text-[var(--color-fg-subtle)]">
              פעולות מהירות
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onDuplicate();
              }}
              className="block w-full px-4 py-2.5 text-right text-[14px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              שכפול
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setConfirmDelete(true);
              }}
              className="block w-full px-4 py-2.5 text-right text-[14px] font-medium text-[#FF2056] transition-colors hover:bg-[#FF2056]/8"
            >
              מחיקה
            </button>
          </div>,
          document.body,
        )}

      {confirmDelete && (
        <DeletePipelineConfirmDialog
          pipelineName={pipeline.name}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            onDelete();
          }}
        />
      )}
    </div>
  );
}

function SectionTab({
  active,
  onClick,
  label,
  badge,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  badge?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "mb-1 flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-right text-[13px] transition-colors",
        active
          ? "bg-white font-semibold text-[var(--color-fg)] shadow-sm"
          : "text-[var(--color-fg-muted)] hover:bg-white/60",
      ].join(" ")}
    >
      <span>{label}</span>
      {badge !== undefined && (
        <span
          className={[
            "grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-semibold",
            active
              ? "bg-[var(--color-bg-soft)] text-[var(--color-fg)]"
              : "bg-[var(--color-bg-soft)]/60 text-[var(--color-fg-subtle)]",
          ].join(" ")}
        >
          {badge}
        </span>
      )}
    </button>
  );
}

/* =========================================================================
 * Section: general (name + description)
 * ======================================================================= */
function GeneralSection({
  name,
  description,
  onName,
  onDescription,
}: {
  name: string;
  description: string;
  onName: (v: string) => void;
  onDescription: (v: string) => void;
}) {
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="mb-1.5 block text-[13px] font-medium text-[var(--color-fg)]">
          שם התהליך
        </span>
        <input
          value={name}
          onChange={(e) => onName(e.target.value)}
          className="h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-[14px] outline-none focus:border-[var(--color-primary)]"
        />
      </label>
      <label className="block">
        <span className="mb-1.5 block text-[13px] font-medium text-[var(--color-fg)]">
          תיאור
        </span>
        <textarea
          value={description}
          onChange={(e) => onDescription(e.target.value)}
          rows={4}
          placeholder="תיאור קצר של התהליך, מטרות, ולמי הוא מיועד…"
          className="w-full resize-y rounded-xl border border-[var(--color-border)] bg-white px-4 py-3 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
        />
      </label>
    </div>
  );
}

/* =========================================================================
 * Section: stages
 * ======================================================================= */
function StagesSection({
  stages,
  onChange,
}: {
  stages: PipelineStage[];
  onChange: (next: PipelineStage[]) => void;
}) {
  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const from = stages.findIndex((s) => s.key === active.id);
    const to = stages.findIndex((s) => s.key === over.id);
    if (from === -1 || to === -1) return;
    onChange(arrayMove(stages, from, to));
  };
  const update = (key: string, patch: Partial<PipelineStage>) =>
    onChange(stages.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const remove = (key: string) =>
    onChange(stages.filter((s) => s.key !== key));
  const add = () => {
    const used = new Set(stages.map((s) => s.key));
    let i = stages.length + 1;
    let key = `stage_${i}`;
    while (used.has(key)) key = `stage_${++i}`;
    onChange([
      ...stages,
      { key, label: "סטטוס חדש", type: "process", color: STAGE_TYPES.process.color },
    ]);
  };

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[13px] font-medium text-[var(--color-fg)]">
          סטטוסים (עמודות הקנבן)
        </span>
        <button
          type="button"
          onClick={add}
          className="inline-flex items-center gap-1 text-[13px] font-semibold text-[var(--color-primary-strong)] hover:underline"
        >
          <span className="text-[14px] leading-none">+</span>
          <span>הוסף סטטוס</span>
        </button>
      </div>
      <DndContext collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext
          items={stages.map((s) => s.key)}
          strategy={verticalListSortingStrategy}
        >
          <div className="space-y-2">
            {stages.map((s, idx) => (
              <SortableStageRow
                key={s.key}
                stage={s}
                index={idx}
                canRemove={stages.length > 1}
                onChange={(patch) => update(s.key, patch)}
                onRemove={() => remove(s.key)}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </div>
  );
}

/* =========================================================================
 * Section: statuses
 * ======================================================================= */
function StatusesSection({
  statuses,
  onChange,
}: {
  statuses: PipelineStatus[];
  onChange: (next: PipelineStatus[]) => void;
}) {
  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const from = statuses.findIndex((s) => s.key === active.id);
    const to = statuses.findIndex((s) => s.key === over.id);
    if (from === -1 || to === -1) return;
    onChange(arrayMove(statuses, from, to));
  };
  const update = (key: string, patch: Partial<PipelineStatus>) =>
    onChange(statuses.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const remove = (key: string) =>
    onChange(statuses.filter((s) => s.key !== key));
  const add = () => {
    const used = new Set(statuses.map((s) => s.key));
    let i = statuses.length + 1;
    let key = `status_${i}`;
    while (used.has(key)) key = `status_${++i}`;
    onChange([
      ...statuses,
      { key, label: "סטטוס חדש", color: STATUS_COLOR_PALETTE[0] },
    ]);
  };

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[13px] font-medium text-[var(--color-fg)]">
          סטטוסים
        </span>
        <button
          type="button"
          onClick={add}
          className="inline-flex items-center gap-1 text-[13px] font-semibold text-[var(--color-primary-strong)] hover:underline"
        >
          <span className="text-[14px] leading-none">+</span>
          <span>הוסף סטטוס</span>
        </button>
      </div>
      <p className="mb-3 text-[12px] text-[var(--color-fg-muted)]">
        בלוקים אלו (legacy) משויכים לרשומות ישנות בלבד — המודל החדש
        משתמש בסטטוסים (עמודות הקנבן) עם קטגוריית מחזור חיים
        (התחלה / בתהליך / השהייה / הצלחה / כישלון). ניתן להמשיך
        להחזיק בהם לצורך תאימות לאחור.
      </p>
      <DndContext collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext
          items={statuses.map((s) => s.key)}
          strategy={verticalListSortingStrategy}
        >
          <div className="space-y-2">
            {statuses.map((s, idx) => (
              <SortableStatusRow
                key={s.key}
                status={s}
                index={idx}
                canRemove={statuses.length > 1}
                onChange={(patch) => update(s.key, patch)}
                onRemove={() => remove(s.key)}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </div>
  );
}

/* =========================================================================
 * Sortable rows
 * ======================================================================= */

function SortableStageRow({
  stage,
  index,
  canRemove,
  onChange,
  onRemove,
}: {
  stage: PipelineStage;
  index: number;
  canRemove: boolean;
  onChange: (patch: Partial<PipelineStage>) => void;
  onRemove: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: stage.key });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };
  const [confirmDelete, setConfirmDelete] = React.useState(false);

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-2 py-2"
    >
      <DragHandle attributes={attributes} listeners={listeners} />
      <RowIndex index={index} />
      <input
        value={stage.label}
        onChange={(e) => onChange({ label: e.target.value })}
        className="h-9 flex-1 rounded-lg border border-[var(--color-border-soft)] bg-white px-3 text-[13px] outline-none focus:border-[var(--color-primary)]"
      />
      <StageTypePicker
        value={stage.type ?? "process"}
        onChange={(t) => onChange({ type: t, color: STAGE_TYPES[t].color })}
      />
      <DeleteWithConfirm
        canRemove={canRemove}
        confirmOpen={confirmDelete}
        onConfirmOpen={() => setConfirmDelete(true)}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false);
          onRemove();
        }}
      />
    </div>
  );
}

function SortableStatusRow({
  status,
  index,
  canRemove,
  onChange,
  onRemove,
}: {
  status: PipelineStatus;
  index: number;
  canRemove: boolean;
  onChange: (patch: Partial<PipelineStatus>) => void;
  onRemove: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: status.key });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };
  const [confirmDelete, setConfirmDelete] = React.useState(false);

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-2 py-2"
    >
      <DragHandle attributes={attributes} listeners={listeners} />
      <RowIndex index={index} />
      <input
        value={status.label}
        onChange={(e) => onChange({ label: e.target.value })}
        className="h-9 flex-1 rounded-lg border border-[var(--color-border-soft)] bg-white px-3 text-[13px] outline-none focus:border-[var(--color-primary)]"
      />
      <ColorPalettePicker
        value={status.color}
        onChange={(c) => onChange({ color: c })}
      />
      <DeleteWithConfirm
        canRemove={canRemove}
        confirmOpen={confirmDelete}
        onConfirmOpen={() => setConfirmDelete(true)}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false);
          onRemove();
        }}
      />
    </div>
  );
}

/* =========================================================================
 * Shared row bits
 * ======================================================================= */

function DragHandle({
  attributes,
  listeners,
}: {
  attributes: React.HTMLAttributes<HTMLSpanElement>;
  listeners: React.HTMLAttributes<HTMLSpanElement> | undefined;
}) {
  return (
    <span
      {...attributes}
      {...listeners}
      aria-label="גרור לסידור מחדש"
      className="grid h-7 w-7 shrink-0 cursor-grab touch-none place-items-center text-[var(--color-fg-subtle)] active:cursor-grabbing"
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
        <circle cx="9" cy="6" r="1.5" />
        <circle cx="9" cy="12" r="1.5" />
        <circle cx="9" cy="18" r="1.5" />
        <circle cx="15" cy="6" r="1.5" />
        <circle cx="15" cy="12" r="1.5" />
        <circle cx="15" cy="18" r="1.5" />
      </svg>
    </span>
  );
}

function RowIndex({ index }: { index: number }) {
  return (
    <span className="w-6 text-center text-[12px] font-bold text-[var(--color-fg-muted)]">
      {index + 1}.
    </span>
  );
}

function DeleteWithConfirm({
  canRemove,
  confirmOpen,
  onConfirmOpen,
  onCancel,
  onConfirm,
}: {
  canRemove: boolean;
  confirmOpen: boolean;
  onConfirmOpen: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="relative shrink-0">
      {confirmOpen && (
        <div className="absolute bottom-full left-0 z-20 mb-2 whitespace-nowrap">
          <InlineConfirm onConfirm={onConfirm} onCancel={onCancel} />
        </div>
      )}
      <button
        type="button"
        onClick={onConfirmOpen}
        disabled={!canRemove}
        aria-label="מחק"
        className={[
          "grid h-9 w-9 shrink-0 place-items-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-40",
          confirmOpen
            ? "border border-[#FF2056] bg-white text-[#FF2056]"
            : "bg-[#FFE0E2]/40 text-[#FF2056] hover:bg-[#FFE0E2]",
        ].join(" ")}
      >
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
          <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
        </svg>
      </button>
    </div>
  );
}

function InlineConfirm({
  onConfirm,
  onCancel,
}: {
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2 rounded-full bg-white px-3 py-1 shadow-[0_8px_24px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]">
      <span className="text-[13px] font-semibold text-[#FF2056]">בטוח?</span>
      <span aria-hidden="true" className="h-5 w-px bg-[var(--color-border)]" />
      <button
        type="button"
        onClick={onConfirm}
        className="h-8 rounded-full bg-[#FF2056] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#e01b4c]"
      >
        כן
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="h-8 rounded-full border border-[var(--color-border)] bg-[var(--color-bg-soft)] px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-white"
      >
        ביטול
      </button>
    </div>
  );
}

/* =========================================================================
 * Pickers
 * ======================================================================= */

function StageTypePicker({
  value,
  onChange,
}: {
  value: PipelineStageType;
  onChange: (t: PipelineStageType) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect)
      setCoords({
        top: rect.bottom + 6,
        left: rect.left,
        width: Math.max(rect.width, 180),
      });
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !menuRef.current?.contains(t)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const cfg = STAGE_TYPES[value];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? setOpen(false) : openMenu())}
        className="inline-flex h-9 min-w-[160px] items-center justify-between gap-2 rounded-lg border border-[var(--color-border-soft)] bg-white px-3 text-[13px] text-[var(--color-fg)] transition-colors hover:border-[var(--color-border)]"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          aria-hidden="true"
          className="text-[var(--color-fg-subtle)]"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
        <span className="inline-flex items-center gap-2">
          <span>({cfg.label})</span>
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 rounded-full"
            style={{ backgroundColor: cfg.color }}
          />
        </span>
      </button>
      {open && coords &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            dir="rtl"
            style={{ top: coords.top, left: coords.left, width: coords.width }}
            className="fixed z-[95] overflow-hidden rounded-xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            {STAGE_TYPE_ORDER.map((t) => {
              const c = STAGE_TYPES[t];
              return (
                <button
                  key={t}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onChange(t);
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-3 px-4 py-2 text-right text-[13px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
                >
                  <span>({c.label})</span>
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: c.color }}
                  />
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}

function ColorPalettePicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (c: string) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState<{
    top: number;
    left: number;
  } | null>(null);

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setCoords({ top: rect.bottom + 6, left: rect.left });
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !menuRef.current?.contains(t))
        setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? setOpen(false) : openMenu())}
        aria-label="בחר צבע"
        className="inline-flex h-9 items-center gap-2 rounded-lg border border-[var(--color-border-soft)] bg-white px-3 text-[13px] text-[var(--color-fg)] transition-colors hover:border-[var(--color-border)]"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          aria-hidden="true"
          className="text-[var(--color-fg-subtle)]"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
        <span className="inline-flex items-center gap-2">
          <span>צבע</span>
          <span
            aria-hidden="true"
            className="h-4 w-4 rounded-full ring-1 ring-[var(--color-border)]"
            style={{ backgroundColor: value }}
          />
        </span>
      </button>
      {open && coords &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            dir="rtl"
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-[95] grid grid-cols-5 gap-2 rounded-xl bg-white p-3 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            {STATUS_COLOR_PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => {
                  onChange(c);
                  setOpen(false);
                }}
                aria-label={c}
                className={[
                  "h-7 w-7 rounded-full transition-transform hover:scale-110",
                  value === c
                    ? "ring-2 ring-[var(--color-fg)] ring-offset-2"
                    : "ring-1 ring-[var(--color-border)]",
                ].join(" ")}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}


/* =========================================================================
 * Delete-confirm dialog (typed)
 * ======================================================================= */
const CONFIRM_PHRASE = "מחיקה";

function DeletePipelineConfirmDialog({
  pipelineName,
  onCancel,
  onConfirm,
}: {
  pipelineName: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [value, setValue] = React.useState("");
  const enabled = value.trim() === CONFIRM_PHRASE;

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="מחיקת תהליך"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[95] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex w-full max-w-[460px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="flex items-start justify-between gap-3 bg-[#FFE0E2]/30 px-5 py-4">
          <button
            type="button"
            onClick={onCancel}
            aria-label="סגור"
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-white"
          >
            <XIcon size={18} />
          </button>
          <div className="flex flex-1 items-center justify-end gap-3 text-right">
            <div>
              <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
                מחיקת תהליך
              </h2>
              <p className="text-[13px] text-[var(--color-fg-muted)]">
                {pipelineName}
              </p>
            </div>
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#FFE0E2]">
              <WarningTriangleGlyph />
            </span>
          </div>
        </div>

        <div className="space-y-4 px-5 py-5">
          <div className="rounded-xl bg-[#FFF1F2] p-4 text-[13px] text-[#C81E4E]">
            <div className="mb-2 flex items-center justify-end gap-2 font-bold">
              <span>שים לב:</span>
              <WarningTriangleGlyph small />
            </div>
            <ul className="space-y-1 text-right">
              <li>• כל הנתונים יימחקו</li>
              <li>• לא ניתן יהיה לשחזר</li>
              <li>• התהליך לא יופיע יותר ברשימה</li>
            </ul>
          </div>

          <div>
            <p className="mb-2 text-right text-[13px] text-[var(--color-fg)]">
              הקלד{" "}
              <span className="font-bold text-[#C81E4E]">
                &quot;{CONFIRM_PHRASE}&quot;
              </span>{" "}
              כדי לאשר פעולה זאת
            </p>
            <input
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && enabled) onConfirm();
              }}
              placeholder={CONFIRM_PHRASE}
              className="h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-right text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/40 px-5 py-4">
          <button
            type="button"
            onClick={onCancel}
            className="h-10 rounded-xl border border-[var(--color-border)] bg-white px-5 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            ביטול
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={!enabled}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#FF2056] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span>אישור מחיקה</span>
            <TrashTinyGlyph />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function WarningTriangleGlyph({ small = false }: { small?: boolean }) {
  const s = small ? 16 : 24;
  return (
    <svg
      width={s}
      height={s}
      viewBox="0 0 24 24"
      fill="none"
      stroke="#C81E4E"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

function TrashTinyGlyph() {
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
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}

function DotsVerticalGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <circle cx="12" cy="5" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="12" cy="19" r="1.6" />
    </svg>
  );
}
