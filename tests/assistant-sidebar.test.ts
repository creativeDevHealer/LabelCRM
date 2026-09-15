import { describe, expect, it } from "vitest";
import {
  isUrgentTask,
  meetingsOnDay,
  placeMeeting,
  placeTask,
  restoreMeeting,
  snapshotFields,
  urgentTasks,
} from "@/lib/assistant-sidebar";
import type { CalendarEvent } from "@/lib/db/calendar-types";
import type { Task } from "@/lib/db/task-types";

/**
 * Spec 8 §21 — the assistant page's side rail updates itself after an edit
 * instead of re-rendering the page on the server. These rules decide where an
 * edited row lands, and must match what a reload would show.
 *
 * All dates are local wall-clock values so the suite passes in any timezone.
 */

const NOW = new Date(2026, 8, 15, 12, 0); // 15 Sep 2026, 12:00 local
const local = (d: number, h: number, m = 0) =>
  `2026-09-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;

const task = (id: string, over: Partial<Task> = {}): Task => ({
  id,
  title: id,
  description: "",
  dueDate: local(15, 9),
  reminderAt: null,
  status: "פתוח",
  priority: "בינונית",
  assignee: "",
  linkedEntity: "",
  linkedContactId: null,
  linkedEntityType: "",
  customFields: {},
  createdAt: "2026-09-01T00:00:00.000Z",
  ...over,
});

const at = (d: number, h: number) => new Date(2026, 8, d, h, 0).toISOString();

const event = (id: string, over: Partial<CalendarEvent> = {}): CalendarEvent =>
  ({
    id,
    calendarId: "cal-1",
    title: id,
    description: "",
    location: "",
    startsAt: at(15, 10),
    endsAt: at(15, 11),
    allDay: false,
    reminderMinutes: 30,
    linkedEntity: "",
    recurrence: "none",
    availability: "busy",
    externalId: null,
    source: "local",
    sourceCalendarId: null,
    isTask: false,
    meetLink: null,
    participants: [],
    recurrenceRule: null,
    createdAt: "2026-09-01T00:00:00.000Z",
    ...over,
  }) as CalendarEvent;

describe("isUrgentTask", () => {
  it("counts an open task due earlier today, later today, or overdue", () => {
    expect(isUrgentTask(task("a", { dueDate: local(15, 9) }), NOW)).toBe(true);
    expect(isUrgentTask(task("b", { dueDate: local(15, 23, 30) }), NOW)).toBe(true);
    expect(isUrgentTask(task("c", { dueDate: local(10, 9) }), NOW)).toBe(true);
  });

  it("skips tasks due later, undated, or closed", () => {
    expect(isUrgentTask(task("a", { dueDate: local(16, 0, 1) }), NOW)).toBe(false);
    expect(isUrgentTask(task("b", { dueDate: null }), NOW)).toBe(false);
    expect(isUrgentTask(task("c", { status: "הושלם" }), NOW)).toBe(false);
    expect(isUrgentTask(task("d", { status: "בוטל" }), NOW)).toBe(false);
  });
});

describe("urgentTasks", () => {
  it("keeps the urgent ones, earliest due first", () => {
    const out = urgentTasks(
      [
        task("late", { dueDate: local(15, 18) }),
        task("future", { dueDate: local(20, 9) }),
        task("overdue", { dueDate: local(12, 9) }),
        task("done", { status: "הושלם" }),
      ],
      NOW,
    );
    expect(out.map((t) => t.id)).toEqual(["overdue", "late"]);
  });
});

describe("placeTask — applying an edit to the urgent list", () => {
  const list = [task("a", { dueDate: local(14, 9) }), task("b", { dueDate: local(15, 9) })];

  it("drops a task the edit closed", () => {
    const out = placeTask(list, list[0], { status: "הושלם" }, NOW);
    expect(out.map((t) => t.id)).toEqual(["b"]);
  });

  it("drops a task the edit moved past today", () => {
    const out = placeTask(list, list[1], { dueDate: local(18, 9) }, NOW);
    expect(out.map((t) => t.id)).toEqual(["a"]);
  });

  it("re-sorts a task whose due date moved within the list", () => {
    const out = placeTask(list, list[0], { dueDate: local(15, 20) }, NOW);
    expect(out.map((t) => t.id)).toEqual(["b", "a"]);
    expect(out[1].dueDate).toBe(local(15, 20));
  });

  it("brings back a task an earlier edit had taken off the list", () => {
    const closed = placeTask(list, list[0], { status: "הושלם" }, NOW);
    const reopened = placeTask(closed, { ...list[0], status: "הושלם" }, { status: "פתוח" }, NOW);
    expect(reopened.map((t) => t.id)).toEqual(["a", "b"]);
  });

  it("inserts a new urgent task in due order and ignores a non-urgent one", () => {
    const withNew = placeTask(list, task("n", { dueDate: local(14, 20) }), {}, NOW);
    expect(withNew.map((t) => t.id)).toEqual(["a", "n", "b"]);
    expect(placeTask(list, task("x", { dueDate: local(30, 9) }), {}, NOW)).toHaveLength(2);
  });

  it("never re-judges rows it was not asked about", () => {
    // A row the server listed stays even if this clock would disagree.
    const stale = [task("s", { dueDate: local(20, 9) }), ...list];
    const out = placeTask(stale, list[1], { title: "renamed" }, NOW);
    expect(out.map((t) => t.id)).toContain("s");
  });
});

describe("snapshotFields", () => {
  it("captures only the fields a patch touches", () => {
    const t = task("a", { title: "old", priority: "גבוהה" });
    expect(snapshotFields(t, { title: "new" })).toEqual({ title: "old" });
  });
});

describe("meetings", () => {
  it("lists today's meetings earliest first, recurring ones expanded", () => {
    const weekly = event("weekly", {
      startsAt: at(8, 8),
      endsAt: at(8, 9),
      recurrence: "weekly",
    });
    const out = meetingsOnDay(
      [event("noon", { startsAt: at(15, 12), endsAt: at(15, 13) }), event("tomorrow", { startsAt: at(16, 9), endsAt: at(16, 10) }), weekly],
      NOW,
    );
    expect(out.map((e) => e.id)).toEqual(["weekly", "noon"]);
  });

  it("re-sorts a saved meeting that stays today and drops one moved away", () => {
    const list = [event("a", { startsAt: at(15, 9), endsAt: at(15, 10) }), event("b", { startsAt: at(15, 14), endsAt: at(15, 15) })];
    const later = placeMeeting(list, { ...list[0], startsAt: at(15, 16), endsAt: at(15, 17) }, NOW);
    expect(later.map((e) => e.id)).toEqual(["b", "a"]);
    const moved = placeMeeting(list, { ...list[0], startsAt: at(17, 9), endsAt: at(17, 10) }, NOW);
    expect(moved.map((e) => e.id)).toEqual(["b"]);
  });

  it("restores a refused delete in time order, without duplicating", () => {
    const a = event("a", { startsAt: at(15, 9) });
    const b = event("b", { startsAt: at(15, 14) });
    expect(restoreMeeting([b], a).map((e) => e.id)).toEqual(["a", "b"]);
    expect(restoreMeeting([a, b], a)).toHaveLength(2);
  });
});
