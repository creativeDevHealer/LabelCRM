"use client";

import * as React from "react";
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
import { Dropdown } from "@/components/ui/Dropdown";
import {
  createContactStatusAction,
  deleteContactStatusAction,
  reorderContactStatusesAction,
  updateContactStatusAction,
  type ContactStatusDef,
  type ContactStatusSystemType,
} from "@/app/dashboard/contacts/status-actions";

/**
 * Dev Corrections §6 — contact status management dialog.
 *
 * Mirrors the pipeline stage editor UX (see PipelineConfigDialog): drag to
 * reorder, inline rename, a fixed system-type picker per status, and a
 * two-click inline delete confirm. Unlike the pipeline dialog every change
 * here persists immediately via the status server actions — there is no
 * "save" button — and `onChanged` hands the parent the fresh list after
 * every successful mutation so the table + kanban react live.
 */

// Local copy of SYSTEM_TYPE_LABELS from src/lib/db/contact-statuses.ts —
// that module is server-only, so the map is duplicated here for the client.
const SYSTEM_TYPE_LABELS: Record<ContactStatusSystemType, string> = {
  start: "התחלה",
  in_progress: "בתהליך",
  on_hold: "השהיה",
  success: "הצלחה",
  failure: "כישלון",
};

const SYSTEM_TYPE_ORDER: ContactStatusSystemType[] = [
  "start",
  "in_progress",
  "on_hold",
  "success",
  "failure",
];

const SYSTEM_TYPE_OPTIONS = SYSTEM_TYPE_ORDER.map((t) => ({
  value: t,
  label: SYSTEM_TYPE_LABELS[t],
}));

const isSystemType = (v: string): v is ContactStatusSystemType =>
  (SYSTEM_TYPE_ORDER as string[]).includes(v);

type Props = {
  /** Current list from the parent view — the dialog is conditionally
   *  rendered, so this is fresh at mount. */
  initialStatuses: ContactStatusDef[];
  onClose: () => void;
  /** Called with the fresh list after every successful mutation. */
  onChanged: (statuses: ContactStatusDef[]) => void;
  /** A rename cascades to contacts server-side; this lets the parent
   *  mirror the cascade in its local contacts state. */
  onRenamed?: (oldName: string, newName: string) => void;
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
  // Ids currently awaiting a server round-trip (rename / retype / delete).
  const [busyIds, setBusyIds] = React.useState<Set<string>>(new Set());
  const [reordering, setReordering] = React.useState(false);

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
    markBusy(id, true);
    try {
      const res = await updateContactStatusAction(id, { name });
      if (res.error || !res.data) {
        setError(res.error ?? "עדכון הסטטוס נכשל");
        return;
      }
      const updated = res.data;
      apply(statuses.map((s) => (s.id === id ? updated : s)));
      onRenamed?.(status.name, updated.name);
    } finally {
      markBusy(id, false);
    }
  };

  const retype = async (id: string, systemType: ContactStatusSystemType) => {
    const status = statuses.find((s) => s.id === id);
    if (!status || status.systemType === systemType) return;
    setError(null);
    markBusy(id, true);
    try {
      const res = await updateContactStatusAction(id, { systemType });
      if (res.error || !res.data) {
        setError(res.error ?? "עדכון הסטטוס נכשל");
        return;
      }
      const updated = res.data;
      apply(statuses.map((s) => (s.id === id ? updated : s)));
    } finally {
      markBusy(id, false);
    }
  };

  const remove = async (id: string) => {
    setError(null);
    markBusy(id, true);
    try {
      const res = await deleteContactStatusAction(id);
      if (res.error) {
        setError(res.error);
        return;
      }
      apply(statuses.filter((s) => s.id !== id));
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
  const [newType, setNewType] =
    React.useState<ContactStatusSystemType>("in_progress");
  const [adding, setAdding] = React.useState(false);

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
    setAdding(true);
    try {
      const res = await createContactStatusAction({
        name,
        systemType: newType,
        position: statuses.length,
      });
      if (res.error || !res.data) {
        setError(res.error ?? "יצירת הסטטוס נכשלה");
        return;
      }
      apply([...statuses, res.data]);
      setNewName("");
      setNewType("in_progress");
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
                    index={idx}
                    busy={busyIds.has(s.id) || reordering}
                    canRemove={statuses.length > 1}
                    onRename={(name) => void rename(s.id, name)}
                    onRetype={(t) => void retype(s.id, t)}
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
            <div className="w-[160px] shrink-0">
              <Dropdown
                size="sm"
                ariaLabel="סוג מערכת"
                value={newType}
                options={SYSTEM_TYPE_OPTIONS}
                onChange={(v) => {
                  if (isSystemType(v)) setNewType(v);
                }}
                disabled={adding}
              />
            </div>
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
  index,
  busy,
  canRemove,
  onRename,
  onRetype,
  onRemove,
}: {
  status: ContactStatusDef;
  index: number;
  busy: boolean;
  canRemove: boolean;
  onRename: (name: string) => void;
  onRetype: (t: ContactStatusSystemType) => void;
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
      <div className="w-[160px] shrink-0">
        <Dropdown
          size="sm"
          ariaLabel="סוג מערכת"
          value={status.systemType}
          options={SYSTEM_TYPE_OPTIONS}
          onChange={(v) => {
            if (isSystemType(v)) onRetype(v);
          }}
          disabled={busy}
        />
      </div>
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
