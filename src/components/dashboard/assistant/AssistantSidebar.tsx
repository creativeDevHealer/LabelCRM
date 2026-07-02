"use client";

import * as React from "react";
import Link from "next/link";
import type { CalendarEvent } from "@/lib/db/calendar-types";
import type { Task } from "@/lib/db/task-types";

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
    <aside className="flex h-full w-[320px] min-h-0 shrink-0 flex-col gap-4">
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
  const dateLabel = `${pad(today.getDate())}.${pad(today.getMonth() + 1)}.${String(today.getFullYear()).slice(2)}`;
  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-[var(--color-border-soft)] bg-white p-5">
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
            />
          ))
        )}
      </div>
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
}: {
  event: CalendarEvent;
  showJoin: boolean;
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
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--color-border-soft)] px-4 py-3">
      <div className="min-w-0 flex-1 text-right">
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
      </div>
      {showJoin && meetUrl && (
        <a
          href={meetUrl}
          target="_blank"
          rel="noopener noreferrer"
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

function TasksCard({ tasks }: { tasks: Task[] }) {
  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-[var(--color-border-soft)] bg-white p-5">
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
          tasks.map((t) => <TaskRow key={t.id} task={t} />)
        )}
      </div>

      <Link
        href="/dashboard/tasks?new=1"
        className="mt-4 inline-flex h-10 w-full shrink-0 items-center justify-center gap-1 rounded-2xl border border-dashed border-[var(--color-border)] text-[13px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
      >
        <span>+</span>
        <span>משימה חדשה</span>
      </Link>
    </section>
  );
}

function TaskRow({ task }: { task: Task }) {
  const done = task.status === "הושלם";
  const due = task.dueDate ? new Date(task.dueDate) : null;
  // DOM order in RTL flex:
  //   [0] checkbox circle  → visual RIGHT (RTL start)
  //   [1] title + time     → middle (flex-1)
  //   [2] AI brand tile    → visual LEFT  (RTL end)
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-[var(--color-bg-soft)]/40 px-3 py-2.5">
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
      <div className="min-w-0 flex-1 text-right">
        <p
          className={[
            "line-clamp-1 text-[13px] font-semibold",
            done
              ? "text-[var(--color-fg-subtle)] line-through"
              : "text-[var(--color-fg)]",
          ].join(" ")}
        >
          {task.title}
        </p>
        {due && (
          <p
            dir="ltr"
            className="mt-0.5 text-right text-[11.5px] text-[var(--color-fg-muted)]"
          >
            {fmtTime(due)}
          </p>
        )}
      </div>
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-[var(--color-primary-bg)]">
        {/* /public/assets/magic-stick.svg — the magic-wand "generated"
            indicator from the design. Distinct from the assistant's
            radial AI badge used next to chat bubbles, so the two
            surfaces don't collide visually. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/assets/magic-stick.svg" alt="" aria-hidden="true" className="h-3.5 w-3.5" />
      </span>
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

