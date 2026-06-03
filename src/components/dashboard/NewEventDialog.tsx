"use client";

import * as React from "react";
import {
  type Calendar,
  RECURRENCE_PRESETS,
  REMINDER_PRESETS,
} from "@/lib/db/calendar-types";

/**
 * "אירוע חדש" — minimal first-pass event-create dialog. Title, date+time
 * range, all-day toggle, recurrence preset (one of the standard intervals
 * for now — custom recurrence editor is a follow-up), reminder preset,
 * calendar picker, optional location and description. Submits via the
 * server action passed in from CalendarView.
 *
 * Defers (TODO follow-ups):
 *   - Google Meet attach
 *   - Participants email chip input
 *   - Custom recurrence rule (BYDAY / UNTIL / COUNT) editor
 *   - "task" mode (the design has an אירוע / משימה toggle)
 */
export function NewEventDialog({
  calendars,
  initial,
  onClose,
  onSave,
}: {
  calendars: Calendar[];
  initial: { start: Date };
  onClose: () => void;
  onSave: (input: {
    calendarId: string;
    title: string;
    description: string;
    startsAt: string;
    endsAt: string;
    allDay: boolean;
    reminderMinutes: number;
    linkedEntity: string;
    location: string;
  }) => void | Promise<void>;
}) {
  const defaultEnd = new Date(initial.start);
  defaultEnd.setHours(defaultEnd.getHours() + 1);

  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [location, setLocation] = React.useState("");
  const [linkedEntity, setLinkedEntity] = React.useState("");
  const [calendarId, setCalendarId] = React.useState(
    calendars[0]?.id ?? "",
  );
  const [dateStr, setDateStr] = React.useState(toDateInput(initial.start));
  const [startTime, setStartTime] = React.useState(toTimeInput(initial.start));
  const [endTime, setEndTime] = React.useState(toTimeInput(defaultEnd));
  const [allDay, setAllDay] = React.useState(false);
  const [reminderMinutes, setReminderMinutes] = React.useState(30);
  const [recurrence, setRecurrence] = React.useState<string>("none");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async () => {
    if (!calendarId) {
      setError("יש לבחור יומן");
      return;
    }
    const startDate = combineDateTime(dateStr, allDay ? "00:00" : startTime);
    const endDate = combineDateTime(
      dateStr,
      allDay ? "23:59" : endTime,
    );
    if (endDate.getTime() <= startDate.getTime()) {
      setError("שעת סיום חייבת להיות אחרי שעת ההתחלה");
      return;
    }
    setSubmitting(true);
    await onSave({
      calendarId,
      title: title.trim(),
      description: description.trim(),
      location: location.trim(),
      startsAt: startDate.toISOString(),
      endsAt: endDate.toISOString(),
      allDay,
      reminderMinutes,
      linkedEntity: linkedEntity.trim(),
    });
    setSubmitting(false);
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
        className="dialog-anim-card flex w-full max-w-[460px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-6 py-4">
          <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
            אירוע חדש
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-8 w-8 place-items-center rounded-full text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>

        <div className="space-y-3 px-6 py-5">
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="הוסף כותרת"
            className="h-12 w-full rounded-xl border border-[var(--color-border)] bg-white px-4 text-[16px] font-semibold outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
          />

          <div className="grid grid-cols-[1fr_auto_auto] items-center gap-2">
            <input
              type="date"
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
              className="h-11 rounded-xl border border-[var(--color-border)] bg-white px-3 text-[14px] outline-none focus:border-[var(--color-primary)]"
            />
            <input
              type="time"
              value={startTime}
              disabled={allDay}
              onChange={(e) => setStartTime(e.target.value)}
              className="h-11 w-[100px] rounded-xl border border-[var(--color-border)] bg-white px-3 text-[14px] outline-none focus:border-[var(--color-primary)] disabled:bg-[var(--color-bg-soft)]/60 disabled:text-[var(--color-fg-subtle)]"
            />
            <input
              type="time"
              value={endTime}
              disabled={allDay}
              onChange={(e) => setEndTime(e.target.value)}
              className="h-11 w-[100px] rounded-xl border border-[var(--color-border)] bg-white px-3 text-[14px] outline-none focus:border-[var(--color-primary)] disabled:bg-[var(--color-bg-soft)]/60 disabled:text-[var(--color-fg-subtle)]"
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-[13px] text-[var(--color-fg)]">
              <input
                type="checkbox"
                checked={allDay}
                onChange={(e) => setAllDay(e.target.checked)}
                className="h-4 w-4 rounded border-[var(--color-border)]"
              />
              <span>כל היום</span>
            </label>
            <select
              value={recurrence}
              onChange={(e) => setRecurrence(e.target.value)}
              className="h-10 flex-1 rounded-xl border border-[var(--color-border)] bg-white px-3 text-[13px] text-[var(--color-fg)] outline-none focus:border-[var(--color-primary)]"
            >
              {RECURRENCE_PRESETS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <select
            value={calendarId}
            onChange={(e) => setCalendarId(e.target.value)}
            className="h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-3 text-[14px] outline-none focus:border-[var(--color-primary)]"
          >
            {calendars.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <div className="grid grid-cols-2 gap-2">
            <select
              value={reminderMinutes}
              onChange={(e) => setReminderMinutes(Number(e.target.value))}
              className="h-11 rounded-xl border border-[var(--color-border)] bg-white px-3 text-[14px] outline-none focus:border-[var(--color-primary)]"
            >
              {REMINDER_PRESETS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            <input
              value={linkedEntity}
              onChange={(e) => setLinkedEntity(e.target.value)}
              placeholder="עסק/ה (אופציונלי)"
              className="h-11 rounded-xl border border-[var(--color-border)] bg-white px-3 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
            />
          </div>

          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="הוסף מיקום"
            className="h-11 w-full rounded-xl border border-[var(--color-border)] bg-white px-3 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
          />

          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="הוסף תיאור"
            rows={3}
            className="w-full resize-y rounded-xl border border-[var(--color-border)] bg-white px-3 py-2 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:border-[var(--color-primary)]"
          />
        </div>

        <div className="flex items-center justify-end gap-4 border-t border-[var(--color-border-soft)] px-6 py-4">
          {error && (
            <span className="me-auto text-[13px] font-medium text-[#FF2056]">
              {error}
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="text-[14px] font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
          >
            ביטול
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={submitting}
            className="h-11 rounded-xl bg-[var(--color-fg)] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            שמור אירוע
          </button>
        </div>
      </div>
    </div>
  );
}

function toDateInput(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function toTimeInput(d: Date): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function combineDateTime(dateStr: string, timeStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = timeStr.split(":").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1, hh ?? 0, mm ?? 0, 0, 0);
}
