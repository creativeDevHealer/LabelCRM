"use client";

import * as React from "react";
import {
  type Calendar,
  type EventAvailability,
  type RecurrencePreset,
  EVENT_AVAILABILITY_OPTIONS,
  RECURRENCE_PRESETS,
  REMINDER_PRESETS,
} from "@/lib/db/calendar-types";
import { Dropdown } from "@/components/ui/Dropdown";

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
// Clean pill class strings — used by date / time inputs so the native
// browser indicators (calendar / clock / spin-buttons) are hidden and the
// pill renders as plain text on a soft-gray background, matching the
// design. The arbitrary `[&::-webkit-...]` selectors target the inner
// shadow-DOM pseudo-elements Chrome/Edge/Safari render inside the input.
const PILL_BASE =
  "h-11 rounded-xl bg-[var(--color-bg-soft)] text-[14px] font-medium text-[var(--color-fg)] outline-none disabled:opacity-50 [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none [&::-webkit-inner-spin-button]:hidden [&::-webkit-clear-button]:hidden";
const CLEAN_TIME_PILL = `${PILL_BASE} w-[88px] px-3 text-center`;
const CLEAN_DATE_PILL = `${PILL_BASE} flex-1 px-3 text-right`;

export type NewEventTaskInput = {
  title: string;
  description: string;
  dueDate: string | null;
  reminderMinutes: number;
  linkedEntity: string;
};

export function NewEventDialog({
  calendars,
  initial,
  initialLinkedEntity = "",
  initialMode = "event",
  onClose,
  onSave,
  onSaveTask,
}: {
  calendars: Calendar[];
  initial: { start: Date };
  /** Pre-filled value for the "linked entity" field. Used by the contact
   *  drawer's "Schedule Meeting" quick action so the new meeting is
   *  immediately tied to that contact's name. */
  initialLinkedEntity?: string;
  /** Which mode the toggle starts in. Default "event". */
  initialMode?: "event" | "task";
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
    recurrence: RecurrencePreset;
    availability: EventAvailability;
  }) => Promise<{ error?: string } | void> | { error?: string } | void;
  /** Called when the user saves in "task" mode. When omitted the task
   *  toggle is hidden — the dialog stays event-only. */
  onSaveTask?: (
    input: NewEventTaskInput,
  ) => Promise<{ error?: string } | void> | { error?: string } | void;
}) {
  const defaultEnd = new Date(initial.start);
  defaultEnd.setHours(defaultEnd.getHours() + 1);

  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [location, setLocation] = React.useState("");
  const [linkedEntity, setLinkedEntity] = React.useState(initialLinkedEntity);
  const [calendarId, setCalendarId] = React.useState(
    calendars[0]?.id ?? "",
  );
  const [dateStr, setDateStr] = React.useState(toDateInput(initial.start));
  const [startTime, setStartTime] = React.useState(toTimeInput(initial.start));
  const [endTime, setEndTime] = React.useState(toTimeInput(defaultEnd));
  const [allDay, setAllDay] = React.useState(false);
  const [reminderMinutes, setReminderMinutes] = React.useState(30);
  const [recurrence, setRecurrence] = React.useState<RecurrencePreset>("none");
  // Busy / Free attribute per the spec. Defaults to "busy" — the historic
  // behavior. Only meaningful for events; tasks don't carry it.
  const [availability, setAvailability] =
    React.useState<EventAvailability>("busy");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // אירוע / משימה toggle. Task mode swaps event-only fields (Meet, participants,
  // location) for a deadline-date input and routes save through `onSaveTask`
  // instead of the calendar-event `onSave`. The toggle itself is hidden when
  // no `onSaveTask` was passed in — the parent opted out of task mode.
  const [mode, setMode] = React.useState<"event" | "task">(initialMode);
  const [deadlineDate, setDeadlineDate] = React.useState<string>("");
  // Event-only: participants email chip input (free text for now). Stored
  // as a single string the parent splits later — keeps the save signature
  // unchanged for this iteration.
  const [participants, setParticipants] = React.useState<string>("");
  // Google Meet link — attached on demand. `null` = not attached. Clicking
  // the "הצטרפות באמצעות Google Meet" line generates a placeholder URL.
  const [meetLink, setMeetLink] = React.useState<string | null>(null);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async () => {
    setError(null);

    // Task mode bypasses the calendar entirely — it writes to the global
    // tasks store via the parent's onSaveTask handler.
    if (mode === "task") {
      if (!onSaveTask) {
        // Defensive — parent didn't wire task mode but the toggle was
        // visible somehow. Fall through to event mode error.
        setError("מצב משימה לא זמין");
        return;
      }
      if (!title.trim()) {
        setError("יש להזין כותרת");
        return;
      }
      // Deadline date carries a time when one is set (the date+time row
      // is still visible in task mode per design). Empty deadline → null.
      const due = deadlineDate
        ? `${deadlineDate}${!allDay && startTime ? `T${startTime}` : ""}`
        : null;
      setSubmitting(true);
      const result = await onSaveTask({
        title: title.trim(),
        description: description.trim(),
        dueDate: due,
        reminderMinutes,
        linkedEntity: linkedEntity.trim(),
      });
      setSubmitting(false);
      if (result && "error" in result && result.error) {
        setError(result.error);
      }
      return;
    }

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
    // onSave may return { error } to keep the dialog open on failure so the
    // user can correct input and retry. A void return is treated as success
    // — the parent has already closed the dialog.
    const result = await onSave({
      calendarId,
      title: title.trim(),
      description: description.trim(),
      location: location.trim(),
      startsAt: startDate.toISOString(),
      endsAt: endDate.toISOString(),
      allDay,
      reminderMinutes,
      linkedEntity: linkedEntity.trim(),
      recurrence,
      availability,
    });
    setSubmitting(false);
    if (result && "error" in result && result.error) {
      setError(result.error);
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
          {/* Mode toggle: אירוע ↔ משימה. Sits on the RTL start (visual
              right) per the design. Only rendered when the parent supplied
              an onSaveTask handler; without it the dialog stays event-only
              and the toggle would be a dead control. */}
          {onSaveTask && (
            <div className="flex justify-start">
              <div className="inline-flex rounded-full bg-[var(--color-bg-soft)] p-0.5 ring-1 ring-[var(--color-border-soft)]">
                {(["event", "task"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    aria-pressed={mode === m}
                    className={[
                      "rounded-full px-4 py-1.5 text-[12.5px] font-semibold transition-colors",
                      mode === m
                        ? "bg-white text-[var(--color-primary-strong)] shadow-[0_1px_3px_rgba(15,17,21,0.08)]"
                        : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
                    ].join(" ")}
                  >
                    {m === "event" ? "אירוע" : "משימה"}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Borderless large title — per design, the title is the
              prominent gray placeholder text, not a bordered input. */}
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="הוסף כותרת"
            className="block w-full bg-transparent text-right text-[26px] font-semibold text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)]"
          />

          {/* Date pill row — three clean soft-gray pills (no native picker
              icons; the indicators are hidden via Tailwind arbitrary
              selectors so the inputs render as plain text like the design).
              RTL order per design: date pill wide on the RIGHT (RTL
              start), then start time, "-", end time on the LEFT. DOM
              order matches that order so RTL flex puts each item in the
              right visual slot. */}
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
              className={CLEAN_DATE_PILL}
            />
            <input
              type="time"
              value={startTime}
              disabled={allDay}
              onChange={(e) => setStartTime(e.target.value)}
              className={CLEAN_TIME_PILL}
            />
            <span className="text-[14px] text-[var(--color-fg-subtle)]">-</span>
            <input
              type="time"
              value={endTime}
              disabled={allDay}
              onChange={(e) => setEndTime(e.target.value)}
              className={CLEAN_TIME_PILL}
            />
          </div>

          {/* Recurrence + all-day — clustered on the RTL start (visual
              right) so the check indicator sits IMMEDIATELY left of the
              recurrence dropdown (no big gap between groups), and the
              check icon is positioned to the RIGHT of the "כל היום"
              label. DOM order in this RTL flex container, right-to-left:
              dropdown → check icon → label. */}
          <div className="flex items-center gap-3">
            <div className="w-[160px]">
              <Dropdown
                value={recurrence}
                onChange={(v) => setRecurrence(v as RecurrencePreset)}
                options={RECURRENCE_PRESETS.map((r) => ({
                  value: r.value,
                  label: r.label,
                }))}
                ariaLabel="חזרה"
              />
            </div>
            <button
              type="button"
              onClick={() => setAllDay((v) => !v)}
              aria-pressed={allDay}
              className="inline-flex items-center gap-2 text-[14px] font-medium text-[var(--color-fg)]"
            >
              {/* DOM[0] (icon) is at the visual RIGHT inside this button
                  in RTL flex, so the icon appears on the RIGHT of the
                  label per the design. */}
              <span
                aria-hidden="true"
                className={[
                  "grid h-5 w-5 place-items-center rounded-full transition-colors",
                  allDay
                    ? "bg-[var(--color-primary)] text-white"
                    : "border-2 border-[var(--color-border)] bg-white",
                ].join(" ")}
              >
                {allDay && (
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="m5 12 5 5 9-11" />
                  </svg>
                )}
              </span>
              <span>כל היום</span>
            </button>
          </div>

          {/* Busy / Free — event-only attribute per the spec. Default
              "busy" matches the historic implicit behavior. Cluster at
              the RTL start so the label + pill sit on the visual right. */}
          {mode === "event" && (
            <div className="flex items-center justify-start gap-2">
              <span className="text-[12.5px] font-medium text-[var(--color-fg-muted)]">
                סטטוס זמינות:
              </span>
              <div
                role="radiogroup"
                aria-label="סטטוס זמינות"
                className="inline-flex rounded-full bg-[var(--color-bg-soft)] p-0.5 ring-1 ring-[var(--color-border-soft)]"
              >
                {EVENT_AVAILABILITY_OPTIONS.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={availability === o.value}
                    onClick={() => setAvailability(o.value)}
                    className={[
                      "rounded-full px-4 py-1 text-[12.5px] font-semibold transition-colors",
                      availability === o.value
                        ? "bg-white text-[var(--color-primary-strong)] shadow-[0_1px_3px_rgba(15,17,21,0.08)]"
                        : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
                    ].join(" ")}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Task-mode-only: deadline date input. A soft-gray pill with a
              leading calendar-icon button matching the calendar selector
              below for visual rhythm. */}
          {mode === "task" && (
            <div className="flex items-center gap-2 rounded-xl bg-[var(--color-bg-soft)] pe-3 ps-1.5">
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  // Forward click to the underlying date input so users
                  // can also tap the icon box to open the picker.
                  const input = (e.currentTarget.parentElement
                    ?.querySelector("input[type=date]") as HTMLInputElement | null);
                  input?.showPicker?.();
                  input?.focus();
                }}
                aria-label="בחר תאריך יעד"
                className="grid h-9 w-9 place-items-center rounded-lg bg-white text-[var(--color-fg-muted)]"
              >
                <CalIconSmall />
              </button>
              <input
                type="date"
                value={deadlineDate}
                onChange={(e) => setDeadlineDate(e.target.value)}
                placeholder="הוספת תאריך יעד"
                className="h-11 flex-1 bg-transparent text-right text-[14px] font-medium text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)] [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-inner-spin-button]:hidden"
              />
            </div>
          )}

          {/* Event-only block: Google Meet attachment + participants +
              location/video-chat input. Placed BEFORE the calendar
              selector so the spec's "Calendar + Linked entity / Reminder"
              pair stays immediately above the description. */}
          {mode === "event" && (
            <>
              {/* Google Meet — collapsed "attach" row when not yet added;
                  becomes an active row with the generated link + copy +
                  dismiss buttons once attached. */}
              {meetLink ? (
                <div className="flex items-center justify-between gap-2 border-y border-[var(--color-border-soft)] py-2.5">
                  {/* Per design: the "Google Meet" label + URL sit at the
                      RIGHT (RTL start) and the action icon pack sits at
                      the LEFT (RTL end). DOM[0] = labels, DOM[1] = icons. */}
                  <div className="flex min-w-0 flex-col items-end">
                    <span className="text-[13.5px] font-semibold text-[var(--color-primary-strong)]">
                      הצטרפות באמצעות Google Meet
                    </span>
                    <span className="truncate text-[12px] text-[var(--color-fg-muted)]">
                      {meetLink.replace(/^https?:\/\//, "")}
                    </span>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard
                          ?.writeText(meetLink)
                          .catch(() => undefined);
                      }}
                      aria-label="העתק קישור"
                      className="grid h-7 w-7 place-items-center rounded-md text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]"
                    >
                      <CopyIcon />
                    </button>
                    <button
                      type="button"
                      onClick={() => setMeetLink(null)}
                      aria-label="הסר Meet"
                      className="grid h-7 w-7 place-items-center rounded-md text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]"
                    >
                      <XGlyph />
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    // Placeholder generator — real Meet creation will hit
                    // the Google Calendar API later. Format follows the
                    // standard meet.google.com/xxx-xxxx-xxx mask.
                    const seg = () =>
                      Math.random().toString(36).slice(2, 6);
                    setMeetLink(
                      `https://meet.google.com/${seg().slice(0, 3)}-${seg()}-${seg().slice(0, 3)}`,
                    );
                  }}
                  // Cluster at the RTL start (visual right). DOM[0] sits
                  // at the visual right, so the video icon comes first
                  // and the label follows to its left.
                  className="flex w-full items-center justify-start gap-2 border-y border-[var(--color-border-soft)] py-2.5 text-[13.5px] font-semibold text-[var(--color-primary-strong)] hover:underline"
                >
                  <VideoIcon />
                  <span>הצטרפות באמצעות Google Meet</span>
                </button>
              )}

              {/* Participants — soft pill with people icon prefix. */}
              <PillInputWithIcon
                value={participants}
                onChange={setParticipants}
                placeholder="הוסף משתתפים... (כתובות אימייל)"
                leadingIcon={<PeopleIcon />}
                noChevron
              />

              {/* Location / video chat — soft pill with video-camera icon. */}
              <PillInputWithIcon
                value={location}
                onChange={setLocation}
                placeholder="הוסף מיקום או שיחת וידאו"
                leadingIcon={<VideoIcon />}
                noChevron
              />
            </>
          )}

          {/* Calendar selector — modern Dropdown with a leading calendar
              icon. Sits immediately above the linked-entity / reminder
              row, both directly above the description per the design. */}
          <Dropdown
            value={calendarId}
            onChange={setCalendarId}
            leadingIcon={<CalIconSmall />}
            ariaLabel="יומן"
            options={calendars.map((c) => ({
              value: c.id,
              label: (
                <span className="inline-flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="inline-block h-2 w-2 rounded-full"
                    style={{ backgroundColor: c.color ?? "#5C4DFF" }}
                  />
                  {c.name}
                </span>
              ),
            }))}
          />

          {/* Linked entity + reminder — two soft pills side-by-side, the
              last row before the description. */}
          <div className="grid grid-cols-2 gap-2">
            <PillInputWithIcon
              value={linkedEntity}
              onChange={setLinkedEntity}
              placeholder="עסק/ה"
              leadingIcon={<BriefcaseIcon />}
            />
            <Dropdown
              value={String(reminderMinutes)}
              onChange={(v) => setReminderMinutes(Number(v))}
              leadingIcon={<BellIcon />}
              ariaLabel="תזכורת"
              options={REMINDER_PRESETS.map((r) => ({
                value: String(r.value),
                label: r.label,
              }))}
            />
          </div>

          {/* Description with character counter overlay. */}
          <div className="relative">
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value.slice(0, 2000))}
              placeholder="הוספת תיאור"
              rows={4}
              className="block w-full resize-y rounded-xl bg-[var(--color-bg-soft)] px-3 py-3 text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)]"
            />
            <span className="pointer-events-none absolute bottom-2 left-3 text-[11px] text-[var(--color-fg-subtle)]">
              {description.length}/2000
            </span>
          </div>
        </div>

        {/* Footer per design: black rounded submit on the LTR start
            (visual left), "ביטול" as a centered text link next to it,
            error inline at the visual right when present. */}
        <div className="flex items-center gap-4 px-6 pb-5 pt-2">
          {error && (
            <span className="text-[13px] font-medium text-[#FF2056]">
              {error}
            </span>
          )}
          <div className="flex flex-1 items-center justify-end gap-4">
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
              className="h-11 rounded-2xl bg-[#0F1115] px-6 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {mode === "task" ? "שמור משימה" : "שמור אירוע"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ===========================================================================
 * Small pill-style form controls — soft-gray rounded input with optional
 * leading icon. Used by the calendar / reminder / linked-entity rows to
 * match the design's rhythm (no visible border, light gray background,
 * inline leading icon, end chevron for selects).
 * ========================================================================= */

function PillInputWithIcon({
  value,
  onChange,
  placeholder,
  leadingIcon,
  noChevron = false,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  leadingIcon: React.ReactNode;
  /** Free-text pills (participants / location) omit the end chevron;
   *  dropdown-like pills (linked entity / reminder) include it. */
  noChevron?: boolean;
}) {
  return (
    <div className="relative">
      <div
        className={`flex h-11 items-center gap-2 rounded-xl bg-[var(--color-bg-soft)] ${noChevron ? "px-3" : "pe-9 ps-3"}`}
      >
        <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center text-[var(--color-fg-muted)]">
          {leadingIcon}
        </span>
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="min-w-0 flex-1 bg-transparent text-right text-[14px] font-medium text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)]"
        />
      </div>
      {!noChevron && (
        <ChevronDownGlyph className="pointer-events-none absolute inset-y-0 left-3 my-auto" />
      )}
    </div>
  );
}

function ChevronDownGlyph({ className = "" }: { className?: string }) {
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
      className={`shrink-0 text-[var(--color-fg-muted)] ${className}`}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function CalIconSmall() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="18" height="16" rx="2.5" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  );
}

function BriefcaseIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
    </svg>
  );
}

function PeopleIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function VideoIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m23 7-7 5 7 5z" />
      <rect x="1" y="5" width="15" height="14" rx="2" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function XGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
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
