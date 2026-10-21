"use client";

import * as React from "react";
import {
  type Calendar,
  type CustomRecurrenceRule,
  type EventAvailability,
  type RecurrencePreset,
  EVENT_AVAILABILITY_OPTIONS,
  RECURRENCE_PRESETS,
  REMINDER_PRESETS,
} from "@/lib/db/calendar-types";
import { SpinnerIcon } from "@/components/icons";
import { Dropdown } from "@/components/ui/Dropdown";
import { DatePicker } from "@/components/ui/DatePicker";
import { DatePickerField } from "@/components/ui/DatePickerField";
import {
  DEFAULT_EVENT_DURATION_MIN,
  defaultEventStart,
  isValidTimeRange,
  minutesToTime,
  parseTimeInput,
  shiftEndForNewStart,
} from "@/lib/calendar/event-time";
import type { Contact } from "@/lib/db/contact-types";
import { assignableMembers, type PersonOption } from "@/lib/db/team-types";
import { listActiveTeamMembersAction } from "@/app/dashboard/users/actions";
import { ConfirmDeleteDialog } from "@/components/dashboard/TasksView";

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
// Layout-only wrapper for the date pill — DatePickerField provides its
// own visual styling. We just give it room to grow.
const CLEAN_DATE_PILL_WRAP = "flex-1 min-w-0";

export type NewEventTaskInput = {
  title: string;
  description: string;
  dueDate: string | null;
  reminderMinutes: number;
  linkedEntity: string;
};

/* -------------------------------------------------------------------------
 * Custom-recurrence editor types
 * -----------------------------------------------------------------------
 * Surfaced via a secondary dialog when the user picks "מותאם אישית" in
 * the recurrence dropdown. The shape mirrors RRULE-style configuration —
 * interval + unit + (for weekly) days-of-week + end condition — but is
 * stored locally on the dialog for now; the server still receives the
 * literal `"custom"` recurrence preset and we'll wire the full rule
 * round-trip in a follow-up.
 * --------------------------------------------------------------------- */
type CustomRecurrenceUnit = "day" | "week" | "month" | "year";
type CustomRecurrenceEnd = "forever" | "on_date" | "after_count";

const CUSTOM_RECURRENCE_UNITS: { value: CustomRecurrenceUnit; label: string }[] =
  [
    { value: "day", label: "יום" },
    { value: "week", label: "שבוע" },
    { value: "month", label: "חודש" },
    { value: "year", label: "שנה" },
  ];

// Day index → short Hebrew label. Indexes match `Date.getDay()`:
// 0 = Sunday (א), 6 = Saturday (ש).
const HEBREW_DAY_SHORT = ["א'", "ב'", "ג'", "ד'", "ה'", "ו'", "ש'"];

export function NewEventDialog({
  calendars,
  contacts = [],
  initial,
  initialLinkedEntity = "",
  initialParticipants = "",
  initialMode = "event",
  initialValues,
  editingEventId,
  onDelete,
  googleConnected = false,
  onClose,
  onSave,
  onSaveTask,
  hideLinkedEntity = false,
}: {
  calendars: Calendar[];
  /** Internal contacts surfaced as autocomplete suggestions in the
   *  participants picker. Free-text email entries are still allowed —
   *  this list just gives users a quick path to add existing people
   *  by name instead of typing their email from memory. */
  contacts?: Contact[];
  /** Create-mode seed. `start` is normalised by defaultEventStart (a bare
   *  day at 00:00 becomes a sensible hour) unless `exact` — a clicked
   *  time slot, used verbatim even when it is the 00:00 row. */
  initial: { start: Date; exact?: boolean };
  /** Pre-filled value for the "linked entity" field. Used by the contact
   *  drawer's "Schedule Meeting" quick action so the new meeting is
   *  immediately tied to that contact's name. */
  initialLinkedEntity?: string;
  /** Pre-filled participants (comma-separated). Used by the contact
   *  drawer's "Schedule Meeting" quick action to auto-add the contact
   *  themselves as a participant — they're the person the meeting is
   *  being scheduled with. */
  initialParticipants?: string;
  /** Hide the "Linked Entity" pill. Set by callers that already know
   *  the link target (e.g. the contact drawer's "Schedule Meeting"
   *  quick action). The value still flows through `initialLinkedEntity`
   *  and submits with the event. */
  hideLinkedEntity?: boolean;
  /** Which mode the toggle starts in. Default "event". */
  initialMode?: "event" | "task";
  /** Spec 6.3 — edit mode. When supplied (alongside `editingEventId`),
   *  the dialog pre-fills every field from the existing event and the
   *  header reads "עריכת פגישה" instead of "פגישה חדשה". The save
   *  handler still routes through `onSave`; the parent checks
   *  `editingEventId` to decide create vs update. */
  initialValues?: {
    title?: string;
    description?: string;
    location?: string;
    linkedEntity?: string;
    calendarId?: string;
    startsAt?: string;
    endsAt?: string;
    allDay?: boolean;
    reminderMinutes?: number;
    recurrence?: RecurrencePreset;
    recurrenceRule?: CustomRecurrenceRule | null;
    availability?: EventAvailability;
    /** Existing Google Meet URL when editing an event that already has a
     *  conference room. Shown as a live "join" row. */
    meetLink?: string | null;
    /** Persisted attendee list (edit mode) — seeds the chip picker. */
    participants?: string[];
  };
  editingEventId?: string;
  /** Delete this event. Only supplied in edit mode; when omitted the delete
   *  button is hidden. The dialog confirms before calling it — undo is the
   *  caller's job, since only it holds the row snapshot needed to restore. */
  onDelete?: () => void;
  /** Whether Google Calendar is connected for this user. Real Meet rooms
   *  can only be provisioned through Google, so the "add Meet" affordance
   *  is disabled (with a hint) when this is false. */
  googleConnected?: boolean;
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
    recurrenceRule: CustomRecurrenceRule | null;
    availability: EventAvailability;
    /** True when the user asked to add a Google Meet room. The parent
     *  provisions it via the Calendar API on save. */
    addMeet: boolean;
    /** Attendee names / emails from the chip picker. */
    participants: string[];
  }) => Promise<{ error?: string } | void> | { error?: string } | void;
  /** Called when the user saves in "task" mode. When omitted the task
   *  toggle is hidden — the dialog stays event-only. */
  onSaveTask?: (
    input: NewEventTaskInput,
  ) => Promise<{ error?: string } | void> | { error?: string } | void;
}) {
  // Seed start/end from `initialValues` (edit mode) when present.
  // Create mode normalises `initial.start`: callers seed a bare day at
  // 00:00 from the month grid and the "יצירת אירוע" buttons, which used to
  // open the dialog at 00:00–01:00 — defaultEventStart turns that into the
  // next full hour (today) or 09:00 (other days), and keeps clicked slots.
  // Computed once: it reads the clock.
  const [{ seedStart, seedEndTime }] = React.useState(() => {
    const start = initialValues?.startsAt
      ? new Date(initialValues.startsAt)
      : initial.exact
        ? new Date(initial.start)
        : defaultEventStart(initial.start);
    const startMin = start.getHours() * 60 + start.getMinutes();
    // Same-day end: +1h, clamped to 23:59 (setHours(+1) on a 23:00 start
    // used to wrap to "00:00" — an end before the start).
    const endTime = initialValues?.endsAt
      ? toTimeInput(new Date(initialValues.endsAt))
      : minutesToTime(startMin + DEFAULT_EVENT_DURATION_MIN);
    return { seedStart: start, seedEndTime: endTime };
  });
  const isEdit = !!editingEventId;
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);

  const [title, setTitle] = React.useState(initialValues?.title ?? "");
  const [description, setDescription] = React.useState(
    initialValues?.description ?? "",
  );
  const [location, setLocation] = React.useState(initialValues?.location ?? "");
  const [linkedEntity, setLinkedEntity] = React.useState(
    initialValues?.linkedEntity ?? initialLinkedEntity,
  );
  const [calendarId, setCalendarId] = React.useState(
    initialValues?.calendarId ?? calendars[0]?.id ?? "",
  );
  const [dateStr, setDateStr] = React.useState(toDateInput(seedStart));
  const [startTime, setStartTime] = React.useState(toTimeInput(seedStart));
  const [endTime, setEndTime] = React.useState(seedEndTime);
  // Moving the start drags the end along, keeping the meeting's length —
  // the old picker left a 10:00–11:00 meeting at 14:00–11:00.
  const changeStartTime = (next: string) => {
    setEndTime((prevEnd) => shiftEndForNewStart(startTime, prevEnd, next));
    setStartTime(next);
  };
  const [allDay, setAllDay] = React.useState(initialValues?.allDay ?? false);
  // Live hint on the end field; submit() still enforces the same rule.
  const timeRangeInvalid = !allDay && !isValidTimeRange(startTime, endTime);
  const [reminderMinutes, setReminderMinutes] = React.useState(
    initialValues?.reminderMinutes ?? 30,
  );
  const [recurrence, setRecurrence] = React.useState<RecurrencePreset>(
    initialValues?.recurrence ?? "none",
  );
  // Custom recurrence config — surfaced via a secondary dialog when the
  // user selects "מותאם אישית" in the recurrence dropdown. Defaults
  // match a typical "every 1 week on the selected day forever" rule.
  const [customRecurrenceOpen, setCustomRecurrenceOpen] = React.useState(false);
  const seedRule = initialValues?.recurrenceRule;
  const [customInterval, setCustomInterval] = React.useState(
    seedRule?.interval ?? 1,
  );
  const [customUnit, setCustomUnit] = React.useState<CustomRecurrenceUnit>(
    seedRule?.unit ?? "week",
  );
  const [customDays, setCustomDays] = React.useState<number[]>(() =>
    seedRule?.days && seedRule.days.length > 0
      ? seedRule.days
      : [seedStart.getDay()],
  );
  const [customEndType, setCustomEndType] = React.useState<CustomRecurrenceEnd>(
    seedRule?.endType ?? "forever",
  );
  const [customEndDate, setCustomEndDate] = React.useState<string>(
    seedRule?.endDate?.slice(0, 10) ?? "",
  );
  const [customEndCount, setCustomEndCount] = React.useState(
    seedRule?.endCount ?? 13,
  );
  // Busy / Free attribute per the spec. Defaults to "busy" — the historic
  // behavior. Only meaningful for events; tasks don't carry it.
  const [availability, setAvailability] = React.useState<EventAvailability>(
    initialValues?.availability ?? "busy",
  );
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
  // In edit mode, seed participants from the event's linkedEntity
  // string (current storage format) so chips render immediately.
  const [participants, setParticipants] = React.useState<string>(
    initialValues?.participants && initialValues.participants.length > 0
      ? initialValues.participants.join(", ")
      : (initialValues?.linkedEntity ?? initialParticipants),
  );
  // Google Meet — real link comes back from Google on save. `meetLink`
  // holds an already-provisioned URL (edit mode); `addMeet` is the intent
  // flag for a NOT-yet-created room (the link is generated by Google when
  // the parent saves the event through the Calendar API).
  const [meetLink] = React.useState<string | null>(
    initialValues?.meetLink ?? null,
  );
  const [addMeet, setAddMeet] = React.useState(false);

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
      setError("שעת הסיום חייבת להיות אחרי שעת ההתחלה");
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
      recurrenceRule:
        recurrence === "custom"
          ? {
              interval: customInterval,
              unit: customUnit,
              days: customDays,
              endType: customEndType,
              endDate:
                customEndType === "on_date" ? customEndDate || null : null,
              endCount:
                customEndType === "after_count" ? customEndCount : null,
            }
          : null,
      availability,
      addMeet,
      participants: participants
        .split(/[,;]/)
        .map((p) => p.trim())
        .filter(Boolean),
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
        className="dialog-anim-card flex max-h-[92dvh] w-full max-w-[460px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
          <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
            {isEdit ? "עריכת פגישה" : "אירוע חדש"}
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

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-5 sm:px-6">
          {/* Mode toggle: אירוע ↔ משימה. Sits on the RTL start (visual
              right) per the design. Only rendered when the parent supplied
              an onSaveTask handler; without it the dialog stays event-only
              and the toggle would be a dead control. */}
          {/* Edit mode hides the event/task toggle — an existing event
              can't morph into a task. */}
          {onSaveTask && !isEdit && (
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
          {/* Date + time row (BUG-010). The date keeps the project-wide
              picker popover; start and end are plain typeable time fields
              — any minute (10:15, 14:47), not just the old half-hour slot
              list. On phones the date takes its own line so both time
              fields stay wide enough to tap. */}
          <div className="flex flex-wrap items-center gap-2">
            <div className={`${CLEAN_DATE_PILL_WRAP} basis-full sm:basis-0`}>
              <DatePickerField
                value={dateStr || null}
                withTime={false}
                hideTimeToggle
                onChange={(iso) => {
                  // Date-only: the time lives in the fields beside it.
                  setDateStr(iso ? iso.split("T")[0] : "");
                }}
                placeholder="בחר תאריך"
                ariaLabel="תאריך"
              />
            </div>
            {!allDay && (
              <div className="flex flex-1 items-center gap-2 sm:flex-none">
                <TimeTextField
                  value={startTime}
                  onCommit={changeStartTime}
                  ariaLabel="שעת התחלה"
                />
                <span
                  aria-hidden="true"
                  className="text-[14px] text-[var(--color-fg-subtle)]"
                >
                  -
                </span>
                <TimeTextField
                  value={endTime}
                  onCommit={setEndTime}
                  ariaLabel="שעת סיום"
                  invalid={timeRangeInvalid}
                />
              </div>
            )}
          </div>
          {timeRangeInvalid && (
            <p role="alert" className="text-[12.5px] font-medium text-[#FF2056]">
              שעת הסיום חייבת להיות אחרי שעת ההתחלה
            </p>
          )}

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
                onChange={(v) => {
                  const next = v as RecurrencePreset;
                  setRecurrence(next);
                  // Opening the custom-recurrence editor as soon as
                  // the user picks "מותאם אישית" lets them configure
                  // the rule without an extra "set up" click.
                  if (next === "custom") setCustomRecurrenceOpen(true);
                }}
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

          {/* (Busy / Free moved into the bottom row next to the
              reminder dropdown — see below — so it shares the same
              chrome and lives in the same grid as the rest of the
              two-column controls.) */}

          {/* Task-mode-only: deadline date input. Uses the project-wide
              DatePickerField so it matches every other date picker
              across the app. */}
          {mode === "task" && (
            <DatePickerField
              value={deadlineDate || null}
              onChange={(iso) => setDeadlineDate(iso ?? "")}
              placeholder="הוספת תאריך יעד"
              className="inline-flex h-11 w-full items-center justify-between gap-2 rounded-xl bg-[var(--color-bg-soft)] px-3 text-[14px] font-medium text-[var(--color-fg)] outline-none disabled:opacity-50"
            />
          )}

          {/* Event-only block: Google Meet attachment + participants +
              location/video-chat input. Placed BEFORE the calendar
              selector so the spec's "Calendar + Linked entity / Reminder"
              pair stays immediately above the description. */}
          {mode === "event" && (
            <>
              {/* Google Meet. Three states:
                  1. An already-provisioned link (edit mode) → live "join"
                     row with open + copy.
                  2. Pending (`addMeet`) → the room will be created by
                     Google on save; show a pending row with cancel.
                  3. Not attached → attach button, gated on a connected
                     Google Calendar (real rooms require the Calendar API). */}
              {meetLink ? (
                <div className="flex items-center justify-between gap-2 border-y border-[var(--color-border-soft)] py-2.5">
                  <div className="flex min-w-0 flex-col items-end">
                    <span className="text-[13.5px] font-semibold text-[var(--color-primary-strong)]">
                      הצטרפות באמצעות Google Meet
                    </span>
                    <span className="truncate text-[12px] text-[var(--color-fg-muted)]">
                      {meetLink.replace(/^https?:\/\//, "")}
                    </span>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <a
                      href={meetLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="הצטרף לפגישה"
                      className="grid h-7 w-7 place-items-center rounded-md text-[var(--color-primary-strong)] hover:bg-[var(--color-bg-soft)]"
                    >
                      <VideoIcon />
                    </a>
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
                  </div>
                </div>
              ) : addMeet ? (
                <div className="flex items-center justify-between gap-2 border-y border-[var(--color-border-soft)] py-2.5">
                  <div className="flex min-w-0 flex-col items-end">
                    <span className="text-[13.5px] font-semibold text-[var(--color-primary-strong)]">
                      הצטרפות באמצעות Google Meet
                    </span>
                    <span className="truncate text-[12px] text-[var(--color-fg-muted)]">
                      קישור ייווצר אוטומטית בעת השמירה
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAddMeet(false)}
                    aria-label="הסר Meet"
                    className="grid h-7 w-7 place-items-center rounded-md text-[var(--color-fg-muted)] hover:bg-[var(--color-bg-soft)]"
                  >
                    <XGlyph />
                  </button>
                </div>
              ) : googleConnected ? (
                <button
                  type="button"
                  onClick={() => setAddMeet(true)}
                  // Cluster at the RTL start (visual right). DOM[0] sits
                  // at the visual right, so the video icon comes first
                  // and the label follows to its left.
                  className="flex w-full items-center justify-start gap-2 border-y border-[var(--color-border-soft)] py-2.5 text-[13.5px] font-semibold text-[var(--color-primary-strong)] hover:underline"
                >
                  <VideoIcon />
                  <span>הוספת שיחת Google Meet</span>
                </button>
              ) : (
                <div
                  className="flex w-full items-center justify-start gap-2 border-y border-[var(--color-border-soft)] py-2.5 text-[13.5px] font-medium text-[var(--color-fg-muted)]"
                  title="חבר את Google Calendar כדי להוסיף שיחת Meet אמיתית"
                >
                  <VideoIcon />
                  <span>חבר את Google Calendar כדי להוסיף Meet</span>
                </div>
              )}

              {/* Participants — chip picker that mixes internal
                  contacts (autocomplete from `contacts`) and external
                  emails (any free-text email, added on Enter / blur).
                  Selected participants render as chips with an "X" to
                  remove. The picker writes back a comma-separated
                  string so the rest of the dialog (and the server
                  payload) treats it identically to the old text input. */}
              <ParticipantsChipPicker
                value={participants}
                onChange={setParticipants}
                contacts={contacts}
                placeholder="הוסף משתתפים... (כתובות אימייל)"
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

          {/* Busy/Free + reminder — two soft pills side-by-side, the
              last row before the description. Replaces what used to be
              the standalone "linked entity" pill: callers that need to
              link the event to a customer now do it via the parent
              surface (the contact drawer pre-fills `linkedEntity`
              through `initialLinkedEntity`, so the value still flows
              with the submit payload — it just isn't editable inside
              this dialog anymore). */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {mode === "event" && (
              <Dropdown
                value={availability}
                onChange={(v) => setAvailability(v as EventAvailability)}
                leadingIcon={<BriefcaseIcon />}
                ariaLabel="סטטוס זמינות"
                options={EVENT_AVAILABILITY_OPTIONS.map((o) => ({
                  value: o.value,
                  label: o.label,
                }))}
              />
            )}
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
        <div className="flex items-center gap-4 px-4 pb-5 pt-2 sm:px-6">
          {/* Deliberately at the opposite end from "עדכן/שמור" so a
              destructive action is never adjacent to the one users click
              reflexively. Edit mode only — there is nothing to delete
              while creating. */}
          {isEdit && onDelete && (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              className="text-[14px] font-medium text-[#FF2056] transition-colors hover:underline"
            >
              מחיקה
            </button>
          )}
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
              aria-busy={submitting || undefined}
              className="relative h-11 rounded-2xl bg-[#0F1115] px-6 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <span className={submitting ? "invisible" : ""}>
                {mode === "task"
                  ? "שמור משימה"
                  : isEdit
                    ? "עדכן פגישה"
                    : "שמור אירוע"}
              </span>
              {submitting && (
                <span
                  aria-hidden="true"
                  className="absolute inset-0 grid place-items-center"
                >
                  <SpinnerIcon size={18} />
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {customRecurrenceOpen && (
        <CustomRecurrenceDialog
          interval={customInterval}
          unit={customUnit}
          days={customDays}
          endType={customEndType}
          endDate={customEndDate}
          endCount={customEndCount}
          onChange={(next) => {
            setCustomInterval(next.interval);
            setCustomUnit(next.unit);
            setCustomDays(next.days);
            setCustomEndType(next.endType);
            setCustomEndDate(next.endDate);
            setCustomEndCount(next.endCount);
          }}
          onClose={() => setCustomRecurrenceOpen(false)}
          onCancel={() => {
            // Cancel reverts the recurrence preset back to "none" so
            // the user isn't left with an unconfigured "custom" rule.
            setRecurrence("none");
            setCustomRecurrenceOpen(false);
          }}
        />
      )}

      {confirmingDelete && onDelete && (
        <ConfirmDeleteDialog
          title={mode === "task" ? "מחיקת משימה" : "מחיקת אירוע"}
          message={
            mode === "task"
              ? "האם למחוק את המשימה? היא תועבר לסל המחזור ותישמר בו 30 יום."
              : "האם למחוק את האירוע? הוא יועבר לסל המחזור ויישמר בו 30 יום."
          }
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={() => {
            setConfirmingDelete(false);
            // Close first: the caller removes the row and shows the undo
            // toast, and leaving an edit dialog open over a deleted event
            // would let the user "save" it back into existence.
            onClose();
            onDelete();
          }}
        />
      )}
    </div>
  );
}

/**
 * Typeable "HH:MM" field for the event start/end (BUG-010). Replaces the
 * half-hour dropdown: people type the exact time. Accepts "10:15", "1015",
 * "9", "9.30" (see parseTimeInput) — the iOS numeric keypad has no colon,
 * hence the digit-only forms. A complete 4-digit / HH:MM entry commits as
 * you type, so the end field follows the start immediately; anything else
 * commits on blur / Enter, and an unparseable entry reverts.
 */
function TimeTextField({
  value,
  onCommit,
  ariaLabel,
  invalid = false,
}: {
  value: string;
  onCommit: (next: string) => void;
  ariaLabel: string;
  invalid?: boolean;
}) {
  const [draft, setDraft] = React.useState(value);
  // Re-sync when the value changes from outside (start moved → end shifted).
  const [seen, setSeen] = React.useState(value);
  if (value !== seen) {
    setSeen(value);
    setDraft(value);
  }

  const commit = () => {
    const parsed = parseTimeInput(draft);
    if (parsed) {
      setDraft(parsed);
      if (parsed !== value) onCommit(parsed);
    } else {
      setDraft(value);
    }
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      enterKeyHint="done"
      dir="ltr"
      maxLength={5}
      value={draft}
      placeholder="--:--"
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^\d:.,]/g, "");
        setDraft(raw);
        if (/^\d{1,2}[:.,]\d{2}$/.test(raw) || /^\d{4}$/.test(raw)) {
          const parsed = parseTimeInput(raw);
          if (parsed && parsed !== value) onCommit(parsed);
        }
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
      onFocus={(e) => e.currentTarget.select()}
      className={[
        "h-11 w-full min-w-0 rounded-xl bg-[var(--color-bg-soft)] px-2 text-center text-[16px] font-medium tabular-nums text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-subtle)] focus:ring-2 sm:w-[84px] sm:text-[14px]",
        invalid
          ? "ring-2 ring-[#FF2056] focus:ring-[#FF2056]"
          : "focus:ring-[var(--color-primary)]",
      ].join(" ")}
    />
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

/* =========================================================================
 * Custom recurrence dialog
 * -------------------------------------------------------------------------
 * Opens on top of the main NewEventDialog when the user picks
 * "מותאם אישית" from the recurrence dropdown. Lets them configure:
 *   - Repeat interval ("every N {day|week|month|year}")
 *   - Days-of-week pills (relevant when unit === "week")
 *   - End condition: forever / on a specific date / after N occurrences
 *
 * State is lifted into the parent dialog so the configured rule survives
 * close/re-open and ships with the event payload.
 * ======================================================================= */
function CustomRecurrenceDialog({
  interval,
  unit,
  days,
  endType,
  endDate,
  endCount,
  onChange,
  onClose,
  onCancel,
}: {
  interval: number;
  unit: CustomRecurrenceUnit;
  days: number[];
  endType: CustomRecurrenceEnd;
  endDate: string;
  endCount: number;
  onChange: (next: {
    interval: number;
    unit: CustomRecurrenceUnit;
    days: number[];
    endType: CustomRecurrenceEnd;
    endDate: string;
    endCount: number;
  }) => void;
  onClose: () => void;
  onCancel: () => void;
}) {
  // Local drafts let the user iterate without committing on every
  // keystroke; we flush via onChange when the user clicks "סיום".
  const [draftInterval, setDraftInterval] = React.useState(interval);
  const [draftUnit, setDraftUnit] = React.useState(unit);
  const [draftDays, setDraftDays] = React.useState<number[]>(days);
  const [draftEndType, setDraftEndType] = React.useState(endType);
  const [draftEndDate, setDraftEndDate] = React.useState(endDate);
  // Anchor rect for the modern DatePicker popover (date-only, no time).
  // Stored once on first open so the popover survives re-renders without
  // jumping. Cleared on close.
  const [endDateAnchor, setEndDateAnchor] = React.useState<DOMRect | null>(
    null,
  );
  const endDateBtnRef = React.useRef<HTMLButtonElement | null>(null);
  const [draftEndCount, setDraftEndCount] = React.useState(endCount);

  const toggleDay = (i: number) => {
    setDraftDays((prev) =>
      prev.includes(i) ? prev.filter((d) => d !== i) : [...prev, i].sort(),
    );
  };

  const commit = () => {
    onChange({
      interval: Math.max(1, draftInterval),
      unit: draftUnit,
      days: draftDays,
      endType: draftEndType,
      endDate: draftEndDate,
      endCount: Math.max(1, draftEndCount),
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="תדירות מותאמת אישית"
      onMouseDown={onCancel}
      className="dialog-anim-backdrop fixed inset-0 z-[110] flex items-center justify-center bg-black/40 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onMouseDown={(e) => e.stopPropagation()}
        className="dialog-anim-card flex max-h-[92dvh] w-[440px] max-w-[92vw] flex-col overflow-hidden rounded-3xl bg-white shadow-[0_24px_60px_rgba(15,17,21,0.28)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--color-border-soft)] px-4 py-5 sm:px-6">
          <h2 className="text-[16px] font-bold text-[var(--color-fg)]">
            תדירות מותאמת אישית
          </h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="סגור"
            className="grid h-8 w-8 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
          >
            <CloseGlyph />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-6">
          {/* Repeat every N {unit} */}
          <div className="flex items-center justify-between gap-4">
            <span className="text-[13px] font-semibold text-[var(--color-fg)]">
              חזרה כל:
            </span>
            <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
              <SpinnerNumber
                value={draftInterval}
                onChange={(n) => setDraftInterval(n)}
                min={1}
              />
              <div className="w-[200px]">
                <Dropdown
                  value={draftUnit}
                  onChange={(v) => setDraftUnit(v as CustomRecurrenceUnit)}
                  options={CUSTOM_RECURRENCE_UNITS.map((u) => ({
                    value: u.value,
                    label: u.label,
                  }))}
                  ariaLabel="יחידת זמן"
                />
              </div>
            </div>
          </div>

          {/* Days of week — only meaningful for weekly recurrence */}
          {draftUnit === "week" && (
            <div className="space-y-2">
              <span className="block text-[13px] font-semibold text-[var(--color-fg)]">
                חזרה בימים
              </span>
              {/* DOM order matches the design: Sunday (א) first → Saturday
                  (ש) last. With RTL flex, DOM[0] sits at the visual
                  right (א) and DOM[6] at the visual left (ש). */}
              <div className="flex flex-wrap items-center justify-end gap-2">
                {HEBREW_DAY_SHORT.map((label, idx) => {
                  const active = draftDays.includes(idx);
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => toggleDay(idx)}
                      aria-pressed={active}
                      className={[
                        "grid h-9 w-9 place-items-center rounded-xl text-[13px] font-semibold transition-colors",
                        active
                          ? "bg-[var(--color-primary)] text-white"
                          : "bg-[var(--color-bg-soft)] text-[var(--color-fg)] hover:bg-[var(--color-border-soft)]",
                      ].join(" ")}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* End condition */}
          <div className="space-y-3">
            <span className="block text-[13px] font-semibold text-[var(--color-fg)]">
              סיום
            </span>

            <EndRow
              checked={draftEndType === "forever"}
              onSelect={() => setDraftEndType("forever")}
              label="כל הזמן"
            />

            <EndRow
              checked={draftEndType === "on_date"}
              onSelect={() => setDraftEndType("on_date")}
              label="בתאריך"
            >
              {/* Modern, date-only picker. The button mimics a regular
                  pill input — click to open the calendar popover, pick
                  a day, value formats as DD/MM/YYYY. No time component
                  is offered (DatePicker's clock toggle defaults to off
                  and the user can't flip it through this surface). */}
              <button
                ref={endDateBtnRef}
                type="button"
                onClick={() => {
                  setDraftEndType("on_date");
                  setEndDateAnchor(
                    endDateBtnRef.current?.getBoundingClientRect() ?? null,
                  );
                }}
                className="flex h-11 w-full items-center justify-between gap-2 rounded-xl bg-[var(--color-bg-soft)] px-3 text-right text-[14px] font-medium text-[var(--color-fg)] outline-none disabled:opacity-50"
              >
                <span
                  className={
                    draftEndDate
                      ? "font-semibold text-[var(--color-fg)]"
                      : "text-[var(--color-fg-subtle)]"
                  }
                >
                  {draftEndDate
                    ? formatDateDisplay(draftEndDate)
                    : "בחר תאריך"}
                </span>
                <CalendarPillGlyph />
              </button>
              {endDateAnchor && (
                <DatePicker
                  value={draftEndDate || null}
                  anchorRect={endDateAnchor}
                  // Date-only surface — the clock toggle is suppressed
                  // so users can't accidentally attach a time to the
                  // recurrence's end date.
                  hideTimeToggle
                  onChange={(iso) => {
                    if (iso !== null) setDraftEndDate(iso);
                  }}
                  onClose={() => setEndDateAnchor(null)}
                />
              )}
            </EndRow>

            <EndRow
              checked={draftEndType === "after_count"}
              onSelect={() => setDraftEndType("after_count")}
              label="אחרי"
            >
              {/* Single combined pill — see SpinnerNumber's "suffix"
                  mode. Reading right-to-left:
                    `[13] [מופעים] [↑↓]` */}
              <SpinnerNumber
                value={draftEndCount}
                onChange={(n) => setDraftEndCount(n)}
                min={1}
                suffixLabel="מופעים"
              />
            </EndRow>
          </div>
        </div>

        {/* Footer — primary "סיום" on the visual left, secondary "ביטול"
            to its right. Reading right-to-left: ביטול → סיום. */}
        <div className="flex items-center justify-end gap-4 border-t border-[var(--color-border-soft)] px-4 py-4 sm:px-6">
          <button
            type="button"
            onClick={onCancel}
            className="text-[14px] font-medium text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
          >
            ביטול
          </button>
          <button
            type="button"
            onClick={commit}
            className="rounded-xl bg-[#0F1115] px-5 py-2 text-[14px] font-semibold text-white transition-opacity hover:opacity-90"
          >
            סיום
          </button>
        </div>
      </div>
    </div>
  );
}

/** Number input with stacked up/down arrows. Two render modes:
 *
 *  - Without `suffixLabel`: a small two-piece control — number cell on
 *    the right + arrow stack on its left. Used for "חזרה כל:" where
 *    the unit dropdown sits beside the spinner separately.
 *  - With `suffixLabel`: ONE combined pill containing, right-to-left,
 *    `[number] [suffix label] [arrows]`. Matches the design's
 *    "אחרי [arrows][מופעים][13]" layout. */
function SpinnerNumber({
  value,
  onChange,
  min = 1,
  suffixLabel,
}: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  /** When provided, the whole control renders as one combined pill
   *  with the label inline between the number and the arrows. */
  suffixLabel?: string;
}) {
  const arrowStack = (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={() => onChange(value + 1)}
        aria-label="הגדל"
        className="grid h-4 w-5 place-items-center rounded text-[var(--color-fg-muted)] transition-colors hover:bg-white/60 hover:text-[var(--color-fg)]"
      >
        <SpinnerArrowGlyph direction="up" />
      </button>
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - 1))}
        aria-label="הקטן"
        className="grid h-4 w-5 place-items-center rounded text-[var(--color-fg-muted)] transition-colors hover:bg-white/60 hover:text-[var(--color-fg)]"
      >
        <SpinnerArrowGlyph direction="down" />
      </button>
    </div>
  );
  if (suffixLabel) {
    // Single-pill mode. DOM order: [number, suffix, arrows] so RTL flex
    // puts the number flush at the right, the suffix label in the
    // middle (flex-1, faded color like a unit hint), and the arrow
    // stack at the visual left edge of the pill.
    return (
      <div className="flex h-11 w-full items-center gap-3 rounded-xl bg-[var(--color-bg-soft)] px-3">
        <input
          type="number"
          value={value}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n)) onChange(Math.max(min, n));
          }}
          min={min}
          className="w-12 shrink-0 bg-transparent text-right text-[14px] font-semibold text-[var(--color-fg)] outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:hidden [&::-webkit-outer-spin-button]:hidden"
        />
        <span className="min-w-0 flex-1 truncate text-right text-[13px] text-[var(--color-fg-subtle)]">
          {suffixLabel}
        </span>
        {arrowStack}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1">
      <input
        type="number"
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(Math.max(min, n));
        }}
        min={min}
        className="h-11 w-14 rounded-xl bg-[var(--color-bg-soft)] text-center text-[14px] font-semibold text-[var(--color-fg)] outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:hidden [&::-webkit-outer-spin-button]:hidden"
      />
      {arrowStack}
    </div>
  );
}

function SpinnerArrowGlyph({ direction }: { direction: "up" | "down" }) {
  return (
    <svg
      width="9"
      height="6"
      viewBox="0 0 12 8"
      fill="currentColor"
      aria-hidden="true"
      className={direction === "down" ? "rotate-180" : ""}
    >
      <path d="M6 0 0 7h12L6 0Z" />
    </svg>
  );
}

/** One row in the "סיום" section. Layout reading right-to-left:
 *    `[radio] [label] ............... [inline control]`
 *
 *  DOM order:
 *    [0] radio  → visual right (RTL start)
 *    [1] label  → just to its left (fixed-width cell so different
 *                  label strings don't shift the inline control's
 *                  start position from row to row)
 *    [2] control (optional, flex-1) → visual left (RTL end)
 *
 *  The control sits ON THE SAME ROW as the radio + label so the
 *  layout reads like a single line of options, matching the design.
 *  Tap anywhere on the radio or label to flip the row's selection;
 *  the control has its own click handler. */
function EndRow({
  checked,
  onSelect,
  label,
  children,
}: {
  checked: boolean;
  onSelect: () => void;
  label: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={onSelect}
        className="flex shrink-0 items-center gap-3"
      >
        <span
          aria-hidden="true"
          className={[
            "grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 transition-colors",
            checked
              ? "border-[var(--color-primary)]"
              : "border-[var(--color-border)]",
          ].join(" ")}
        >
          {checked && (
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--color-primary)]" />
          )}
        </span>
        {/* Fixed-width label cell keeps every row's child-control left
            edge in the same column regardless of the label's text
            length (e.g. "בתאריך" vs "אחרי"). */}
        <span className="w-16 text-right text-[13px] font-medium text-[var(--color-fg)]">
          {label}
        </span>
      </button>
      {children && <div className="min-w-0 flex-1">{children}</div>}
    </div>
  );
}

/** Format an ISO yyyy-mm-dd as DD/MM/YYYY for the pill button label. */
function formatDateDisplay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/** Small calendar icon for the date pill — visual cue that the
 *  control opens a calendar popover. */
function CalendarPillGlyph() {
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
      className="text-[var(--color-fg-muted)]"
    >
      <rect x="3" y="5" width="18" height="16" rx="2.5" />
      <path d="M8 3v4M16 3v4M3 10h18" />
    </svg>
  );
}

function CloseGlyph() {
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
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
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

/* -------------------------------------------------------------------------
 * Participants chip picker
 * -----------------------------------------------------------------------
 * Replaces the original plain-text participants input. Each chip is either
 * an internal contact (matched against the `contacts` prop on add) or a
 * free-text email/name that the user typed. The picker:
 *
 *   - Stores its state as a `string` (comma-separated) so the existing
 *     event payload format is unchanged.
 *   - Splits / re-joins around `,` whenever the parent value mutates so
 *     external resets (initial seed, "save & new" reuse, etc.) still
 *     populate the chips correctly.
 *   - Shows a dropdown of contact suggestions when the user types and
 *     there are matches. Enter / clicking a row commits an entry.
 *   - Falls back to the typed text as a free-form chip (intended for
 *     external email addresses) if Enter is pressed without a contact
 *     match, OR on blur if the field has content.
 * --------------------------------------------------------------------- */
/** A pickable participant: a colleague or a CRM contact, normalised so the
 *  list can mix both. `label` is what becomes the chip. */
type ParticipantSuggestion = {
  key: string;
  label: string;
  name: string;
  email: string;
  isTeamMember: boolean;
};

function ParticipantsChipPicker({
  value,
  onChange,
  contacts,
  placeholder,
}: {
  value: string;
  onChange: (next: string) => void;
  contacts: Contact[];
  placeholder?: string;
}) {
  const items = React.useMemo(
    () =>
      value
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    [value],
  );
  const [query, setQuery] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  // Colleagues are participants too. The picker only ever searched contacts,
  // so there was no way to put a teammate on an event — only customers and
  // leads. Fetched here rather than threaded through every caller, matching
  // how the tasks assignee picker sources the same roster.
  const [teamMembers, setTeamMembers] = React.useState<PersonOption[]>([]);
  React.useEffect(() => {
    let live = true;
    void listActiveTeamMembersAction().then((m) => {
      if (live) setTeamMembers(assignableMembers(m));
    });
    return () => {
      live = false;
    };
  }, []);

  // Click-outside closes the suggestion dropdown.
  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [open]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [] as ParticipantSuggestion[];
    // Skip contacts already added (matched via either their name or
    // their email, both of which can end up as the chip label).
    // The filter matches ONLY name + email — company isn't searched
    // because it leads to confusing "why did this row appear?"
    // results (the user expects participants to be searched by their
    // own identity, not by who they work for).
    const taken = new Set(items.map((it) => it.toLowerCase()));

    const usable = (name: string, email: string) => {
      const nameKey = name.trim().toLowerCase();
      const emailKey = email.trim().toLowerCase();
      if (nameKey && taken.has(nameKey)) return false;
      if (emailKey && taken.has(emailKey)) return false;
      return nameKey.includes(q) || (!!emailKey && emailKey.includes(q));
    };

    const out: ParticipantSuggestion[] = [];
    // Colleagues first: on a shared calendar they are the likelier pick, and
    // it makes the new capability visible instead of buried under customers.
    for (const m of teamMembers) {
      if (!usable(m.fullName, m.email)) continue;
      out.push({
        key: `member-${m.id}`,
        label: m.fullName.trim() || m.email.trim(),
        name: m.fullName.trim() || m.email.trim(),
        email: m.email.trim(),
        isTeamMember: true,
      });
    }
    // Same person can exist as both a colleague and a contact row.
    const memberEmails = new Set(
      out.map((o) => o.email.toLowerCase()).filter(Boolean),
    );
    for (const c of contacts) {
      const email = c.email?.trim() ?? "";
      if (email && memberEmails.has(email.toLowerCase())) continue;
      if (!usable(c.fullName, email)) continue;
      out.push({
        key: `contact-${c.id}`,
        label: c.fullName.trim(),
        name: c.fullName.trim(),
        email,
        isTeamMember: false,
      });
    }
    return out.slice(0, 8);
  }, [query, contacts, teamMembers, items]);

  const addItem = (label: string) => {
    const t = label.trim();
    if (!t) return;
    const tLower = t.toLowerCase();
    const itemsLower = items.map((i) => i.toLowerCase());
    // Plain-string duplicate (same exact chip already exists).
    if (itemsLower.includes(tLower)) {
      setQuery("");
      return;
    }
    // Cross-identifier duplicate: the same contact is already in the
    // chip list under their OTHER identifier. e.g. `Aiden lee` is in
    // the list and the user now types `codehealer55@gmail.com`
    // (Aiden's email) — the email and the name resolve to the same
    // person, so adding the email would surface a misleading second
    // chip. We look the typed text up in the contacts list and, if it
    // matches a contact, also forbid the case where that contact's
    // OTHER identifier is already in the chip list.
    const matched = contacts.find((c) => {
      const nameKey = c.fullName.trim().toLowerCase();
      const emailKey = c.email?.trim().toLowerCase() ?? "";
      return nameKey === tLower || emailKey === tLower;
    });
    if (matched) {
      const nameKey = matched.fullName.trim().toLowerCase();
      const emailKey = matched.email?.trim().toLowerCase() ?? "";
      if (
        itemsLower.includes(nameKey) ||
        (emailKey && itemsLower.includes(emailKey))
      ) {
        setQuery("");
        return;
      }
    }
    onChange([...items, t].join(", "));
    setQuery("");
    inputRef.current?.focus();
  };

  /** Add the typed text as an EXTERNAL participant. External entries
   *  must be valid-looking email addresses; otherwise the input keeps
   *  the raw text so the user can finish typing or correct typos. */
  const tryAddExternal = (text: string) => {
    const t = text.trim();
    if (!t) return;
    if (!isLikelyEmail(t)) return;
    addItem(t);
  };

  const removeAt = (idx: number) => {
    onChange(items.filter((_, i) => i !== idx).join(", "));
  };

  return (
    <div ref={wrapRef} className="relative">
      <div
        onClick={() => {
          inputRef.current?.focus();
          setOpen(true);
        }}
        className="flex min-h-11 w-full flex-wrap items-center gap-1.5 rounded-xl bg-[var(--color-bg-soft)] px-3 py-1.5 text-[14px] focus-within:ring-1 focus-within:ring-[var(--color-primary)]"
      >
        {/* People icon FIRST in DOM → visual right (RTL start). Chips
            and the typing input flow to its visual left. */}
        <span
          className="shrink-0 text-[var(--color-fg-muted)]"
          aria-hidden="true"
        >
          <PeopleIcon />
        </span>
        {items.map((it, i) => (
          <span
            key={`${it}-${i}`}
            className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[12.5px] font-medium text-[var(--color-fg)] ring-1 ring-[var(--color-border-soft)]"
          >
            <span className="truncate max-w-[180px]">{it}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                removeAt(i);
              }}
              aria-label="הסר משתתף"
              className="grid h-4 w-4 place-items-center rounded-full text-[var(--color-fg-subtle)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
            >
              <ChipCloseGlyph />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              // Internal-contact match → commit the contact's NAME so
              // the chip reads as a person, not an inbox.
              // No match → only commit if the typed text looks like
              // an email (external participant). Anything else stays
              // in the input so the user can correct it.
              if (filtered.length > 0) {
                addItem(filtered[0].label);
              } else {
                tryAddExternal(query);
              }
            } else if (e.key === "Backspace" && !query && items.length > 0) {
              removeAt(items.length - 1);
            }
          }}
          onBlur={() => {
            // Blur-commit only when the typed text looks like an
            // email. Random partial text isn't auto-converted into a
            // chip — that was leading to "sdf" turning into a chip
            // when the user actually meant to click a dropdown row.
            tryAddExternal(query);
          }}
          placeholder={items.length === 0 ? placeholder : ""}
          className="min-w-[120px] flex-1 bg-transparent text-right text-[14px] outline-none placeholder:text-[var(--color-fg-subtle)]"
        />
      </div>
      {open && filtered.length > 0 && (
        <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-[220px] overflow-y-auto rounded-xl border border-[var(--color-border-soft)] bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)]">
          {filtered.map((c) => (
            <button
              key={c.key}
              type="button"
              // `onMouseDown` (with preventDefault) fires BEFORE the
              // input's `onBlur`, which is the only way to stop the
              // blur handler from grabbing the raw query as an
              // external chip when the user actually meant to pick
              // this contact. We commit the chip as the contact's
              // FULL NAME so internal contacts read as names — emails
              // are only used for external participants.
              onMouseDown={(e) => {
                e.preventDefault();
                setQuery("");
                addItem(c.label);
                inputRef.current?.focus();
              }}
              className="flex w-full items-center gap-2 px-3 py-2 text-right text-[13px] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              <span
                className={[
                  "grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10px] font-bold text-white",
                  // Colour separates the two kinds at a glance, so a colleague
                  // is never mistaken for a customer of the same name.
                  c.isTeamMember ? "bg-[var(--color-primary)]" : "bg-[#9DD9B8]",
                ].join(" ")}
              >
                {participantInitials(c.name)}
              </span>
              <span className="min-w-0 flex-1 text-right">
                <span className="flex items-center gap-1.5">
                  <span className="min-w-0 truncate font-semibold text-[var(--color-fg)]">
                    {c.name}
                  </span>
                  {c.isTeamMember && (
                    <span className="shrink-0 rounded-full bg-[var(--color-primary-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-primary-strong)]">
                      צוות
                    </span>
                  )}
                </span>
                {c.email && (
                  <span
                    dir="ltr"
                    className="block truncate text-right text-[11px] text-[var(--color-fg-muted)]"
                  >
                    {c.email}
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Loose email shape check — `local@domain.tld`. Intentionally lenient
 *  (no full RFC compliance) so plus-tagged, sub-domain, and Hebrew TLD
 *  addresses all pass. Used to gate when free-text input gets
 *  converted into a chip. */
function isLikelyEmail(text: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim());
}

function participantInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return parts[0][0] + parts[1][0];
  return name.trim().slice(0, 2) || "?";
}

function ChipCloseGlyph() {
  return (
    <svg
      width="9"
      height="9"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18M6 6l12 12" />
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
