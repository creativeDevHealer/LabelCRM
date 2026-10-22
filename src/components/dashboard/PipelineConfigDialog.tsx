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
import { ButtonSpinner } from "@/components/ui/Spinner";
import {
  type Pipeline,
  type PipelineStage,
  type StageOutcome,
  STAGE_COLOR_PALETTE,
  STAGE_OUTCOME_LABELS,
  STAGE_OUTCOME_ORDER,
  stageColor,
  stageOutcome,
  stageTypeForOutcome,
} from "@/lib/db/pipeline-types";

type Props = {
  pipeline: Pipeline;
  onClose: () => void;
  onSave: (patch: {
    name?: string;
    description?: string;
    stages?: PipelineStage[];
  }) => void | Promise<void>;
  onDuplicate: () => void;
  onDelete: () => void;
};

// Spec 5.3 — removed the "statuses" left-rail section. The kanban
// stages section IS the only status concept now.
type Section = "general" | "stages";

/**
 * Process config — name, description, stages, dynamic fields.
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
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const menuBtnRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [menuCoords, setMenuCoords] = React.useState<{
    top: number;
    left: number;
  } | null>(null);

  React.useEffect(() => {
     
    setName(pipeline.name);
    setDescription(pipeline.description);
    setStages(pipeline.stages);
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

  // Local submitting state — drives the save button's spinner while
  // the parent's async update resolves.
  const [submitting, setSubmitting] = React.useState(false);
  const save = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onSave({
        name: name.trim() || pipeline.name,
        description: description.trim(),
        stages,
      });
    } finally {
      setSubmitting(false);
    }
  };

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
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
          <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
            הגדרות פרויקט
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

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* Section rail */}
          <nav className="w-full shrink-0 border-b border-[var(--color-border-soft)] bg-[var(--color-bg-soft)]/40 px-3 py-2 md:w-[180px] md:border-b-0 md:border-l md:py-4">
            <SectionTab
              active={section === "general"}
              onClick={() => setSection("general")}
              label="כללי"
            />
            {/* Spec 5.3 — single section for kanban columns. The
                Hebrew label says "סטטוסים" (matching the spec's
                terminology) but the underlying data is still
                `pipeline.stages`. */}
            <SectionTab
              active={section === "stages"}
              onClick={() => setSection("stages")}
              label="סטטוסים"
              badge={stages.length}
            />
          </nav>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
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
          </div>
        </div>

        <div className="flex items-center justify-end gap-4 border-t border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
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
            disabled={submitting}
            aria-busy={submitting || undefined}
            className="relative h-10 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <span className={submitting ? "invisible" : ""}>שמור שינויים</span>
            <ButtonSpinner loading={submitting} />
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
          שם הפרויקט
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
          placeholder="תיאור קצר של הפרויקט, מטרות, ולמי הוא מיועד…"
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
    // A fresh status gets the first palette colour no other status uses, so
    // new columns are told apart at a glance. It starts open (no outcome).
    const taken = new Set(stages.map((s) => stageColor(s).toLowerCase()));
    const color =
      STAGE_COLOR_PALETTE.find((c) => !taken.has(c.toLowerCase())) ??
      STAGE_COLOR_PALETTE[stages.length % STAGE_COLOR_PALETTE.length];
    onChange([
      ...stages,
      { key, label: "סטטוס חדש", type: stageTypeForOutcome(null), color },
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
      {/* Spec 8 §10 — outcomes are an optional mark on a status, not a
          second classification. */}
      <p className="mb-3 text-[12px] leading-relaxed text-[var(--color-fg-muted)]">
        אפשר לסמן סטטוס כסיום — הצלחה, ללא הצלחה או לא רלוונטי. סטטוסים
        בלי סימון נחשבים פעילים.
      </p>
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

// Spec 5.3 — `StatusesSection` was removed along with the legacy
// standalone status system. The stages section IS the only status
// management surface now.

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
      className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-2 py-2"
    >
      <DragHandle attributes={attributes} listeners={listeners} />
      <RowIndex index={index} />
      <input
        value={stage.label}
        onChange={(e) => onChange({ label: e.target.value })}
        aria-label="שם הסטטוס"
        className="h-9 min-w-[120px] flex-1 rounded-lg border border-[var(--color-border-soft)] bg-white px-3 text-[13px] outline-none focus:border-[var(--color-primary)]"
      />
      {/* Wraps under the name on a phone instead of squeezing it. */}
      <div className="ms-auto flex shrink-0 items-center gap-2">
        <StageColorPicker
          value={stageColor(stage)}
          onChange={(color) => onChange({ color })}
        />
        {/* Spec 8 §10 — setting an outcome only changes the mark; the
            status keeps the colour the user chose. */}
        <StageOutcomePicker
          value={stageOutcome(stage)}
          onChange={(outcome) =>
            onChange({ type: stageTypeForOutcome(outcome, stage.type) })
          }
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
    </div>
  );
}

// Spec 5.3 — `SortableStatusRow` removed (only `SortableStageRow`
// is needed now). If anything still imports it, it lives on in git.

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

/**
 * Shared open/position/dismiss logic for the row pickers. The menu is
 * portalled (the stage list scrolls, and would clip it) and clamped to the
 * viewport so it never runs off a phone screen. Scrolling or resizing
 * closes it rather than leaving it floating away from its trigger.
 */
function useRowPopover(menuWidth: number) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [coords, setCoords] = React.useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const width = Math.max(rect.width, menuWidth);
      const maxLeft = window.innerWidth - width - 8;
      setCoords({
        top: rect.bottom + 6,
        left: Math.max(8, Math.min(rect.left, maxLeft)),
        width,
      });
    }
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !menuRef.current?.contains(t)) {
        close();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Close only the menu — not the settings dialog underneath.
      e.stopPropagation();
      close();
    };
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      close();
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return { open, setOpen, toggle, triggerRef, menuRef, coords };
}

function ChevronGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      aria-hidden="true"
      className="shrink-0 text-[var(--color-fg-subtle)]"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function CheckGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0 text-[var(--color-primary-strong)]"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

/**
 * Spec 8 §10 — the optional outcome mark on a status: "סיום: —" (open) or
 * one of הצלחה / ללא הצלחה / לא רלוונטי. The system tabs, the plan's
 * active-project count and the reports read this mark.
 */
function StageOutcomePicker({
  value,
  onChange,
}: {
  value: StageOutcome | null;
  onChange: (outcome: StageOutcome | null) => void;
}) {
  const { open, setOpen, toggle, triggerRef, menuRef, coords } =
    useRowPopover(170);
  const options: { value: StageOutcome | null; label: string }[] = [
    { value: null, label: "— (פעיל)" },
    ...STAGE_OUTCOME_ORDER.map((o) => ({
      value: o,
      label: STAGE_OUTCOME_LABELS[o],
    })),
  ];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-label="סימון סיום"
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex h-9 min-w-[124px] items-center justify-between gap-2 rounded-lg border border-[var(--color-border-soft)] bg-white px-3 text-[13px] text-[var(--color-fg)] transition-colors hover:border-[var(--color-border)]"
      >
        <span className="whitespace-nowrap">
          <span className="text-[var(--color-fg-muted)]">סיום: </span>
          <span className={value ? "font-semibold" : ""}>
            {value ? STAGE_OUTCOME_LABELS[value] : "—"}
          </span>
        </span>
        <ChevronGlyph />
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
            {options.map((o) => (
              <button
                key={o.value ?? "open"}
                type="button"
                role="menuitemradio"
                aria-checked={o.value === value}
                onClick={() => {
                  onChange(o.value);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-3 px-4 py-2 text-right text-[13px] text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span>{o.label}</span>
                {o.value === value && <CheckGlyph />}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

/** `<input type="color">` only accepts #rrggbb. */
function toSixDigitHex(color: string): string {
  const m = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/.exec(color);
  if (m) return `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`;
  return /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#94A3B8";
}

/** Spec 8 §10 — each status carries its own colour (it used to be implied
 *  by the category). Palette swatches plus a free pick. */
export function StageColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (color: string) => void;
}) {
  const { open, setOpen, toggle, triggerRef, menuRef, coords } =
    useRowPopover(220);
  const current = value.toLowerCase();

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-label="צבע הסטטוס"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-[var(--color-border-soft)] bg-white transition-colors hover:border-[var(--color-border)]"
      >
        <span
          aria-hidden="true"
          className="h-4 w-4 rounded-full ring-1 ring-black/10"
          style={{ backgroundColor: value }}
        />
      </button>
      {open && coords &&
        createPortal(
          <div
            ref={menuRef}
            role="dialog"
            aria-label="בחירת צבע"
            dir="rtl"
            style={{ top: coords.top, left: coords.left, width: coords.width }}
            className="fixed z-[95] rounded-xl bg-white p-3 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
          >
            <div className="grid grid-cols-6 gap-1.5">
              {STAGE_COLOR_PALETTE.map((c) => {
                const selected = c.toLowerCase() === current;
                return (
                  <button
                    key={c}
                    type="button"
                    aria-label={c}
                    aria-pressed={selected}
                    onClick={() => {
                      onChange(c);
                      setOpen(false);
                    }}
                    className={[
                      "h-7 w-7 rounded-full ring-1 ring-black/10 transition-transform hover:scale-110",
                      selected
                        ? "outline outline-2 outline-offset-2 outline-[var(--color-fg)]"
                        : "",
                    ].join(" ")}
                    style={{ backgroundColor: c }}
                  />
                );
              })}
            </div>
            <label className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--color-border-soft)] pt-2.5 text-[12px] text-[var(--color-fg-muted)]">
              <span>צבע אחר</span>
              <input
                type="color"
                value={toSixDigitHex(value)}
                onChange={(e) => onChange(e.target.value)}
                className="h-7 w-10 cursor-pointer rounded border border-[var(--color-border-soft)] bg-white p-0.5"
              />
            </label>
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
      aria-label="מחיקת פרויקט"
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
                מחיקת פרויקט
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
              <li>• הפייפליין וכל הפרויקטים שבו יועברו לסל המחזור</li>
              <li>• ניתן לשחזר מסל המחזור במשך 30 יום</li>
              <li>• הפרויקט לא יופיע יותר ברשימה</li>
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
