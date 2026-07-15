"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CalendarEvent } from "@/lib/db/calendar-types";
import type { Task, TaskInput } from "@/lib/db/task-types";
import type {
  DashboardUpcomingMeeting,
  DashboardUrgentTask,
} from "@/lib/db/dashboard";
// Shared create-task dialog — same modal the dashboard widget uses, so
// "+ משימה חדשה" creates in place instead of navigating away (spec 15).
import { TaskFormDialog } from "@/components/dashboard/TasksView";
// Read-only review modals — same ones the dashboard widgets open, so a
// row click here previews the task / meeting without navigating away
// (Lee §7).
import { DashboardTaskModal } from "@/components/dashboard/DashboardTaskModal";
import { DashboardMeetingModal } from "@/components/dashboard/DashboardMeetingModal";
import { createTaskAction } from "@/app/dashboard/tasks/actions";
import { ASSISTANT_PREFILL_EVENT } from "@/components/dashboard/assistant/AssistantChat";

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
export function AssistantSidebar({
  events,
  tasks,
}: {
  events: CalendarEvent[];
  tasks: Task[];
}) {
  const today = new Date();
  // Each card takes 1/2 of the sidebar's height. `min-h-0` on the
  // container + `flex-1 min-h-0` on the cards lets them shrink past
  // their content's natural height — the internal scroll on each
  // card handles overflow instead of the column scrolling as a whole.
  return (
    <aside className="flex w-full min-h-0 shrink-0 flex-col gap-4 sm:grid sm:grid-cols-2 xl:flex xl:h-full xl:w-[320px] xl:flex-col">
      <MeetingsCard events={events} today={today} />
      <TasksCard tasks={tasks} />
    </aside>
  );
}

/* ===========================================================================
 * Meetings card
 * ========================================================================= */

function MeetingsCard({
  events,
  today,
}: {
  events: CalendarEvent[];
  today: Date;
}) {
  // Lee §7 — clicking a row opens the read-only meeting modal (the same
  // one the dashboard's "פגישות קרובות" widget uses).
  const [openEvent, setOpenEvent] = React.useState<CalendarEvent | null>(null);
  const dateLabel = `${pad(today.getDate())}.${pad(today.getMonth() + 1)}.${String(today.getFullYear()).slice(2)}`;
  return (
    <section className="flex max-h-[320px] min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-[var(--color-border-soft)] bg-white p-5 xl:max-h-none">
      {/* Date sits above the header row, right-aligned (RTL start)
          per the design — a subtle date stamp anchoring the card. */}
      <p className="text-right text-[12px] font-medium text-[var(--color-fg-subtle)]">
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
        <DashboardMeetingModal
          meeting={toDashboardMeeting(openEvent)}
          onClose={() => setOpenEvent(null)}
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

/** Project a sidebar CalendarEvent onto the dashboard modal's meeting
 *  shape. Fields map 1:1 except `meetLink`, which falls back to a Meet
 *  URL sniffed out of the description/location (same signal the row's
 *  "הצטרף" button uses) when Google didn't stamp a conference link. */
function toDashboardMeeting(event: CalendarEvent): DashboardUpcomingMeeting {
  return {
    id: event.id,
    title: event.title || "פגישה ללא כותרת",
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    allDay: event.allDay,
    location: event.location,
    meetLink: event.meetLink ?? extractMeetUrl(event),
    participants: event.participants,
    linkedEntity: event.linkedEntity,
  };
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
  const timeLabel = `${fmtTime(start)} - ${fmtTime(end)}`;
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

/** Project a sidebar Task onto the dashboard modal's urgent-task shape.
 *  All fields exist on Task 1:1; `overdue` is derived the same way the
 *  dashboard snapshot derives it (due DATE strictly before today). */
function toDashboardTask(task: Task): DashboardUrgentTask {
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const dueIso = task.dueDate ? task.dueDate.slice(0, 10) : null;
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    dueDate: task.dueDate,
    priority: task.priority,
    assignee: task.assignee,
    linkedEntity: task.linkedEntity,
    overdue: dueIso !== null && dueIso < todayIso,
  };
}

function TasksCard({ tasks }: { tasks: Task[] }) {
  const router = useRouter();
  // Spec 15 — create in place: the button opens the shared TaskFormDialog
  // instead of deep-linking to the tasks page.
  const [newTaskOpen, setNewTaskOpen] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  // Lee §7 — clicking a row opens the read-only task modal (the same one
  // the dashboard's "משימות דחופות" widget uses).
  const [openTask, setOpenTask] = React.useState<Task | null>(null);

  const submitNewTask = async (input: TaskInput) => {
    setSaveError(null);
    const res = await createTaskAction(input);
    if (res.error) {
      setSaveError(res.error);
      return;
    }
    setNewTaskOpen(false);
    // Sidebar data is server-loaded — refresh so an urgent task shows up.
    router.refresh();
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
        <DashboardTaskModal
          task={toDashboardTask(openTask)}
          onClose={() => setOpenTask(null)}
        />
      )}
    </section>
  );
}

function TaskRow({ task, onOpen }: { task: Task; onOpen: () => void }) {
  const done = task.status === "הושלם";
  const due = task.dueDate ? new Date(task.dueDate) : null;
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
        <span
          aria-hidden="true"
          className={[
            "grid h-4 w-4 shrink-0 place-items-center rounded-full",
            done
              ? "bg-[var(--color-primary)] text-white"
              : "border border-[var(--color-border)] bg-white",
          ].join(" ")}
        >
          {done && (
            <svg
              width="9"
              height="9"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M20 6 9 17l-5-5" />
            </svg>
          )}
        </span>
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
          {due && (
            <span
              dir="ltr"
              className="mt-0.5 block text-right text-[11.5px] text-[var(--color-fg-muted)]"
            >
              {fmtTime(due)}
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
          const due = task.dueDate ? new Date(task.dueDate) : null;
          const dueText = due ? ` (מועד: ${fmtTime(due)})` : "";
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

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function fmtTime(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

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

