"use client";

import * as React from "react";
import Link from "next/link";
import type { CalendarEvent } from "@/lib/db/calendar-types";
import type { Task, TaskInput } from "@/lib/db/task-types";
import type { Contact as CrmContact } from "@/lib/db/contact-types";
import { listContactsAction } from "@/app/dashboard/contacts/actions";
// Shared task drawer + create dialog — same components the Tasks page uses,
// so a row click opens the full editable drawer IN PLACE (no navigation),
// and "+ משימה חדשה" creates in place too (spec 15).
import { TaskDrawer, TaskFormDialog } from "@/components/dashboard/TasksView";
// Calendar's event detail view + editor — reused so a meeting opens (and
// edits) its drawer in place as well.
import { EventQuickView } from "@/components/dashboard/CalendarView";
import { NewEventDialog } from "@/components/dashboard/NewEventDialog";
import type { Calendar } from "@/lib/db/calendar-types";
import {
  createTaskAction,
  deleteTasksAction,
  updateTaskAction,
} from "@/app/dashboard/tasks/actions";
import {
  deleteCalendarEventAction,
  listCalendarsAction,
  updateCalendarEventAction,
} from "@/app/dashboard/calendar/actions";
import { Toast, Toaster, useToast } from "@/components/ui/Toast";
import { ASSISTANT_PREFILL_EVENT } from "@/components/dashboard/assistant/AssistantChat";
import {
  placeMeeting,
  placeTask,
  restoreMeeting,
  snapshotFields,
} from "@/lib/assistant-sidebar";
import {
  fmtDisplayShortDate,
  fmtDisplayTime,
  storedTimeLabel,
} from "@/lib/dates/display-zone";
import { deletedMessage } from "@/lib/recycle-bin/types";

/**
 * Left rail on the assistant page. Two stacked cards:
 *   - "פגישות להיום" — today's events with HH:MM range and an inline
 *     "הצטרף" join button for the next one if it has a meeting link.
 *   - "משימות דחופות" — open tasks due today or overdue, plus a CTA
 *     to create a new one.
 *
 * Both cards link off to their respective full surface (calendar / tasks)
 * via small subtle "מעבר ליומן" / "לכל המשימות" affordances.
 */
type ShowToast = ReturnType<typeof useToast>["showToast"];
type SetList<T> = React.Dispatch<React.SetStateAction<T[]>>;

export function AssistantSidebar({
  events: serverEvents,
  tasks: serverTasks,
}: {
  events: CalendarEvent[];
  tasks: Task[];
}) {
  const today = new Date();
  const { toast, showToast, dismissToast } = useToast();

  // Spec 8 §21 — the rail owns its rows. They arrive as server props for the
  // first paint, and every edit made here updates them in place; this used to
  // `router.refresh()` after each one, re-rendering the whole assistant page
  // on the server (chat history included) to redraw two short lists. A fresh
  // server render (navigation, revalidation) still wins: new props replace
  // the local copy.
  const [events, setEvents] = React.useState(serverEvents);
  const [tasks, setTasks] = React.useState(serverTasks);
  const [synced, setSynced] = React.useState({
    events: serverEvents,
    tasks: serverTasks,
  });
  if (synced.events !== serverEvents || synced.tasks !== serverTasks) {
    setSynced({ events: serverEvents, tasks: serverTasks });
    setEvents(serverEvents);
    setTasks(serverTasks);
  }

  // Each card takes 1/2 of the sidebar's height. `min-h-0` on the
  // container + `flex-1 min-h-0` on the cards lets them shrink past
  // their content's natural height — the internal scroll on each
  // card handles overflow instead of the column scrolling as a whole.
  return (
    <aside className="flex w-full min-h-0 shrink-0 flex-col gap-4 sm:grid sm:grid-cols-2 xl:flex xl:h-full xl:w-[320px] xl:flex-col">
      <MeetingsCard
        events={events}
        setEvents={setEvents}
        today={today}
        showToast={showToast}
      />
      <TasksCard tasks={tasks} setTasks={setTasks} showToast={showToast} />
      <Toaster>
        {toast && <Toast {...toast} onDismiss={dismissToast} />}
      </Toaster>
    </aside>
  );
}

/* ===========================================================================
 * Meetings card
 * ========================================================================= */

function MeetingsCard({
  events,
  setEvents,
  today,
  showToast,
}: {
  events: CalendarEvent[];
  setEvents: SetList<CalendarEvent>;
  today: Date;
  showToast: ShowToast;
}) {
  // Clicking a row opens the calendar's event detail drawer IN PLACE.
  const [openEvent, setOpenEvent] = React.useState<CalendarEvent | null>(null);
  const [editing, setEditing] = React.useState<CalendarEvent | null>(null);
  // Calendars power the editor's calendar picker; loaded lazily so the AI
  // page doesn't pay for it unless a meeting is opened.
  const [calendars, setCalendars] = React.useState<Calendar[]>([]);
  // Israel date, identical on the server and in the browser (QA BUG-003).
  const dateLabel = fmtDisplayShortDate(today);

  React.useEffect(() => {
    if (!openEvent || calendars.length > 0) return;
    void listCalendarsAction().then(setCalendars);
  }, [openEvent, calendars.length]);

  const deleteEvent = async () => {
    const target = openEvent;
    if (!target) return;
    // Spec 8 §21 — optimistic: the modal closes and the row leaves at once
    // (the server also deletes the Google copy, which is the slow part). A
    // refusal puts the row back and says why.
    setOpenEvent(null);
    setEvents((prev) => prev.filter((e) => e.id !== target.id));
    const res = await deleteCalendarEventAction(target.id);
    if (res.error) {
      setEvents((prev) => restoreMeeting(prev, target));
      showToast({ message: res.error, variant: "error" });
      return;
    }
    showToast(deletedMessage("calendar_event"));
  };
  return (
    <section className="flex max-h-[320px] min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-[var(--color-border-soft)] bg-white p-5 xl:max-h-none">
      {/* Date sits above the header row, right-aligned (RTL start)
          per the design — a subtle date stamp anchoring the card. */}
      <p
        suppressHydrationWarning
        className="text-right text-[12px] font-medium text-[var(--color-fg-subtle)]"
      >
        {dateLabel}
      </p>
      {/* DOM order in the header row: title cluster FIRST → visual
          right (RTL start); "מעבר ליומן" link SECOND → visual left
          (RTL end). Inside the title cluster the icon comes first too
          so it ends up on the right, matching the tasks card. */}
      <header className="mt-1 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-[14px] font-bold text-[var(--color-fg)]">
          <CalendarGlyph />
          <span>פגישות להיום</span>
          {events.length > 0 && (
            <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[var(--color-primary)] px-1.5 text-[11px] font-bold text-white">
              {events.length}
            </span>
          )}
        </h3>
        <Link
          href="/dashboard/calendar"
          className="text-[12px] font-medium text-[var(--color-primary-strong)] hover:underline"
        >
          מעבר ליומן
        </Link>
      </header>

      <div className="scrollbar-modern mt-4 flex-1 space-y-2.5 overflow-y-auto pl-1">
        {events.length === 0 ? (
          <p className="rounded-2xl bg-[var(--color-bg-soft)] px-4 py-6 text-center text-[12.5px] text-[var(--color-fg-muted)]">
            אין פגישות מתוכננות להיום
          </p>
        ) : (
          events.map((e, i) => (
            <MeetingRow
              key={e.id}
              event={e}
              // First meeting of the day gets the "הצטרף" CTA (most
              // common UX: jump-into-next-meeting from the dashboard).
              showJoin={i === 0}
              onOpen={() => setOpenEvent(e)}
            />
          ))
        )}
      </div>

      {openEvent && (
        <EventQuickView
          event={openEvent}
          calendar={null}
          presentation="modal"
          onClose={() => setOpenEvent(null)}
          onDelete={() => void deleteEvent()}
          onEdit={() => {
            setEditing(openEvent);
            setOpenEvent(null);
          }}
        />
      )}

      {editing && (
        <NewEventDialog
          calendars={calendars}
          initial={{ start: new Date(editing.startsAt) }}
          editingEventId={editing.id}
          initialValues={{
            title: editing.title,
            description: editing.description,
            location: editing.location,
            linkedEntity: editing.linkedEntity,
            calendarId: editing.calendarId,
            startsAt: editing.startsAt,
            endsAt: editing.endsAt,
            allDay: editing.allDay,
            reminderMinutes: editing.reminderMinutes,
            recurrence: editing.recurrence,
            recurrenceRule: editing.recurrenceRule,
            availability: editing.availability,
            meetLink: editing.meetLink,
            participants: editing.participants,
          }}
          onClose={() => setEditing(null)}
          onSave={async (input) => {
            const { addMeet, ...eventInput } = input;
            const res = await updateCalendarEventAction(editing.id, eventInput, {
              addMeet,
            });
            if (res.error || !res.data) {
              return { error: res.error ?? "עדכון הפגישה נכשל" };
            }
            // Spec 8 §21 — splice the saved event into the list (it may now
            // start at another time, or not be today at all) instead of
            // re-rendering the page on the server. The dialog waits for the
            // save because it has to be able to show a refusal.
            const saved = res.data;
            setEvents((prev) => placeMeeting(prev, saved, today));
            setEditing(null);
            showToast("הפגישה עודכנה");
          }}
        />
      )}
    </section>
  );
}

function extractMeetUrl(event: CalendarEvent): string | null {
  const text = `${event.description ?? ""} ${event.location ?? ""}`;
  const match = text.match(
    /https?:\/\/[^\s"'<>]*meet\.google\.com[^\s"'<>]*/i,
  );
  return match?.[0] ?? null;
}

function MeetingRow({
  event,
  showJoin,
  onOpen,
}: {
  event: CalendarEvent;
  showJoin: boolean;
  onOpen: () => void;
}) {
  const start = new Date(event.startsAt);
  const end = new Date(event.endsAt);
  const timeLabel = `${fmtDisplayTime(start)} - ${fmtDisplayTime(end)}`;
  // Any timed (non-all-day) event surfaces the video-camera glyph next
  // to its time. Previously the glyph required the literal word "meet"
  // in the description, which hid it for most real events. The join
  // button still requires a Meet link in the description.
  const showCam = !event.allDay;
  const meetUrl = extractMeetUrl(event);

  // DOM order: title block FIRST → sits at the visual right (RTL start);
  // join button SECOND → sits at the visual left (RTL end).
  // The title block is a button opening the read-only meeting modal
  // (Lee §7); the "הצטרף" link stays a SIBLING (never nested inside the
  // button — invalid HTML) with stopPropagation so joining doesn't also
  // pop the modal.
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--color-border-soft)] px-4 py-3 transition-colors hover:bg-[var(--color-bg-soft)]/50">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`פרטי הפגישה ${event.title || "ללא כותרת"}`}
        className="min-w-0 flex-1 cursor-pointer text-right"
      >
        <p className="line-clamp-1 text-[14px] font-bold text-[var(--color-fg)]">
          {event.title || "פגישה ללא כותרת"}
        </p>
        {/* `justify-start` in RTL flex clusters at the RTL start (visual
            right). DOM order: icon FIRST → sits at the visual right
            edge of the row, time SECOND → sits to the icon's left.
            Result reading right-to-left: [📹] [time]. */}
        <p className="mt-1 flex items-center justify-start gap-1.5 text-[12px] text-[var(--color-fg-muted)]">
          {showCam && <VideoCamGlyph />}
          <span dir="ltr">{timeLabel}</span>
        </p>
      </button>
      {showJoin && meetUrl && (
        <a
          href={meetUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="inline-flex h-9 shrink-0 items-center rounded-full bg-[var(--color-primary-bg)] px-4 text-[12.5px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-primary)]/15"
        >
          הצטרף
        </a>
      )}
    </div>
  );
}

/* ===========================================================================
 * Tasks card
 * ========================================================================= */

function TasksCard({
  tasks,
  setTasks,
  showToast,
}: {
  tasks: Task[];
  setTasks: SetList<Task>;
  showToast: ShowToast;
}) {
  // Spec 15 — create in place: the button opens the shared TaskFormDialog
  // instead of deep-linking to the tasks page.
  const [newTaskOpen, setNewTaskOpen] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  // Clicking a row opens the full editable task drawer IN PLACE.
  const [openTask, setOpenTask] = React.useState<Task | null>(null);
  const undoRef = React.useRef<(() => void) | null>(null);
  // Contacts power the drawer's "linked contact" picker; loaded lazily the
  // first time a task is opened so the AI page doesn't pay for it up front.
  const [linkableContacts, setLinkableContacts] = React.useState<CrmContact[]>(
    [],
  );
  React.useEffect(() => {
    if (!openTask || linkableContacts.length > 0) return;
    void listContactsAction().then(setLinkableContacts);
  }, [openTask, linkableContacts.length]);

  const saveTask = async (patch: TaskInput) => {
    const target = openTask;
    if (!target) return;
    // Spec 8 §21 — optimistic: the drawer and the list take the edit at once
    // (a task closed, or moved past today, leaves the urgent list just as a
    // reload would show). A refusal restores exactly the fields this edit
    // changed — not a whole-row snapshot that could undo a later edit.
    const undo = snapshotFields(target, patch);
    setOpenTask((prev) =>
      prev && prev.id === target.id ? { ...prev, ...patch } : prev,
    );
    setTasks((prev) => placeTask(prev, target, patch));
    const res = await updateTaskAction(target.id, patch);
    if (res.error) {
      setOpenTask((prev) =>
        prev && prev.id === target.id ? { ...prev, ...undo } : prev,
      );
      setTasks((prev) => placeTask(prev, target, undo));
      showToast({ message: res.error, variant: "error" });
    }
  };

  const deleteTask = async () => {
    const target = openTask;
    if (!target) return;
    // Spec 8 §21 — optimistic, like the meeting delete: close and remove now,
    // put the row back if the server refuses.
    setOpenTask(null);
    setTasks((prev) => prev.filter((t) => t.id !== target.id));
    const res = await deleteTasksAction([target.id]);
    if (res.error) {
      setTasks((prev) => placeTask(prev, target));
      showToast({ message: res.error, variant: "error" });
      return;
    }
    showToast(deletedMessage("task"));
  };

  const submitNewTask = async (input: TaskInput) => {
    setSaveError(null);
    const res = await createTaskAction(input);
    if (res.error) {
      setSaveError(res.error);
      return;
    }
    setNewTaskOpen(false);
    // Spec 8 §21 — the new task joins the list in place when it is urgent
    // (open, due today or earlier); no page refresh.
    const created = res.data;
    if (created) setTasks((prev) => placeTask(prev, created));
  };

  return (
    <section className="flex max-h-[320px] min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-[var(--color-border-soft)] bg-white p-5 xl:max-h-none">
      {/* DOM order swapped: title cluster FIRST → sits at the visual
          right (RTL start); "לכל המשימות" link SECOND → sits at the
          visual left (RTL end). */}
      <header className="flex items-center justify-between">
        {/* DOM order: icon FIRST → visual right (RTL start),
            label SECOND → middle, badge THIRD → visual left (RTL end). */}
        <h3 className="flex items-center gap-2 text-[14px] font-bold text-[var(--color-fg)]">
          <CheckCircleGlyph />
          <span>משימות דחופות</span>
          {tasks.length > 0 && (
            <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[var(--color-primary)] px-1.5 text-[11px] font-bold text-white">
              {tasks.length}
            </span>
          )}
        </h3>
        <Link
          href="/dashboard/tasks"
          className="text-[12px] font-medium text-[var(--color-primary-strong)] hover:underline"
        >
          לכל המשימות
        </Link>
      </header>

      {/* `flex-1 min-h-0 overflow-y-auto` lets the list scroll inside
          the card while the "+ משימה חדשה" button below stays anchored
          to the bottom regardless of how many tasks there are. */}
      <div className="scrollbar-modern mt-4 min-h-0 flex-1 space-y-2 overflow-y-auto pl-1">
        {tasks.length === 0 ? (
          <p className="rounded-2xl bg-[var(--color-bg-soft)] px-4 py-6 text-center text-[12.5px] text-[var(--color-fg-muted)]">
            אין משימות דחופות 🎉
          </p>
        ) : (
          tasks.map((t) => (
            <TaskRow key={t.id} task={t} onOpen={() => setOpenTask(t)} />
          ))
        )}
      </div>

      {saveError && (
        <p role="alert" className="mt-2 text-[12px] font-medium text-red-600">
          {saveError}
        </p>
      )}
      <button
        type="button"
        onClick={() => setNewTaskOpen(true)}
        className="mt-4 inline-flex h-10 w-full shrink-0 items-center justify-center gap-1 rounded-2xl border border-dashed border-[var(--color-border)] text-[13px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
      >
        <span>+</span>
        <span>משימה חדשה</span>
      </button>

      {newTaskOpen && (
        <TaskFormDialog
          hideLinkedContact
          onClose={() => setNewTaskOpen(false)}
          onSave={submitNewTask}
        />
      )}

      {openTask && (
        <TaskDrawer
          contact={openTask}
          linkableContacts={linkableContacts}
          allTasks={tasks}
          undoRef={undoRef}
          onSuccessToast={(m) => showToast(m)}
          onErrorToast={(m) => showToast({ message: m, variant: "error" })}
          onClose={() => setOpenTask(null)}
          onDelete={() => void deleteTask()}
          onSave={(patch) => void saveTask(patch)}
        />
      )}
    </section>
  );
}

function TaskRow({ task, onOpen }: { task: Task; onOpen: () => void }) {
  const done = task.status === "הושלם";
  // Due dates are zone-less text; read their time literally (QA BUG-003 —
  // `new Date("YYYY-MM-DD").getHours()` differed per runtime zone).
  const dueTime = storedTimeLabel(task.dueDate);
  // DOM order in RTL flex:
  //   [0] checkbox + title  → visual RIGHT (RTL start), one button that
  //       opens the read-only task modal (Lee §7)
  //   [1] AI brand tile     → visual LEFT  (RTL end), separate sibling
  //       button so the wand keeps its own click without popping the modal
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-[var(--color-bg-soft)]/40 px-3 py-2.5 transition-colors hover:bg-[var(--color-bg-soft)]/70">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`פרטי המשימה ${task.title}`}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-right"
      >
        <span className="min-w-0 flex-1 text-right">
          <span
            className={[
              "line-clamp-1 block text-[13px] font-semibold",
              done
                ? "text-[var(--color-fg-subtle)] line-through"
                : "text-[var(--color-fg)]",
            ].join(" ")}
          >
            {task.title}
          </span>
          {dueTime && (
            <span
              dir="ltr"
              className="mt-0.5 block text-right text-[11.5px] text-[var(--color-fg-muted)]"
            >
              {dueTime}
            </span>
          )}
        </span>
      </button>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          // Drop a ready-made prompt about this task into the assistant
          // composer (prefill only — the user reviews before sending).
          const dueTime = storedTimeLabel(task.dueDate);
          const dueText = dueTime ? ` (מועד: ${dueTime})` : "";
          window.dispatchEvent(
            new CustomEvent(ASSISTANT_PREFILL_EVENT, {
              detail: `בוא נטפל במשימה "${task.title}"${dueText} — הצע לי איך להתקדם ואילו פעולות לבצע ב-CRM.`,
            }),
          );
        }}
        aria-label="עזרה מה-AI עם המשימה"
        title="עזרה מה-AI עם המשימה"
        className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-[var(--color-primary-bg)] transition-transform hover:scale-110"
      >
        {/* /public/assets/magic-stick.svg — the magic-wand "generated"
            indicator from the design. Distinct from the assistant's
            radial AI badge used next to chat bubbles, so the two
            surfaces don't collide visually. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/assets/magic-stick.svg" alt="" aria-hidden="true" className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/* ===========================================================================
 * Helpers + glyphs
 * ========================================================================= */

function VideoCamGlyph() {
  // Small camera mark next to the time on rows that have a Meet link.
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="text-[var(--color-primary-strong)]"
    >
      <rect x="3" y="6" width="13" height="12" rx="2" />
      <path d="m16 10 5-3v10l-5-3z" />
    </svg>
  );
}

function CalendarGlyph() {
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
      className="text-[var(--color-primary-strong)]"
    >
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  );
}

function CheckCircleGlyph() {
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
      className="text-[#3C5400]"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12.5 2.5 2.5 4.5-5.5" />
    </svg>
  );
}
