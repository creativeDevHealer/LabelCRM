"use client";

import * as React from "react";
import { StageColorPicker } from "@/components/dashboard/PipelineConfigDialog";
import { buildStatusColorMap } from "@/lib/contact-status-colors";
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
  createContactStatusAction,
  deleteContactStatusAction,
  reorderContactStatusesAction,
  updateContactStatusAction,
  type ContactStatusDef,
} from "@/app/dashboard/contacts/status-actions";
import {
  NEW_LEAD_STATUS_NAME,
  pickNewLeadStatus,
  statusKey,
} from "@/lib/contact-status-resolve";

/**
 * Dev Corrections §6 — contact status management dialog.
 *
 * Mirrors the pipeline stage editor UX (see PipelineConfigDialog): drag to
 * reorder, inline rename, and a two-click inline delete confirm. Unlike the
 * pipeline dialog every change here persists immediately via the status
 * server actions — there is no "save" button — and `onChanged` hands the
 * parent the fresh list after every successful mutation so the table +
 * kanban react live.
 *
 * Spec 8 §10 — a status is only a name in a list. The category picker that
 * used to sit on every row is gone; the one rule that depended on it (where
 * new leads land) now follows the list order, and the dialog says so.
 */

type Props = {
  /** Current list from the parent view — the dialog is conditionally
   *  rendered, so this is fresh at mount. */
  initialStatuses: ContactStatusDef[];
  onClose: () => void;
  /** Called with the fresh list after every successful mutation. */
  onChanged: (statuses: ContactStatusDef[]) => void;
  /** A rename cascades to contacts server-side; this lets the parent
   *  mirror the cascade in its local contacts state. Spec 8 §21 —
   *  `cascadeIncomplete` is true when the rename came back with a warning
   *  (some contacts or rules kept the old name): the parent re-syncs the
   *  affected rows rather than trusting its local mirror. */
  onRenamed?: (
    oldName: string,
    newName: string,
    cascadeIncomplete: boolean,
  ) => void;
};

export function ContactStatusConfigDialog({
  initialStatuses,
  onClose,
  onChanged,
  onRenamed,
}: Props) {
  const [statuses, setStatuses] =
    React.useState<ContactStatusDef[]>(initialStatuses);
  const [error, setError] = React.useState<string | null>(null);
  // Spec 8 §9.2 — the change went through but a follow-up step (renaming it
  // on contacts, carrying it into group rules) did not; not an error.
  const [warning, setWarning] = React.useState<string | null>(null);
  // Ids currently awaiting a server round-trip (rename / retype / delete).
  const [busyIds, setBusyIds] = React.useState<Set<string>>(new Set());
  const [reordering, setReordering] = React.useState(false);
  const colorMap = React.useMemo(() => buildStatusColorMap(statuses), [statuses]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const apply = (next: ContactStatusDef[]) => {
    setStatuses(next);
    onChanged(next);
  };

  const markBusy = (id: string, on: boolean) =>
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const rename = async (id: string, rawName: string) => {
    const status = statuses.find((s) => s.id === id);
    if (!status) return;
    const name = rawName.trim();
    if (!name || name === status.name) return;
    if (statuses.some((s) => s.id !== id && s.name === name)) {
      setError("סטטוס בשם הזה כבר קיים");
      return;
    }
    setError(null);
    setWarning(null);
    markBusy(id, true);
    try {
      const res = await updateContactStatusAction(id, { name });
      if (res.error || !res.data) {
        setError(res.error ?? "עדכון הסטטוס נכשל");
        return;
      }
      const updated = res.data;
      apply(statuses.map((s) => (s.id === id ? updated : s)));
      onRenamed?.(status.name, updated.name, !!res.warning);
      setWarning(res.warning ?? null);
    } finally {
      markBusy(id, false);
    }
  };

  // QA 29-09 §11 — a colour per status, shown as the status dot everywhere.
  const recolor = async (id: string, color: string) => {
    const status = statuses.find((s) => s.id === id);
    if (!status || status.color.toLowerCase() === color.toLowerCase()) return;
    setError(null);
    // Optimistic: the swatch updates at once; reverted if the save fails.
    const before = statuses;
    apply(statuses.map((s) => (s.id === id ? { ...s, color } : s)));
    const res = await updateContactStatusAction(id, { color });
    if (res.error || !res.data) {
      apply(before);
      setError(res.error ?? "עדכון הצבע נכשל");
    }
  };

  const remove = async (id: string) => {
    setError(null);
    setWarning(null);
    markBusy(id, true);
    try {
      const res = await deleteContactStatusAction(id);
      if (res.error) {
        setError(res.error);
        return;
      }
      apply(statuses.filter((s) => s.id !== id));
      setWarning(res.warning ?? null);
    } finally {
      markBusy(id, false);
    }
  };

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id || reordering) return;
    const from = statuses.findIndex((s) => s.id === active.id);
    const to = statuses.findIndex((s) => s.id === over.id);
    if (from === -1 || to === -1) return;
    const prev = statuses;
    const next = arrayMove(statuses, from, to).map((s, i) => ({
      ...s,
      position: i,
    }));
    // Optimistic — the row already moved under the pointer.
    setStatuses(next);
    setError(null);
    setReordering(true);
    void reorderContactStatusesAction(next.map((s) => s.id))
      .then((res) => {
        if (res.error) {
          setStatuses(prev);
          setError(res.error);
        } else {
          onChanged(next);
        }
      })
      .finally(() => setReordering(false));
  };

  // "Add status" row state.
  const [newName, setNewName] = React.useState("");
  const [adding, setAdding] = React.useState(false);

  // Where new leads land (Spec 8 §10) — shown on the row and in the hint.
  const newLeadStatus = pickNewLeadStatus(statuses);
  const hasNamedNewLead = statuses.some(
    (s) => statusKey(s.name) === statusKey(NEW_LEAD_STATUS_NAME),
  );

  const add = async () => {
    if (adding) return;
    const name = newName.trim();
    if (!name) {
      setError("יש להזין שם סטטוס");
      return;
    }
    if (statuses.some((s) => s.name === name)) {
      setError("סטטוס בשם הזה כבר קיים");
      return;
    }
    setError(null);
    setWarning(null);
    setAdding(true);
    try {
      const res = await createContactStatusAction({
        name,
        position: statuses.length,
      });
      if (res.error || !res.data) {
        setError(res.error ?? "יצירת הסטטוס נכשלה");
        return;
      }
      apply([...statuses, res.data]);
      setNewName("");
    } finally {
      setAdding(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ניהול סטטוסים"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex w-full max-w-[620px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
        style={{ maxHeight: "calc(100vh - 80px)" }}
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
          <div>
            <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
              ניהול סטטוסים
            </h2>
            <p className="mt-0.5 text-[13px] text-[var(--color-fg-muted)]">
              סטטוסים של אנשי קשר — גרירה לסידור, לחיצה לשינוי שם
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            <XIcon size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
          <DndContext collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext
              items={statuses.map((s) => s.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="space-y-2">
                {statuses.map((s, idx) => (
                  <SortableStatusRow
                    key={s.id}
                    status={s}
                    color={colorMap[s.name]?.dot ?? "#9CA3AF"}
                    onRecolor={(c) => void recolor(s.id, c)}
                    index={idx}
                    busy={busyIds.has(s.id) || reordering}
                    canRemove={statuses.length > 1}
                    isNewLeadDefault={s.name === newLeadStatus}
                    onRename={(name) => void rename(s.id, name)}
                    onRemove={() => void remove(s.id)}
                  />
                ))}
                {statuses.length === 0 && (
                  <p className="rounded-xl border border-dashed border-[var(--color-border)] py-6 text-center text-[13px] text-[var(--color-fg-subtle)]">
                    אין סטטוסים — הוסף סטטוס ראשון למטה
                  </p>
                )}
              </div>
            </SortableContext>
          </DndContext>

          {statuses.length > 0 && (
            <p className="mt-3 text-[12px] leading-relaxed text-[var(--color-fg-muted)]">
              {hasNamedNewLead
                ? `לידים חדשים נכנסים לסטטוס "${NEW_LEAD_STATUS_NAME}".`
                : "לידים חדשים נכנסים לסטטוס הראשון ברשימה — גררו כדי לשנות."}
            </p>
          )}

          {/* Add-status row */}
          <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-[var(--color-border)] bg-[var(--color-bg-soft)]/40 px-2 py-2">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void add();
              }}
              placeholder="שם סטטוס חדש"
              disabled={adding}
              className="h-9 min-w-[120px] flex-1 rounded-lg border border-[var(--color-border-soft)] bg-white px-3 text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)] disabled:opacity-60"
            />
            <button
              type="button"
              onClick={() => void add()}
              disabled={adding || !newName.trim()}
              aria-busy={adding || undefined}
              className="relative inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-[var(--color-fg)] px-4 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className={adding ? "invisible" : ""}>הוסף סטטוס</span>
              <ButtonSpinner loading={adding} />
            </button>
          </div>

          {error && (
            <p
              role="alert"
              className="mt-3 rounded-xl bg-[#FFF1F2] px-4 py-2.5 text-right text-[13px] font-medium text-[#C81E4E]"
            >
              {error}
            </p>
          )}
          {warning && !error && (
            <p
              role="status"
              className="mt-3 rounded-xl bg-[#FFF7E6] px-4 py-2.5 text-right text-[13px] font-medium text-[#92400E]"
            >
              {warning}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
          <p className="text-[12px] text-[var(--color-fg-subtle)]">
            השינויים נשמרים אוטומטית
          </p>
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90"
          >
            סגירה
          </button>
        </div>
      </div>
    </div>
  );
}

/* =========================================================================
 * Sortable status row
 * ======================================================================= */

function SortableStatusRow({
  status,
  color,
  onRecolor,
  index,
  busy,
  canRemove,
  isNewLeadDefault,
  onRename,
  onRemove,
}: {
  status: ContactStatusDef;
  /** The colour this status currently renders with (saved or fallback). */
  color: string;
  onRecolor: (color: string) => void;
  index: number;
  busy: boolean;
  canRemove: boolean;
  /** This is the status new leads land in (Spec 8 §10). */
  isNewLeadDefault: boolean;
  onRename: (name: string) => void;
  onRemove: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: status.id, disabled: busy });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };

  // Local draft — commits on blur / Enter, reverts on Escape or when the
  // server-confirmed name changes underneath us.
  const [draft, setDraft] = React.useState(status.name);
  React.useEffect(() => {
    setDraft(status.name);
  }, [status.name]);

  const [confirmDelete, setConfirmDelete] = React.useState(false);

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={[
        "flex flex-wrap items-center gap-2 rounded-xl border border-[var(--color-border-soft)] bg-white px-2 py-2",
        busy ? "opacity-60" : "",
      ].join(" ")}
    >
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
      <span className="w-6 text-center text-[12px] font-bold text-[var(--color-fg-muted)]">
        {index + 1}.
      </span>
      <StageColorPicker value={color} onChange={onRecolor} />
      <input
        value={draft}
        disabled={busy}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft.trim() && draft.trim() !== status.name) onRename(draft);
          else setDraft(status.name);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setDraft(status.name);
            e.currentTarget.blur();
            // Keep the dialog open — Escape here only cancels the edit.
            e.stopPropagation();
          }
        }}
        aria-label="שם הסטטוס"
        className="h-9 min-w-[120px] flex-1 rounded-lg border border-[var(--color-border-soft)] bg-white px-3 text-[13px] outline-none focus:border-[var(--color-primary)] disabled:opacity-60"
      />
      {isNewLeadDefault && (
        <span className="shrink-0 whitespace-nowrap rounded-full bg-[var(--color-primary-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--color-primary-strong)]">
          לידים חדשים
        </span>
      )}
      <div className="relative shrink-0">
        {confirmDelete && (
          <div className="absolute bottom-full left-0 z-20 mb-2 whitespace-nowrap">
            <div className="flex shrink-0 items-center gap-2 rounded-full bg-white px-3 py-1 shadow-[0_8px_24px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]">
              <span className="text-[13px] font-semibold text-[#FF2056]">
                בטוח?
              </span>
              <span
                aria-hidden="true"
                className="h-5 w-px bg-[var(--color-border)]"
              />
              <button
                type="button"
                onClick={() => {
                  setConfirmDelete(false);
                  onRemove();
                }}
                className="h-8 rounded-full bg-[#FF2056] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#e01b4c]"
              >
                כן
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="h-8 rounded-full border border-[var(--color-border)] bg-[var(--color-bg-soft)] px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-white"
              >
                ביטול
              </button>
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={() => setConfirmDelete(true)}
          disabled={!canRemove || busy}
          aria-label="מחק סטטוס"
          className={[
            "grid h-9 w-9 shrink-0 place-items-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-40",
            confirmDelete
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
    </div>
  );
}
