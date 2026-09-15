import { createLazyList } from "@/lib/lazy-list";
import { listTasksAction } from "@/app/dashboard/tasks/actions";
import { listPipelineItemsAction } from "@/app/dashboard/pipeline/actions";
import { listContactsAction } from "@/app/dashboard/contacts/actions";
import { listCalendarEventsAction } from "@/app/dashboard/calendar/actions";
import { listDocumentsAction } from "@/app/dashboard/documents/actions";
import type { Task } from "@/lib/db/task-types";
import type { PipelineItem } from "@/lib/db/pipeline-types";
import type { Contact } from "@/lib/db/contact-types";
import type { CalendarEvent } from "@/lib/db/calendar-types";
import type { CrmDocument } from "@/lib/db/document-types";

/**
 * Spec 8 §21 — the team-wide lists drawers and pickers draw on (@-mentions,
 * linked-entity pickers, the contact drawer's task / project sections),
 * loaded in the browser on first use and shared. See lib/lazy-list.
 *
 * A screen that shows one of these lists itself (the Tasks table, the
 * Projects board, the Contacts table) keeps its own copy; these are for the
 * places that only occasionally need someone else's list.
 */
export const lazyTasks = createLazyList<Task>(() => listTasksAction());

export const lazyProjectItems = createLazyList<PipelineItem>(() =>
  listPipelineItemsAction(),
);

export const lazyContacts = createLazyList<Contact>(() => listContactsAction());

/** The contact drawer's "צרף פגישה קיימת" / "צרף מסמך קיים" pickers — the
 *  only places that need the team's FULL calendar / document lists (the
 *  drawer's own sections read just that contact's rows). */
export const lazyCalendarEvents = createLazyList<CalendarEvent>(() =>
  listCalendarEventsAction(),
);

export const lazyDocuments = createLazyList<CrmDocument>(() =>
  listDocumentsAction(),
);
