"use client";

import * as React from "react";
import Link from "next/link";
import type { DashboardUrgentTask } from "@/lib/db/dashboard";

/* ===========================================================================
 * DashboardTaskModal — spec 14.1. Read-only review modal opened when a
 * task row in the dashboard's "משימות דחופות" widget is clicked, instead
 * of navigating away to the Tasks board. Shows the task's core fields
 * (title, description, due date with overdue highlight, priority chip,
 * assignee, linked entity) with an optional deep-link to the full board
 * for users who DO want to edit.
 *
 * Dialog chrome mirrors InviteMemberDialog (dialog-anim-backdrop /
 * dialog-anim-card, dir="rtl", ✕ close, Escape closes).
 * ========================================================================= */

/** Same palette the Tasks board uses for its priority chips, duplicated
 *  here (values only) so the dashboard modal matches without importing
 *  the whole TasksView module for three colors. */
const PRIORITY_CHIP: Record<string, { bg: string; fg: string; dot: string }> = {
  קריטית: { bg: "#FEE2E2", fg: "#991B1B", dot: "#DC2626" },
  גבוהה: { bg: "#FFE4EC", fg: "#C81E4E", dot: "#F0357E" },
  בינונית: { bg: "#FFF0E0", fg: "#0F1115", dot: "#F59E0B" },
  נמוכה: { bg: "#EEF0FF", fg: "#475467", dot: "#8B9BFF" },
};
const PRIORITY_FALLBACK = { bg: "var(--color-bg-soft)", fg: "var(--color-fg-muted)", dot: "#98A2B3" };

const DAYS_HE = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

function formatDueDateHebrew(iso: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `יום ${DAYS_HE[d.getDay()]}, ${d.toLocaleDateString("he-IL", {
    day: "numeric",
    month: "long",
    year: "numeric",
  })}`;
}

export function DashboardTaskModal({
  task,
  onClose,
}: {
  task: DashboardUrgentTask;
  onClose: () => void;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const chip = PRIORITY_CHIP[task.priority] ?? PRIORITY_FALLBACK;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="פרטי משימה"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex max-h-[92dvh] w-full max-w-[480px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
          >
            <XGlyph />
          </button>
          <h2 className="text-[17px] font-bold text-[var(--color-fg)]">
            פרטי משימה
          </h2>
        </div>

        <div className="space-y-4 overflow-y-auto px-4 py-5 sm:px-6">
          {/* Title + priority chip */}
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 flex-1 text-[16px] font-bold leading-snug text-[var(--color-fg)]">
              {task.title}
            </p>
            <span
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold"
              style={{ backgroundColor: chip.bg, color: chip.fg }}
            >
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: chip.dot }}
              />
              {task.priority}
            </span>
          </div>

          {/* Description */}
          {task.description.trim() && (
            <p className="whitespace-pre-wrap rounded-xl bg-[var(--color-bg-soft)] px-4 py-3 text-[13px] leading-relaxed text-[var(--color-fg)]">
              {task.description}
            </p>
          )}

          {/* Meta rows */}
          <dl className="space-y-2.5">
            {task.dueDate && (
              <MetaRow label="תאריך יעד">
                <span
                  className={
                    task.overdue
                      ? "font-semibold text-[#C81E4E]"
                      : "text-[var(--color-fg)]"
                  }
                >
                  {formatDueDateHebrew(task.dueDate)}
                </span>
                {task.overdue && (
                  <span className="me-2 inline-flex items-center rounded-full bg-[#FFE4EC] px-2 py-0.5 text-[11px] font-semibold text-[#C81E4E]">
                    באיחור
                  </span>
                )}
              </MetaRow>
            )}
            {task.assignee.trim() && (
              <MetaRow label="מטפל/ת">
                <span className="text-[var(--color-fg)]">{task.assignee}</span>
              </MetaRow>
            )}
            {task.linkedEntity.trim() && (
              <MetaRow label="מקושר ל">
                <span className="text-[var(--color-fg)]">
                  {task.linkedEntity}
                </span>
              </MetaRow>
            )}
          </dl>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[var(--color-border-soft)] bg-[var(--color-bg-soft)] px-6 py-4">
          <Link
            href={`/dashboard/tasks?openTask=${task.id}`}
            className="text-[12.5px] font-semibold text-[var(--color-primary-strong)] hover:underline"
          >
            פתיחה בלוח המשימות ←
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-[var(--color-border-soft)] bg-white px-4 py-2 text-[13px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-white"
          >
            סגירה
          </button>
        </div>
      </div>
    </div>
  );
}

function MetaRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline gap-2 text-[13px]">
      <dt className="w-[76px] shrink-0 font-semibold text-[var(--color-fg-muted)]">
        {label}
      </dt>
      <dd className="min-w-0 flex-1">{children}</dd>
    </div>
  );
}

function XGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}
