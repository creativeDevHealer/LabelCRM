"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import {
  type Calendar,
  type CalendarEvent,
  type CalendarView as ViewMode,
  type CustomRecurrenceRule,
  type EventAvailability,
  type RecurrencePreset,
  MONTHS_HE,
  WEEKDAYS_HE,
  WEEKDAYS_HE_SHORT,
  addDays,
  eventTimeLabel,
  eventsOnDay,
  isSameDay,
  monthGridDays,
  startOfDay,
  startOfWeek,
} from "@/lib/db/calendar-types";
import {
  createCalendarAction,
  createCalendarEventAction,
  deleteCalendarAction,
  deleteCalendarEventAction,
  generateEventInsightAction,
  listCalendarEventsAction,
  listCalendarsAction,
  updateCalendarAction,
  updateCalendarEventAction,
} from "@/app/dashboard/calendar/actions";
import { createTaskAction } from "@/app/dashboard/tasks/actions";
import {
  NewEventDialog,
  type NewEventTaskInput,
} from "@/components/dashboard/NewEventDialog";
import { NewCalendarDialog } from "@/components/dashboard/NewCalendarDialog";
import { Toast, Toaster, useToast } from "@/components/ui/Toast";
import { ButtonSpinner } from "@/components/ui/Spinner";
import { Skeleton } from "@/components/ui/Skeleton";
import { ConfirmDialog, useConfirm } from "@/components/ui/ConfirmDialog";
import {
  eventInsightKey,
  getCachedInsight,
  getOrGenerateInsight,
} from "@/lib/calendar/insight-cache";
import { useUndoableDelete } from "@/lib/use-delayed-delete";
import { restoreFromBin } from "@/lib/recycle-bin/client";
import {
  MOVED_TO_BIN_UNDO_LABEL,
  CALENDAR_REMOVED_MESSAGE,
  deletedMessage,
  restoredMessage,
} from "@/lib/recycle-bin/types";
import { useCanEdit } from "@/lib/permissions/PermissionsProvider";
import type { Contact } from "@/lib/db/contact-types";
import {
  disconnectGoogleCalendarAction,
  getGoogleCalendarStatusAction,
  syncGoogleCalendarAction,
} from "@/app/dashboard/integrations/google-calendar-actions";

const VIEW_STORAGE_KEY = "labelcrm-calendar-view";

export function CalendarView({
  initialCalendars = [],
  initialEvents = [],
  contacts = [],
}: {
  initialCalendars?: Calendar[];
  initialEvents?: CalendarEvent[];
  /** Internal contacts used by the new-event dialog's participants
   *  picker to suggest existing people in addition to accepting plain
   *  email addresses. Loaded by the calendar page. */
  contacts?: Contact[];
}) {
  const canEdit = useCanEdit("calendar");
  // Replaces window.confirm() for the Google-disconnect flows — see
  // ConfirmDialog for why the native one had to go.
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [calendars, setCalendars] =
    React.useState<Calendar[]>(initialCalendars);
  const [events, setEvents] = React.useState<CalendarEvent[]>(initialEvents);
  const [view, setView] = React.useState<ViewMode>("month");
  const [cursor, setCursor] = React.useState<Date>(() => startOfDay(new Date()));
  const [openEvent, setOpenEvent] = React.useState<CalendarEvent | null>(null);
  const [newEventOpen, setNewEventOpen] = React.useState(false);
  const [newEventSeed, setNewEventSeed] = React.useState<{
    start: Date;
    allDay?: boolean;
    /** A clicked hour slot — use its time verbatim (even 00:00). */
    exact?: boolean;
  } | null>(null);
  // Spec 6.3 — edit mode for an existing event. When set, the same
  // NewEventDialog opens pre-filled from this event's values and
  // routes its save through `updateCalendarEventAction` instead of
  // create. Cleared on close.
  const [editingEvent, setEditingEvent] = React.useState<CalendarEvent | null>(
    null,
  );
  // Pre-filled "linked entity" name for the new-event dialog. Set when
  // arriving from a Contact drawer's "Schedule Meeting" quick action via
  // `?new=1&linkedContactName=<name>`.
  const [newEventLinkedName, setNewEventLinkedName] = React.useState<string>("");

  // Deep-link: open a specific event's drawer when arriving via
  // `?openEvent=<id>` (e.g. from the assistant's "פגישות להיום" widget or
  // any "open this meeting" link). Mirrors TasksView's `?openTask` handling.
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const targetId = params.get("openEvent");
    if (!targetId) return;
    const match = events.find((e) => e.id === targetId);
    if (match) {
      setOpenEvent(match);
      setCursor(startOfDay(new Date(match.startsAt)));
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("openEvent");
    window.history.replaceState({}, "", url.toString());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---- Spec 9.1 — Google Calendar connection state + sync ---- */
  const [gcalStatus, setGcalStatus] = React.useState<{
    connected: boolean;
    email?: string;
    lastSyncedAt?: string;
    syncRequestedAt?: string;
  }>({ connected: false });
  const [gcalLoading, setGcalLoading] = React.useState(false);
  const [gcalMessage, setGcalMessage] = React.useState<string | null>(null);
  // Spec 8 §22 — the phone connect strip waits for the first answer, so a
  // connected user's grid does not jump down and back up on every load.
  const [gcalChecked, setGcalChecked] = React.useState(false);

  const refreshGcalStatus = React.useCallback(async () => {
    try {
      const s = await getGoogleCalendarStatusAction();
      setGcalStatus(s);
    } catch {
      /* surface nothing — UI just stays in "not connected" */
    } finally {
      setGcalChecked(true);
    }
  }, []);

  React.useEffect(() => {
    void refreshGcalStatus();
  }, [refreshGcalStatus]);

  // Auto-pick up the `?gcal=connected` / `?gcal=error` redirect from
  // the OAuth callback. We DON'T call syncGoogleCalendarAction here —
  // calling it outside the in-flight ref guard previously raced with
  // the auto-sync mount trigger and produced duplicate inserts. The
  // sequence is now:
  //   1. URL says ?gcal=connected → show the message + refresh status
  //   2. refreshGcalStatus() flips gcalStatus.connected = true
  //   3. The auto-sync effect's mount trigger sees the flip + fires
  //      ONE sync (ref-guarded against concurrent calls)
  //   4. That single sync pulls events; if any landed, the effect
  //      reloads the page so they render.
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const gcal = params.get("gcal");
    if (!gcal) return;
    if (gcal === "connected") {
      setGcalMessage("Google Calendar חובר בהצלחה — מסנכרן…");
      void refreshGcalStatus();
    } else if (gcal === "error") {
      const reason = params.get("reason") ?? "";
      setGcalMessage(`חיבור Google Calendar נכשל${reason ? `: ${reason}` : ""}`);
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("gcal");
    url.searchParams.delete("reason");
    window.history.replaceState({}, "", url.toString());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Spec 9.1 — automatic background sync. The client wants events
  // to appear "automatically" so we run three triggers in parallel:
  //
  //   1. On initial mount (or whenever the connection flips to ON)
  //      — sync once immediately so anything created between sessions
  //      lands without waiting for the next interval.
  //   2. On window focus / tab becoming visible — sync immediately.
  //      This is the dominant real-world trigger: the user adds an
  //      event in Google Calendar, switches back to LabelCRM, and
  //      expects to see it right away.
  //   3. Every 30s as a fallback — for the case where the user stays
  //      on the calendar tab without ever leaving it.
  //
  // We dedupe through a ref so two triggers firing back-to-back
  // don't double-call the server.
  const syncInFlightRef = React.useRef(false);
  const runAutoSync = React.useCallback(async () => {
    if (syncInFlightRef.current) return;
    if (!gcalStatus.connected) return;
    syncInFlightRef.current = true;
    try {
      const res = await syncGoogleCalendarAction();
      if (!res.error) {
        await refreshGcalStatus();
        if (
          (res.pulled ?? 0) > 0 ||
          (res.deleted ?? 0) > 0 ||
          (res.updated ?? 0) > 0
        ) {
        // Refetch BOTH calendars and events in parallel. Previously we
        // only refreshed events — when the sync created a NEW mirror
        // calendar (per-Google-calendar routing), the events would
        // arrive with a `calendar_id` that wasn't in the client's
        // `calendars` state. `visibleEvents` then filtered them out
        // (`visibleCalendarIds.has(e.calendarId)` was false) and the
        // user saw the events disappear after sync — only a full
        // page refresh would bring them back. Refreshing the calendar
        // list here fixes the disappearing-events bug.
        const [freshEvents, freshCalendars] = await Promise.all([
          listCalendarEventsAction(),
          listCalendarsAction(),
        ]);
        setEvents(freshEvents);
        setCalendars(freshCalendars);
        }
      }
    } finally {
      syncInFlightRef.current = false;
    }
  }, [gcalStatus.connected, refreshGcalStatus]);

  React.useEffect(() => {
    if (!gcalStatus.connected) return;
    // Trigger 1 — sync on mount / connection flip.
    void runAutoSync();
    // Trigger 2 — sync whenever the page comes into focus.
    const onFocus = () => void runAutoSync();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void runAutoSync();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    // Trigger 3 — 15-second fallback for users who never leave the tab.
    const id = setInterval(() => void runAutoSync(), 15 * 1000);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      clearInterval(id);
    };
  }, [gcalStatus.connected, runAutoSync]);

  // Near-real-time: when Google's push webhook flags a sync request,
  // pull immediately instead of waiting for the poll interval.
  React.useEffect(() => {
    if (!gcalStatus.connected || !gcalStatus.syncRequestedAt) return;
    const requested = new Date(gcalStatus.syncRequestedAt).getTime();
    const last = gcalStatus.lastSyncedAt
      ? new Date(gcalStatus.lastSyncedAt).getTime()
      : 0;
    if (requested > last) void runAutoSync();
  }, [
    gcalStatus.connected,
    gcalStatus.syncRequestedAt,
    gcalStatus.lastSyncedAt,
    runAutoSync,
  ]);

  // Poll status every 10s while connected so webhook flags are picked up
  // even when the user stays on the calendar tab without refocusing.
  React.useEffect(() => {
    if (!gcalStatus.connected) return;
    const id = setInterval(() => void refreshGcalStatus(), 10 * 1000);
    return () => clearInterval(id);
  }, [gcalStatus.connected, refreshGcalStatus]);

  const handleGcalConnect = () => {
    // Server-side route initiates the OAuth flow with proper CSRF
    // state. The `from` param tells the callback to bounce the user
    // back HERE (the calendar page) instead of defaulting to
    // /dashboard/integrations.
    window.location.assign(
      "/api/integrations/google-calendar/connect?from=/dashboard/calendar",
    );
  };

  const handleGcalSync = async () => {
    setGcalLoading(true);
    setGcalMessage(null);
    try {
      const res = await syncGoogleCalendarAction();
      if (res.error) {
        setGcalMessage(`סנכרון נכשל: ${res.error}`);
      } else {
        const pulled = res.pulled ?? 0;
        const deleted = res.deleted ?? 0;
        const updated = res.updated ?? 0;
        setGcalMessage(
          `סנכרון הושלם — נוספו ${pulled}, עודכנו ${updated}, הוסרו ${deleted}`,
        );
        await refreshGcalStatus();
        const [freshEvents, freshCalendars] = await Promise.all([
          listCalendarEventsAction(),
          listCalendarsAction(),
        ]);
        setEvents(freshEvents);
        setCalendars(freshCalendars);
      }
    } finally {
      setGcalLoading(false);
    }
  };

  const handleGcalDisconnect = async () => {
    const ok = await confirm({
      title: "לנתק את חשבון Google Calendar?",
      body: (
        <>
          יומני Google והאירועים שיובאו מהם יוסרו מ-Label.
          <br />
          פגישות שנוצרו ב-Label יישארו.
        </>
      ),
      confirmLabel: "ניתוק",
      tone: "danger",
    });
    if (!ok) return;
    setGcalLoading(true);
    try {
      const res = await disconnectGoogleCalendarAction();
      await refreshGcalStatus();
      if (res.error) {
        setGcalMessage(`ניתוק נכשל: ${res.error}`);
        return;
      }
      const removed = res.deleted ?? 0;
      setGcalMessage(
        removed > 0
          ? `Google Calendar נותק — הוסרו ${removed} אירועים`
          : "Google Calendar נותק",
      );
      // Refetch in place — keeps any open dialog state intact.
      // Disconnect now also wipes Google mirror CALENDARS, so we
      // need to refresh both lists; otherwise the sidebar keeps
      // showing stale "YOSHIDA" / "Tasks" entries that point at
      // deleted rows.
      const [fresh, freshCalendars] = await Promise.all([
        listCalendarEventsAction(),
        listCalendarsAction(),
      ]);
      setEvents(fresh);
      setCalendars(freshCalendars);
      // No "events still look synced" follow-up any more: the disconnect
      // classifies by where each meeting was created (lib/google-calendar/
      // disconnect.ts), and the Label meetings it keeps deliberately retain
      // their Google id — that prompt would have offered to delete them.
    } finally {
      setGcalLoading(false);
    }
  };
  // Auto-open the new-event dialog when arriving from a Contact drawer.
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("new") !== "1") return;
    const linkedName = params.get("linkedContactName") ?? "";
     
    setNewEventLinkedName(linkedName);
     
    setNewEventSeed({ start: new Date() });
     
    setNewEventOpen(true);
    const url = new URL(window.location.href);
    url.searchParams.delete("new");
    url.searchParams.delete("linkedContactName");
    window.history.replaceState({}, "", url.toString());
  }, []);
  const [newCalendarOpen, setNewCalendarOpen] = React.useState(false);
  const [editCalendar, setEditCalendar] = React.useState<Calendar | null>(null);
  const [calMenu, setCalMenu] = React.useState<{
    calendar: Calendar;
    x: number;
    y: number;
  } | null>(null);
  const [deleteCalConfirm, setDeleteCalConfirm] =
    React.useState<Calendar | null>(null);
  // Unified toast — see src/components/ui/Toast.tsx.
  const { toast, showToast: showToastRaw, dismissToast } = useToast();
  // Errors get the red variant; the generic showToast helper still
  // routes there (most legacy call sites in this file are errors).
  const showToast = React.useCallback(
    (message: string) => showToastRaw({ message, variant: "error" }),
    [showToastRaw],
  );

  // Recycle Bin — same pattern as Tasks/Contacts: the event leaves the
  // grid at once, the server moves it to the bin immediately (and deletes
  // its Google copy), and "ביטול" restores it — re-creating it in Google.
  const undoEventRef = React.useRef<(() => void) | null>(null);
  const removeEventsToBin = React.useCallback(async (ids: string[]) => {
    const binIds: string[] = [];
    for (const id of ids) {
      const r = await deleteCalendarEventAction(id);
      if (r.error) {
        return binIds.length > 0 ? { snapshot: binIds } : { error: r.error };
      }
      binIds.push(...(r.binIds ?? []));
    }
    return { snapshot: binIds.length > 0 ? binIds : undefined };
  }, []);
  const onEventsDeleted = React.useCallback(
    (count: number, undoable: boolean) => {
      showToastRaw(
        undoable
          ? {
              message: deletedMessage("calendar_event", count),
              variant: "success",
              undoLabel: MOVED_TO_BIN_UNDO_LABEL,
              onUndo: () => {
                undoEventRef.current?.();
                undoEventRef.current = null;
              },
            }
          : { message: deletedMessage("calendar_event", count) },
      );
    },
    [showToastRaw],
  );
  const onEventDeleteError = React.useCallback(
    (msg: string) => showToastRaw({ message: msg, variant: "error" }),
    [showToastRaw],
  );
  const onEventsRestored = React.useCallback(
    (count: number) =>
      showToastRaw({ message: restoredMessage("calendar_event", count) }),
    [showToastRaw],
  );
  const commitEventDelete = useUndoableDelete<CalendarEvent, string[]>({
    setItems: setEvents,
    remove: removeEventsToBin,
    restore: restoreFromBin,
    undoRef: undoEventRef,
    onDeleted: onEventsDeleted,
    onError: onEventDeleteError,
    onRestored: onEventsRestored,
  });
  React.useEffect(
    () => () => {
      /* Toast timer cleanup is handled inside the useToast hook. */
    },
    [],
  );

  // Hydrate the saved view-mode preference post-mount so SSR markup matches
  // and we don't fight with hydration if the user previously picked week/day.
  React.useEffect(() => {
    try {
      const v = localStorage.getItem(VIEW_STORAGE_KEY);
      if (v === "month" || v === "week" || v === "day") {
         
        setView(v);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const switchView = (next: ViewMode) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  };

  /* ---------------- visibility ---------------- */
  const visibleCalendarIds = React.useMemo(
    () => new Set(calendars.filter((c) => c.isVisible).map((c) => c.id)),
    [calendars],
  );
  const visibleEvents = React.useMemo(
    () => events.filter((e) => visibleCalendarIds.has(e.calendarId)),
    [events, visibleCalendarIds],
  );

  /* ---------------- date navigation ---------------- */
  const goPrev = () => {
    if (view === "month") {
      setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1));
    } else if (view === "week") {
      setCursor(addDays(cursor, -7));
    } else {
      setCursor(addDays(cursor, -1));
    }
  };
  const goNext = () => {
    if (view === "month") {
      setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1));
    } else if (view === "week") {
      setCursor(addDays(cursor, 7));
    } else {
      setCursor(addDays(cursor, 1));
    }
  };
  const goToday = () => setCursor(startOfDay(new Date()));

  /* ---------------- CRUD ---------------- */
  const handleCreateCalendar = async (input: {
    name: string;
    color: string;
    teamLabel: string;
  }): Promise<{ error?: string } | void> => {
    const res = await createCalendarAction(input);
    if (res.error || !res.data) {
      return { error: res.error ?? "יצירת היומן נכשלה" };
    }
    setCalendars((p) => [...p, res.data!]);
    setNewCalendarOpen(false);
  };
  const handleUpdateCalendar = async (
    id: string,
    patch: Partial<Calendar>,
  ) => {
    // Optimistic: visibility toggles, renames, and color swatches should
    // flip immediately. Roll back to `before` if the server rejects.
    const before = calendars.find((c) => c.id === id);
    if (!before) return;
    setCalendars((p) =>
      p.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    );
    const res = await updateCalendarAction(id, patch);
    if (res.error || !res.data) {
      setCalendars((p) => p.map((c) => (c.id === id ? before : c)));
      return;
    }
    setCalendars((p) => p.map((c) => (c.id === id ? res.data! : c)));
  };
  const handleDeleteCalendar = async (id: string) => {
    // Recycle Bin — the calendar and its events leave the grid at once; the
    // server moves them to the bin as one entry, and "ביטול" restores all.
    const removedCal = calendars.find((c) => c.id === id);
    if (!removedCal) return;
    const removedEvents = events.filter((e) => e.calendarId === id);
    const takeOut = () => {
      setCalendars((p) => p.filter((c) => c.id !== id));
      setEvents((p) => p.filter((e) => e.calendarId !== id));
    };
    const putBack = () => {
      setCalendars((p) =>
        p.some((c) => c.id === id)
          ? p
          : [...p, removedCal].sort((a, b) => a.position - b.position),
      );
      setEvents((p) => {
        const have = new Set(p.map((e) => e.id));
        return [...p, ...removedEvents.filter((e) => !have.has(e.id))];
      });
    };
    takeOut();
    const res = await deleteCalendarAction(id);
    if (res.error) {
      putBack();
      showToast(res.error);
      return;
    }
    const binIds = res.binIds ?? [];
    showToastRaw({
      // BUG-014 — a connected Google calendar is removed from Label only;
      // Google is untouched.
      message: res.google ? CALENDAR_REMOVED_MESSAGE : deletedMessage("calendar"),
      variant: "success",
      ...(binIds.length > 0
        ? {
            undoLabel: MOVED_TO_BIN_UNDO_LABEL,
            onUndo: () => {
              putBack();
              void restoreFromBin(binIds).then((r) => {
                if (r.error) {
                  takeOut();
                  showToastRaw({ message: r.error, variant: "error" });
                  return;
                }
                showToastRaw({ message: restoredMessage("calendar") });
              });
            },
          }
        : {}),
    });
  };
  const handleCreateEvent = async (input: {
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
    addMeet: boolean;
    participants: string[];
  }): Promise<{ error?: string } | void> => {
    const { addMeet, ...eventInput } = input;
    // Spec 6.3 — same dialog handles edit too. When `editingEvent` is
    // set, route the save through update instead of create.
    if (editingEvent) {
      const res = await updateCalendarEventAction(editingEvent.id, eventInput, {
        addMeet,
      });
      if (res.error || !res.data) {
        return { error: res.error ?? "עדכון הפגישה נכשל" };
      }
      setEvents((p) => p.map((e) => (e.id === res.data!.id ? res.data! : e)));
      setNewEventOpen(false);
      setNewEventSeed(null);
      setEditingEvent(null);
      // Refresh the quick view with the updated values so the user sees
      // their edit immediately on the right-hand panel.
      setOpenEvent(res.data!);
      return;
    }
    const res = await createCalendarEventAction(eventInput, { addMeet });
    if (res.error || !res.data) {
      return { error: res.error ?? "יצירת האירוע נכשלה" };
    }
    setEvents((p) => [...p, res.data!]);
    setNewEventOpen(false);
    setNewEventSeed(null);
  };
  // Task creation from the same dialog (the "משימה" toggle). Routes to
  // the global tasks store; no calendar event is created. The dialog's
  // contract returns the same `{ error? } | void` shape so it can render
  // the same error path.
  const handleCreateTaskFromDialog = async (
    input: NewEventTaskInput,
  ): Promise<{ error?: string } | void> => {
    const res = await createTaskAction({
      title: input.title,
      description: input.description,
      dueDate: input.dueDate,
      reminderAt: null,
      linkedEntity: input.linkedEntity,
    });
    if (res.error || !res.data) {
      return { error: res.error ?? "יצירת המשימה נכשלה" };
    }
    setNewEventOpen(false);
    setNewEventSeed(null);
  };

  // Right-click context menu over an event chip / block. The grids
  // call `setEventMenu` from their onContextMenu handlers; the menu
  // closes on outside-click + ESC (see effect below).
  const [eventMenu, setEventMenu] = React.useState<{
    event: CalendarEvent;
    x: number;
    y: number;
  } | null>(null);
  const eventMenuRef = React.useRef<HTMLDivElement>(null);
  // Tracks the in-flight context-menu delete so the button can show a
  // spinner. Unlike the regular `handleDeleteEvent` (optimistic), the
  // right-click "מחיקה" waits for the server with a spinner; both move the
  // event to the Recycle Bin and offer "ביטול".
  const [eventMenuDeleting, setEventMenuDeleting] = React.useState(false);

  const handleEventMenuDelete = React.useCallback(
    async (eventId: string) => {
      const snapshot = events.find((e) => e.id === eventId);
      if (!snapshot) return;

      setEventMenuDeleting(true);
      try {
        const res = await deleteCalendarEventAction(eventId);
        if (res.error) {
          showToastRaw({ message: res.error, variant: "error" });
          return;
        }
        // Remove from local state only AFTER the server confirms.
        setEvents((prev) => prev.filter((e) => e.id !== eventId));
        setEventMenu(null);

        // Recycle Bin — "ביטול" restores the event from the bin: same id,
        // same data, and (for a synced event) re-created in Google.
        const binIds = res.binIds ?? [];
        showToastRaw({
          message: deletedMessage("calendar_event"),
          variant: "success",
          ...(binIds.length > 0
            ? {
                undoLabel: MOVED_TO_BIN_UNDO_LABEL,
                onUndo: () => {
                  setEvents((prev) =>
                    prev.some((e) => e.id === snapshot.id)
                      ? prev
                      : [snapshot, ...prev],
                  );
                  void restoreFromBin(binIds).then((r) => {
                    if (r.error) {
                      setEvents((prev) =>
                        prev.filter((e) => e.id !== snapshot.id),
                      );
                      showToastRaw({ message: r.error, variant: "error" });
                      return;
                    }
                    showToastRaw({ message: restoredMessage("calendar_event") });
                  });
                },
              }
            : {}),
        });
      } finally {
        setEventMenuDeleting(false);
      }
    },
    [events, setEvents, showToastRaw],
  );

  React.useEffect(() => {
    if (!eventMenu) return;
    // Native mousedown at document level fires BEFORE React's
    // synthetic click on the menu button. If we close on every
    // mousedown, the button unmounts before its click handler fires
    // — that was the "buttons do nothing" bug. Gate on whether the
    // event target is inside the menu via a ref: clicks INSIDE
    // don't close (their own onClick will run; we close after via
    // the option's handler), only clicks OUTSIDE close.
    const onDown = (e: MouseEvent) => {
      // Keep the menu open while a delete is committing — the spinner
      // needs to render on its anchor button. Once the delete settles
      // the handler calls `setEventMenu(null)` itself.
      if (eventMenuDeleting) return;
      const node = eventMenuRef.current;
      if (node && e.target instanceof Node && node.contains(e.target)) return;
      setEventMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !eventMenuDeleting) setEventMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [eventMenu, eventMenuDeleting]);

  const handleDeleteEvent = (id: string) => {
    if (!canEdit) return;
    // Recycle Bin: gone from the grid now, moved to the bin on the server
    // now; the toast offers "ביטול" once the server confirms.
    const removed = events.find((e) => e.id === id);
    if (!removed) return;
    void commitEventDelete([id], [removed]);
    setOpenEvent(null);
  };

  /* ---------------- view-area header ---------------- */
  const headerLabel = (() => {
    if (view === "month") {
      return `${MONTHS_HE[cursor.getMonth()]} ${cursor.getFullYear()}`;
    }
    if (view === "week") {
      const ws = startOfWeek(cursor);
      return `${MONTHS_HE[ws.getMonth()]} ${ws.getFullYear()}`;
    }
    return `${MONTHS_HE[cursor.getMonth()]} ${cursor.getFullYear()}`;
  })();

  return (
    // `dir="rtl"` + default `flex-row` already places the first child on the
    // physical-right (RTL start). The aside is declared first so it lands
    // on the right, with the main grid on its left.
    //
    // `translate="no"` opts the whole calendar surface out of Chrome's
    // built-in page translator. Without it, Chrome rewrites Hebrew UI
    // strings to English after SSR completes, which then mismatches
    // React's hydrated tree and throws a hydration warning. We use the
    // same guard on Tasks/Contacts/Documents for the same reason.
    <div className="flex h-full min-h-0" dir="rtl" translate="no">
      {confirmDialog}
      {/* Right rail: mini-calendar + calendar list + Google connect. */}
      <aside className="hidden w-[340px] shrink-0 border-l border-[var(--color-border-soft)] bg-white p-4 lg:block">
        {/* Create-event CTA — compact white pill hugging its content; sits
            on the RTL start (right) of the sidebar. Source order
            [disc, label]: disc first → RTL start (right), label second →
            RTL end (left). Padding is asymmetric: small ps (right) so the
            disc sits flush, larger pe (left) so the label has breathing
            room before the left edge. */}
        {canEdit && (
          <button
            type="button"
            onClick={() => {
              setNewEventSeed({ start: startOfDay(new Date()) });
              setNewEventOpen(true);
            }}
            className="group inline-flex h-12 items-center gap-3 rounded-full border border-[var(--color-border-soft)] bg-white pe-5 ps-1.5 text-[15px] font-bold text-[var(--color-fg)] shadow-[0_2px_10px_rgba(15,17,21,0.06)] transition-shadow hover:shadow-[0_4px_16px_rgba(15,17,21,0.10)]"
          >
            <span className="grid h-9 w-9 place-items-center rounded-full bg-[var(--color-primary)] text-white transition-transform group-hover:scale-105">
              <PlusGlyph />
            </span>
            <span>יצירת אירוע</span>
          </button>
        )}

        <MiniCalendar cursor={cursor} onPick={(d) => setCursor(d)} />

        <div className="mt-6 flex items-center justify-between border-t border-[var(--color-border-soft)] pt-4">
          <span className="text-[14px] font-bold text-[var(--color-fg)]">
            היומנים שלי
          </span>
          {canEdit && (
            <button
              type="button"
              onClick={() => setNewCalendarOpen(true)}
              aria-label="הוסף יומן"
              className="grid h-7 w-7 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
            >
              <PlusGlyph />
            </button>
          )}
        </div>
        <ul className="mt-2 flex flex-col gap-1">
          {calendars.map((c) => (
            <li
              key={c.id}
              className="group flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-[var(--color-bg-soft)]"
            >
              <button
                type="button"
                onClick={() =>
                  handleUpdateCalendar(c.id, { isVisible: !c.isVisible })
                }
                // QA BUG-012 — it looks and acts like a checkbox; the name
                // said which way it would flip ("הסתר יומן", pressed) but
                // never which calendar. State lives in aria-checked now.
                role="checkbox"
                aria-checked={c.isVisible}
                aria-label={`הצגת היומן ${c.name}`}
                className="grid h-5 w-5 place-items-center rounded-[5px]"
                style={{
                  backgroundColor: c.isVisible ? c.color : "transparent",
                  border: c.isVisible
                    ? "none"
                    : `1.5px solid ${c.color}`,
                }}
              >
                {c.isVisible && (
                  <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
                    <path
                      d="M2.5 6.3 4.8 8.6 9.5 3.4"
                      stroke="white"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </button>
              <span className="flex-1 truncate text-[14px] text-[var(--color-fg)]">
                {c.name}
              </span>
              <button
                type="button"
                onClick={(e) =>
                  setCalMenu({
                    calendar: c,
                    x: e.clientX,
                    y: e.clientY,
                  })
                }
                aria-label="פעולות"
                className="grid h-6 w-6 place-items-center rounded-full text-[var(--color-fg-subtle)] opacity-0 transition-opacity hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)] group-hover:opacity-100"
              >
                <DotsVerticalGlyph />
              </button>
            </li>
          ))}
        </ul>

        <div className="mt-6 border-t border-[var(--color-border-soft)] pt-4">
          <p className="mb-3 text-[12px] font-semibold text-[var(--color-fg-muted)]">
            יומנים נוספים
          </p>

          {/* Spec 9.1 — Google Calendar sidebar widget. Two visual
              states: NOT connected → black "חבר Google Calendar"
              button. CONNECTED → email row + sync / disconnect
              actions + last-synced timestamp. */}
          {!gcalStatus.connected ? (
            <button
              type="button"
              onClick={handleGcalConnect}
              data-tour="calendar-google"
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full border border-[var(--color-border)] bg-white px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              <span>חבר Google</span>
              <GoogleGlyph />
            </button>
          ) : (
            <div className="rounded-xl border border-[var(--color-border-soft)] bg-white p-3">
              <div className="flex items-start gap-2">
                <GoogleGlyph />
                <div className="min-w-0 flex-1 text-right">
                  <p className="text-[12.5px] font-semibold text-[var(--color-fg)]">
                    מחובר
                  </p>
                  {gcalStatus.email && (
                    <p
                      dir="ltr"
                      className="mt-0.5 truncate text-right text-[11.5px] text-[var(--color-fg-muted)]"
                    >
                      {gcalStatus.email}
                    </p>
                  )}
                  {gcalStatus.lastSyncedAt && (
                    <p className="mt-1 text-[11px] text-[var(--color-fg-subtle)]">
                      סנכרון אחרון:{" "}
                      {new Date(gcalStatus.lastSyncedAt).toLocaleString("he-IL")}
                    </p>
                  )}
                </div>
              </div>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleGcalSync()}
                  disabled={gcalLoading}
                  className="flex-1 rounded-lg bg-[var(--color-fg)] px-3 py-1.5 text-[12px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {gcalLoading ? "מסנכרן…" : "סנכרן עכשיו"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleGcalDisconnect()}
                  disabled={gcalLoading}
                  className="rounded-lg border border-[var(--color-border)] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#FF2056] transition-colors hover:bg-[#FFE0E2] disabled:opacity-50"
                >
                  נתק
                </button>
              </div>
            </div>
          )}

          {/* Inline feedback — success or error string from the last
              action. Auto-clears when the user takes another action. */}
          {gcalMessage && (
            <p className="mt-2 text-[11.5px] text-[var(--color-fg-muted)]">
              {gcalMessage}
            </p>
          )}
        </div>
      </aside>

      {/* Main grid area */}
      <main className="flex flex-1 flex-col min-w-0">
        {/* Top bar. RTL order (right → left) matches the design:
              month label | < | > | "היום" .......... view-toggle pill
            Source-wise that means the right-cluster comes first (lands on
            RTL-start = physical right) and the view-toggle comes second
            (lands on RTL-end = physical left). */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border-soft)] bg-white px-4 py-4 sm:gap-4 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="text-[16px] font-bold text-[var(--color-fg)]">
              {headerLabel}
            </span>
            {/* RTL conventions:
                  goPrev  → right-pointing chevron (>) — "back" goes right
                  goNext  → left-pointing  chevron (<) — "forward" goes left */}
            <button
              type="button"
              onClick={goPrev}
              aria-label="הקודם"
              className="grid h-9 w-9 place-items-center rounded-lg text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label="הבא"
              className="grid h-9 w-9 place-items-center rounded-lg text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>
            <button
              type="button"
              onClick={goToday}
              className="h-9 rounded-lg border border-[var(--color-border)] bg-white px-4 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
            >
              היום
            </button>
          </div>

          <div data-tour="calendar-views" className="inline-flex items-center gap-1 rounded-xl bg-[var(--color-bg-soft)] p-1">
            {(
              [
                { v: "month", label: "חודש" },
                { v: "week", label: "שבוע" },
                { v: "day", label: "יום" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.v}
                type="button"
                onClick={() => switchView(tab.v)}
                aria-pressed={view === tab.v}
                className={[
                  "h-9 rounded-lg px-4 text-[14px] font-medium transition-colors",
                  view === tab.v
                    ? "bg-white text-[var(--color-fg)] shadow-[0_1px_2px_rgba(15,17,21,0.06)]"
                    : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
                ].join(" ")}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Spec 8 §22 — the Google connect control lives in the right rail,
            which is desktop-only (`hidden lg:block`), so a phone had no way to
            connect Google Calendar from this screen, nor to see the result of
            the OAuth round-trip. Same connect route as the rail button; below
            lg only, and only while not connected. Spec 8 §1 — the calendar
            tour's anchor on phones ("calendar-google-mobile"). */}
        {gcalChecked && (!gcalStatus.connected || gcalMessage) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[var(--color-border-soft)] bg-white px-4 py-2.5 lg:hidden">
            {!gcalStatus.connected && (
              <button
                type="button"
                onClick={handleGcalConnect}
                data-tour="calendar-google-mobile"
                className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-full border border-[var(--color-border)] bg-white px-4 text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span>חיבור Google Calendar</span>
                <GoogleGlyph />
              </button>
            )}
            {gcalMessage && (
              <p className="min-w-0 text-[11.5px] text-[var(--color-fg-muted)]">
                {gcalMessage}
              </p>
            )}
          </div>
        )}

        {/* Grid + side panel. Flex-row in RTL: first child (grid) lands
            on the right (next to the mini-calendar sidebar), second child
            (event panel) lands on the left, shrinking the grid by the
            panel's width — matches the design where opening an event
            squeezes the calendar instead of overlaying it. */}
        <div className="flex flex-1 min-h-0">
          <div className="flex-1 min-w-0 overflow-auto bg-white">
            {view === "month" && (
              <MonthGrid
                cursor={cursor}
                events={visibleEvents}
                calendars={calendars}
                onPickDay={(d) => {
                  if (!canEdit) return;
                  setNewEventSeed({ start: d });
                  setNewEventOpen(true);
                }}
                onPickEvent={setOpenEvent}
                onEventContextMenu={(ev, e) => {
                  ev.preventDefault();
                  setEventMenu({ event: e, x: ev.clientX, y: ev.clientY });
                }}
              />
            )}
            {view === "week" && (
              <TimeGrid
                days={Array.from({ length: 7 }, (_, i) =>
                  addDays(startOfWeek(cursor), i),
                )}
                events={visibleEvents}
                calendars={calendars}
                onPickSlot={(start) => {
                  if (!canEdit) return;
                  setNewEventSeed({ start, exact: true });
                  setNewEventOpen(true);
                }}
                onPickEvent={setOpenEvent}
                onEventContextMenu={(ev, e) => {
                  ev.preventDefault();
                  setEventMenu({ event: e, x: ev.clientX, y: ev.clientY });
                }}
                onPickDayHeader={(d) => {
                  setCursor(startOfDay(d));
                  setView("day");
                }}
              />
            )}
            {view === "day" && (
              <TimeGrid
                days={[startOfDay(cursor)]}
                events={visibleEvents}
                calendars={calendars}
                onPickSlot={(start) => {
                  if (!canEdit) return;
                  setNewEventSeed({ start, exact: true });
                  setNewEventOpen(true);
                }}
                onPickEvent={setOpenEvent}
                onEventContextMenu={(ev, e) => {
                  ev.preventDefault();
                  setEventMenu({ event: e, x: ev.clientX, y: ev.clientY });
                }}
              />
            )}
          </div>
          {openEvent && (
            <EventQuickView
              event={openEvent}
              calendar={
                calendars.find((c) => c.id === openEvent.calendarId) ?? null
              }
              onClose={() => setOpenEvent(null)}
              onDelete={() => handleDeleteEvent(openEvent.id)}
              canDelete={canEdit}
              onEdit={() => {
                // Spec 6.3 — open the same NewEventDialog in edit
                // mode, pre-filled from the currently-open event.
                setEditingEvent(openEvent);
                setNewEventSeed({ start: new Date(openEvent.startsAt) });
                setNewEventOpen(true);
              }}
            />
          )}

          {/* Right-click context menu over an event chip / block.
              `position: fixed` so the coordinates from the native
              MouseEvent translate directly. `mousedown` is
              stopPropagation'd so the outside-click listener that
              closes the menu doesn't fire when the user clicks an
              option INSIDE it. */}
          {eventMenu && (
            <div
              ref={eventMenuRef}
              role="menu"
              dir="rtl"
              style={{
                position: "fixed",
                top: eventMenu.y,
                left: eventMenu.x,
                zIndex: 90,
              }}
              className="min-w-[140px] overflow-hidden rounded-xl border border-[var(--color-border-soft)] bg-white shadow-[0_12px_40px_rgba(15,17,21,0.18)]"
            >
              <button
                type="button"
                onClick={() => {
                  // Mirror the EventQuickView "edit" path so the same
                  // NewEventDialog opens pre-filled in edit mode.
                  setEditingEvent(eventMenu.event);
                  setNewEventSeed({ start: new Date(eventMenu.event.startsAt) });
                  setNewEventOpen(true);
                  setEventMenu(null);
                }}
                disabled={eventMenuDeleting}
                className="flex w-full items-center gap-2 px-3 py-2 text-right text-[13px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <PencilTinyMenuGlyph />
                עריכה
              </button>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    void handleEventMenuDelete(eventMenu.event.id);
                  }}
                  disabled={eventMenuDeleting}
                  aria-busy={eventMenuDeleting || undefined}
                  className="relative flex w-full items-center gap-2 border-t border-[var(--color-border-soft)] px-3 py-2 text-right text-[13px] font-medium text-[#FF2056] transition-colors hover:bg-[#FFE0E2] disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {/* Invisible label preserves button width during the
                      spinner overlay so the menu doesn't jiggle. */}
                  <span
                    className={[
                      "flex items-center gap-2",
                      eventMenuDeleting ? "invisible" : "",
                    ].join(" ")}
                  >
                    <TrashTinyMenuGlyph />
                    מחיקה
                  </span>
                  <ButtonSpinner loading={eventMenuDeleting} size={14} />
                </button>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Dialogs */}
      {newEventOpen && newEventSeed && calendars.length > 0 && (
        <NewEventDialog
          calendars={calendars}
          contacts={contacts}
          initial={{ start: newEventSeed.start, exact: newEventSeed.exact }}
          initialLinkedEntity={newEventLinkedName}
          // Spec 6.3 — edit-mode props. Both fall back to undefined in
          // create mode so the dialog behaves identically to before.
          editingEventId={editingEvent?.id}
          // Delete was only reachable from the quick-view and the right-click
          // menu — never from the dialog people open to change an event.
          onDelete={
            editingEvent && canEdit
              ? () => handleDeleteEvent(editingEvent.id)
              : undefined
          }
          googleConnected={gcalStatus.connected}
          initialValues={
            editingEvent
              ? {
                  title: editingEvent.title,
                  description: editingEvent.description,
                  location: editingEvent.location,
                  linkedEntity: editingEvent.linkedEntity,
                  calendarId: editingEvent.calendarId,
                  startsAt: editingEvent.startsAt,
                  endsAt: editingEvent.endsAt,
                  allDay: editingEvent.allDay,
                  reminderMinutes: editingEvent.reminderMinutes,
                  recurrence: editingEvent.recurrence,
                  recurrenceRule: editingEvent.recurrenceRule,
                  availability: editingEvent.availability,
                  meetLink: editingEvent.meetLink,
                  participants: editingEvent.participants,
                }
              : undefined
          }
          onClose={() => {
            setNewEventOpen(false);
            setNewEventSeed(null);
            setNewEventLinkedName("");
            setEditingEvent(null);
          }}
          onSave={handleCreateEvent}
          // Task toggle is suppressed in edit mode by the dialog
          // itself (see `!isEdit` check), so this stays safe.
          onSaveTask={handleCreateTaskFromDialog}
        />
      )}

      {(newCalendarOpen || editCalendar) && (
        <NewCalendarDialog
          initial={editCalendar ?? undefined}
          onClose={() => {
            setNewCalendarOpen(false);
            setEditCalendar(null);
          }}
          onSave={async (input) => {
            if (editCalendar) {
              await handleUpdateCalendar(editCalendar.id, input);
            } else {
              await handleCreateCalendar(input);
            }
            setEditCalendar(null);
            setNewCalendarOpen(false);
          }}
        />
      )}


      {deleteCalConfirm && (
        <DeleteCalendarConfirmDialog
          calendar={deleteCalConfirm}
          onCancel={() => setDeleteCalConfirm(null)}
          onConfirm={async () => {
            const id = deleteCalConfirm.id;
            setDeleteCalConfirm(null);
            await handleDeleteCalendar(id);
          }}
        />
      )}

      {/* Project-wide toast — unified component. */}
      <Toaster>
        {toast && <Toast {...toast} onDismiss={dismissToast} />}
      </Toaster>

      {calMenu &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[60]"
              onClick={() => setCalMenu(null)}
            />
            <div
              dir="rtl"
              style={{ left: calMenu.x, top: calMenu.y }}
              className="fixed z-[70] w-[180px] overflow-hidden rounded-2xl bg-white py-1.5 shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
            >
              {canEdit && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setCalMenu(null);
                      setNewEventSeed({ start: startOfDay(new Date()) });
                      setNewEventOpen(true);
                    }}
                    className="block w-full px-4 py-2 text-right text-[13px] text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]"
                  >
                    + יצירת אירוע חדש
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditCalendar(calMenu.calendar);
                      setCalMenu(null);
                    }}
                    className="block w-full px-4 py-2 text-right text-[13px] text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]"
                  >
                    ✏ עריכה/הרשאות
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  handleUpdateCalendar(calMenu.calendar.id, {
                    isVisible: !calMenu.calendar.isVisible,
                  });
                  setCalMenu(null);
                }}
                className="block w-full px-4 py-2 text-right text-[13px] text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]"
              >
                👁 {calMenu.calendar.isVisible ? "הסתרה" : "הצגה"}
              </button>
              {canEdit && (
                <>
                  <div className="mx-3 my-1 h-px bg-[var(--color-border-soft)]" />
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteCalConfirm(calMenu.calendar);
                      setCalMenu(null);
                    }}
                    className="block w-full px-4 py-2 text-right text-[13px] font-medium text-[#FF2056] hover:bg-[#FF2056]/8"
                  >
                    🗑 {calMenu.calendar.externalCalendarId ? "הסרה מ-Label" : "מחיקה"}
                  </button>
                </>
              )}
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}

/* ===========================================================================
 * Month grid (6 × 7 day cells)
 * ========================================================================= */
function MonthGrid({
  cursor,
  events,
  calendars,
  onPickDay,
  onPickEvent,
  onEventContextMenu,
}: {
  cursor: Date;
  events: CalendarEvent[];
  calendars: Calendar[];
  onPickDay: (d: Date) => void;
  onPickEvent: (e: CalendarEvent) => void;
  /** Right-click on an event chip. Parent decides whether to show a
   *  menu, copy a link, etc. — the grid just forwards the native
   *  React event + the event row. */
  onEventContextMenu?: (
    ev: React.MouseEvent<HTMLElement>,
    e: CalendarEvent,
  ) => void;
}) {
  const cells = monthGridDays(cursor.getFullYear(), cursor.getMonth());
  const today = new Date();
  const calColor = (id: string) =>
    calendars.find((c) => c.id === id)?.color ?? "#7DD3FC";

  return (
    // Mobile-first month view: the 7-column grid compresses to the viewport
    // (Google-Calendar style) — event chips collapse to colored dots and
    // weekday names to initials; ≥sm restores the full desktop grid.
    <div className="grid h-full min-w-0 grid-rows-[auto_1fr] sm:min-w-[720px]">
      <div className="grid grid-cols-7 border-b border-[var(--color-border-soft)] bg-white">
        {WEEKDAYS_HE.map((w, i) => (
          <div
            key={w}
            className="px-1 py-2 text-center text-[12px] font-medium text-[var(--color-fg-muted)] sm:px-3"
          >
            <span className="sm:hidden">{WEEKDAYS_HE_SHORT[i]}</span>
            <span className="hidden sm:inline">{w}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 grid-rows-6">
        {cells.map((d, i) => {
          const isThisMonth = d.getMonth() === cursor.getMonth();
          const isToday = isSameDay(d, today);
          const dayEvents = eventsOnDay(events, d).slice(0, 3);
          const overflow = eventsOnDay(events, d).length - dayEvents.length;
          return (
            <button
              key={i}
              type="button"
              onClick={() => onPickDay(d)}
              className={[
                "flex min-w-0 flex-col items-stretch border border-[var(--color-border-soft)] p-1 text-right transition-colors hover:bg-[var(--color-bg-soft)]/50 sm:p-2",
                isThisMonth ? "bg-white" : "bg-[var(--color-bg-soft)]/30",
              ].join(" ")}
            >
              <span
                className={[
                  "self-start text-[12px] font-semibold sm:text-[13px]",
                  isToday
                    ? "grid h-6 w-6 place-items-center rounded-full bg-[var(--color-primary)] text-white sm:h-7 sm:w-7"
                    : isThisMonth
                      ? "text-[var(--color-fg)]"
                      : "text-[var(--color-fg-subtle)]",
                ].join(" ")}
              >
                {d.getDate()}
              </span>
              {/* Phones: dots only — cells are ~55px wide, chips can't fit.
                  Tapping the day opens it, which is the touch affordance. */}
              <span className="mt-1 flex flex-wrap items-center gap-0.5 sm:hidden">
                {dayEvents.map((e) => (
                  <span
                    key={e.id}
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: calColor(e.calendarId) }}
                  />
                ))}
                {overflow > 0 && (
                  <span className="text-[9px] leading-none text-[var(--color-fg-muted)]">
                    +{overflow}
                  </span>
                )}
              </span>
              <span className="mt-1 hidden flex-col gap-0.5 sm:flex">
                {dayEvents.map((e) => (
                  // Chip stays as the click target. A small arrow-out
                  // glyph at the visual left telegraphs "click to open"
                  // even though clicking the chip already does that.
                  <span
                    key={e.id}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onPickEvent(e);
                    }}
                    onContextMenu={(ev) => {
                      ev.stopPropagation();
                      onEventContextMenu?.(ev, e);
                    }}
                    className="group/event flex cursor-pointer items-center justify-between gap-1 rounded-md px-1.5 py-0.5 text-right text-[11px] font-medium"
                    style={{
                      // Tasks get a lighter fill + subtle border so they
                      // read as a checkbox-style row vs the solid event
                      // chip. Matches Google Calendar's own treatment.
                      backgroundColor: e.isTask
                        ? "transparent"
                        : calColor(e.calendarId) + "33",
                      boxShadow: e.isTask
                        ? `inset 0 0 0 1px ${calColor(e.calendarId)}55`
                        : undefined,
                      color: "#0F1115",
                    }}
                  >
                    <span className="line-clamp-1 min-w-0 flex items-center gap-1">
                      {e.isTask && (
                        <TaskCircleGlyph color={calColor(e.calendarId)} />
                      )}
                      {eventTimeLabel(e) && (
                        <span className="me-1 font-bold">
                          {eventTimeLabel(e)}
                        </span>
                      )}
                      {e.title || "ללא כותרת"}
                    </span>
                    <EventOpenGlyph />
                  </span>
                ))}
                {overflow > 0 && (
                  <span className="text-[10px] text-[var(--color-fg-muted)]">
                    +{overflow} נוספים
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ===========================================================================
 * Time grid (week or day) — full 24-hour axis, scrollable. On mount the
 * scroller jumps to ~7:00 so working hours are immediately visible without
 * hiding the early-morning / late-night rows.
 * ========================================================================= */
const HOURS = Array.from({ length: 24 }, (_, i) => i); // 0..23
const ROW_HEIGHT = 60; // px per hour
const DEFAULT_SCROLL_HOUR = 7;

function TimeGrid({
  days,
  events,
  calendars,
  onPickSlot,
  onPickEvent,
  onPickDayHeader,
  onEventContextMenu,
}: {
  days: Date[];
  events: CalendarEvent[];
  calendars: Calendar[];
  onPickSlot: (d: Date) => void;
  onPickEvent: (e: CalendarEvent) => void;
  // When provided, clicking a day header in week mode jumps to that day in
  // day mode. Omitted in day mode (no other day to jump to).
  onPickDayHeader?: (d: Date) => void;
  /** Right-click on an event block. Mirrors MonthGrid's handler so
   *  week + day views also surface the edit/delete context menu. */
  onEventContextMenu?: (
    ev: React.MouseEvent<HTMLElement>,
    e: CalendarEvent,
  ) => void;
}) {
  const today = new Date();
  const calColor = (id: string) =>
    calendars.find((c) => c.id === id)?.color ?? "#7DD3FC";
  const rootRef = React.useRef<HTMLDivElement | null>(null);

  // Pre-bucket events by day index so each column only iterates its share.
  // Split into all-day vs timed: all-day events render in a header band
  // right below the date row (Google-style); timed events render
  // positioned in the hour grid below.
  const dayBuckets = days.map((d) => {
    const all = eventsOnDay(events, d);
    return {
      allDay: all.filter((e) => e.allDay),
      timed: all.filter((e) => !e.allDay),
    };
  });
  // Height of the all-day band: row count = max across all days, so
  // the band stretches enough for the densest day; minimum one row so
  // the band still occupies a clean separation line even when empty.
  const ALL_DAY_ROW_HEIGHT = 22;
  const ALL_DAY_GAP = 2;
  const ALL_DAY_PADDING = 4;
  const maxAllDayRows = Math.max(
    0,
    ...dayBuckets.map((b) => b.allDay.length),
  );
  const allDayBandHeight =
    maxAllDayRows > 0
      ? maxAllDayRows * ALL_DAY_ROW_HEIGHT +
        (maxAllDayRows - 1) * ALL_DAY_GAP +
        ALL_DAY_PADDING * 2
      : 0;

  const GRID_HEIGHT = HOURS.length * ROW_HEIGHT;

  // Scroll the nearest scrollable ancestor to the default working-hour
  // position on mount. The parent <div> (the grid wrapper in CalendarView)
  // owns the overflow; we just nudge its scrollTop instead of introducing a
  // nested scroller here.
  React.useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    let scroller: HTMLElement | null = node.parentElement;
    while (scroller) {
      const overflowY = getComputedStyle(scroller).overflowY;
      if (overflowY === "auto" || overflowY === "scroll") break;
      scroller = scroller.parentElement;
    }
    if (scroller) scroller.scrollTop = DEFAULT_SCROLL_HOUR * ROW_HEIGHT;
  }, []);

  return (
    <div
      ref={rootRef}
      className={[
        "grid grid-cols-[60px_1fr] h-full",
        days.length > 1 ? "min-w-[720px]" : "",
      ].join(" ")}
    >
      {/* Time-axis. Labels are absolutely positioned at the same y
          coordinates as the hour lines in the day columns, so they read
          right next to each line instead of floating in cell centers.
          The header spacer is sticky so it stays flush with the pinned
          day-header row above the grid as the parent scrolls. */}
      <div className="relative border-l border-[var(--color-border-soft)]">
        <div className="sticky top-0 z-20 h-14 border-b border-[var(--color-border-soft)] bg-white" />
        {/* Spacer in the time-axis column that matches the all-day
            band height in the day columns so the rows line up. The
            "כל היום" label is right-aligned to mirror the hour
            labels below; hidden when no all-day events exist. */}
        {allDayBandHeight > 0 && (
          <div
            className="sticky z-10 flex items-center justify-end border-b border-[var(--color-border-soft)] bg-white pe-2 text-[10px] font-medium text-[var(--color-fg-muted)]"
            style={{ top: 56, height: allDayBandHeight }}
          >
            כל היום
          </div>
        )}
        <div className="relative" style={{ height: GRID_HEIGHT }}>
          {HOURS.map((h, hi) => (
            <span
              key={h}
              className="absolute -translate-y-1/2 pe-2 text-right text-[11px] text-[var(--color-fg-muted)]"
              style={{
                top: hi * ROW_HEIGHT,
                insetInlineEnd: 0,
              }}
            >
              {String(h).padStart(2, "0")}:00
            </span>
          ))}
        </div>
      </div>

      {/* Day columns */}
      <div className="grid" style={{ gridTemplateColumns: `repeat(${days.length}, 1fr)` }}>
        {/* Day headers — sticky so they stay visible while the hour grid
            scrolls underneath. Each header is a grid item (via `contents`)
            and gets its own sticky offset; the time-axis spacer pins on the
            same y so the header row reads as a single unit. In week mode
            each header is a button that jumps to that date in day mode. */}
        <div className="contents">
          {days.map((d, i) => {
            const isToday = isSameDay(d, today);
            const header = (
              <>
                {days.length > 1 && (
                  <span className="text-[11px] text-[var(--color-fg-muted)]">
                    {WEEKDAYS_HE_SHORT[d.getDay()]}
                  </span>
                )}
                <span
                  className={[
                    "grid h-9 w-9 place-items-center rounded-full text-[15px] font-bold",
                    isToday
                      ? "bg-[var(--color-primary)] text-white"
                      : "text-[var(--color-fg)]",
                  ].join(" ")}
                >
                  {d.getDate()}
                </span>
              </>
            );
            const cls =
              "sticky top-0 z-20 flex h-14 flex-col items-center justify-center border-b border-l border-[var(--color-border-soft)] bg-white last:border-l-0";
            if (onPickDayHeader) {
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => onPickDayHeader(d)}
                  className={`${cls} transition-colors hover:bg-[var(--color-bg-soft)]/60`}
                  aria-label={`עבור ליום ${d.getDate()}`}
                >
                  {header}
                </button>
              );
            }
            return (
              <div key={i} className={cls}>
                {header}
              </div>
            );
          })}
        </div>

        {/* All-day band — one row per day, stacked under the date
            header. Each day cell renders its all-day events as thin
            chips so they read like Google's "above the hour grid"
            band. Hidden when no day has any all-day events. */}
        {allDayBandHeight > 0 && (
          <div className="contents">
            {days.map((d, idx) => (
              <div
                key={`allday-${idx}`}
                className="sticky z-10 flex flex-col gap-[2px] border-b border-l border-[var(--color-border-soft)] bg-white p-1 last:border-l-0"
                style={{ top: 56, height: allDayBandHeight }}
              >
                {dayBuckets[idx].allDay.map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onPickEvent(e);
                    }}
                    onContextMenu={(ev) => {
                      ev.stopPropagation();
                      onEventContextMenu?.(ev, e);
                    }}
                    className="flex h-[22px] items-center gap-1 rounded-md px-2 text-right text-[11px] font-semibold"
                    style={{
                      backgroundColor: e.isTask
                        ? "transparent"
                        : calColor(e.calendarId) + "55",
                      boxShadow: e.isTask
                        ? `inset 0 0 0 1px ${calColor(e.calendarId)}55`
                        : undefined,
                      color: "#0F1115",
                    }}
                  >
                    {e.isTask && (
                      <TaskCircleGlyph color={calColor(e.calendarId)} />
                    )}
                    <span className="line-clamp-1">
                      {e.title || "ללא כותרת"}
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}

        {/* Hour rows + events overlay */}
        <div
          className="contents"
        >
          {days.map((d, idx) => (
            <div
              key={idx}
              className="relative border-l border-[var(--color-border-soft)] last:border-l-0"
              style={{ height: HOURS.length * ROW_HEIGHT }}
            >
              {HOURS.map((h, hi) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => {
                    const dt = new Date(d);
                    dt.setHours(h, 0, 0, 0);
                    onPickSlot(dt);
                  }}
                  className="absolute inset-x-0 border-b border-[var(--color-border-soft)] transition-colors hover:bg-[var(--color-bg-soft)]/40"
                  style={{ top: hi * ROW_HEIGHT, height: ROW_HEIGHT }}
                  aria-label={`צור אירוע ב-${String(h).padStart(2, "0")}:00`}
                />
              ))}
              {dayBuckets[idx].timed.map((e) => {
                const start = new Date(e.startsAt);
                const end = new Date(e.endsAt);
                const startMin = start.getHours() * 60 + start.getMinutes();
                const endMin = end.getHours() * 60 + end.getMinutes();
                const top =
                  ((startMin - HOURS[0] * 60) / 60) * ROW_HEIGHT;
                const height = Math.max(
                  ((endMin - startMin) / 60) * ROW_HEIGHT,
                  22,
                );
                if (top + height < 0 || top > HOURS.length * ROW_HEIGHT)
                  return null;
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onPickEvent(e);
                    }}
                    onContextMenu={(ev) => {
                      ev.stopPropagation();
                      onEventContextMenu?.(ev, e);
                    }}
                    className="absolute inset-x-1 z-[2] flex flex-col items-stretch rounded-lg px-2 py-1 text-right shadow-[0_1px_3px_rgba(15,17,21,0.08)]"
                    style={{
                      top,
                      height,
                      // Timed tasks: transparent + 1px colored
                      // outline + ○ icon prefix on the title row
                      // below. Matches Google Calendar's task chip
                      // treatment for time-bounded tasks.
                      backgroundColor: e.isTask
                        ? "transparent"
                        : calColor(e.calendarId) + "55",
                      boxShadow: e.isTask
                        ? `inset 0 0 0 1px ${calColor(e.calendarId)}55`
                        : "0_1px_3px_rgba(15,17,21,0.08)",
                      color: "#0F1115",
                    }}
                  >
                    <span className="text-[12px] font-bold line-clamp-2 flex items-center gap-1.5">
                      {e.isTask && (
                        <TaskCircleGlyph color={calColor(e.calendarId)} />
                      )}
                      <span className="min-w-0 truncate">
                        {e.title || "ללא כותרת"}
                      </span>
                    </span>
                    <span className="text-[11px] opacity-80">
                      {eventTimeLabel(e)}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ===========================================================================
 * Mini-calendar (right rail)
 * ========================================================================= */
function MiniCalendar({
  cursor,
  onPick,
}: {
  cursor: Date;
  onPick: (d: Date) => void;
}) {
  const [view, setView] = React.useState(
    () => new Date(cursor.getFullYear(), cursor.getMonth(), 1),
  );
  React.useEffect(() => {
    // Re-anchor when the main view jumps to a different month.
     
    setView(new Date(cursor.getFullYear(), cursor.getMonth(), 1));
  }, [cursor]);

  const cells = monthGridDays(view.getFullYear(), view.getMonth());
  const today = new Date();

  return (
    <div className="mt-6 px-1">
      <div className="mb-3 flex items-center justify-between px-1">
        <span className="text-[14px] font-semibold text-[var(--color-fg)]">
          {MONTHS_HE[view.getMonth()]} {view.getFullYear()}
        </span>
        <div className="flex items-center gap-0.5">
          {/* RTL: prev → "right" chevron, next → "left" chevron. */}
          <button
            type="button"
            onClick={() =>
              setView(new Date(view.getFullYear(), view.getMonth() - 1, 1))
            }
            aria-label="חודש קודם"
            className="grid h-7 w-7 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
          </button>
          <button
            type="button"
            onClick={() =>
              setView(new Date(view.getFullYear(), view.getMonth() + 1, 1))
            }
            aria-label="חודש הבא"
            className="grid h-7 w-7 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
          </button>
        </div>
      </div>
      <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-medium text-[var(--color-fg-muted)]">
        {WEEKDAYS_HE_SHORT.map((w) => (
          <span key={w} className="py-1">{w}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 text-center text-[12px]">
        {cells.map((d, i) => {
          const isThisMonth = d.getMonth() === view.getMonth();
          const isToday = isSameDay(d, today);
          const isCursor = isSameDay(d, cursor);
          // Google-style states:
          //   - Today: solid primary disc, white text (wins over "selected"
          //     when both apply, so today always reads as today).
          //   - Selected-but-not-today: tinted primary disc with primary text.
          //   - Out-of-month: subtle gray.
          //   - In-month: normal foreground with a neutral hover disc.
          let stateClass: string;
          if (isToday) {
            stateClass = "bg-[var(--color-primary)] font-semibold text-white";
          } else if (isCursor) {
            stateClass =
              "bg-[var(--color-primary)]/15 font-semibold text-[var(--color-primary)]";
          } else if (isThisMonth) {
            stateClass = "text-[var(--color-fg)] hover:bg-[var(--color-bg-soft)]";
          } else {
            stateClass =
              "text-[var(--color-fg-subtle)] hover:bg-[var(--color-bg-soft)]";
          }
          return (
            <button
              key={i}
              type="button"
              onClick={() => onPick(d)}
              className="grid place-items-center py-0.5"
            >
              <span
                className={[
                  "grid h-8 w-8 place-items-center rounded-full transition-colors",
                  stateClass,
                ].join(" ")}
              >
                {d.getDate()}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ===========================================================================
 * Delete-calendar confirmation — three-section layout (pink header with the
 * calendar identity, body with a high-emphasis warning callout, neutral
 * footer with destructive + cancel actions). Used in place of
 * window.confirm because deleting a calendar cascades to every event in it
 * and the user needs to see that consequence stated explicitly.
 * ========================================================================= */
function DeleteCalendarConfirmDialog({
  calendar,
  onCancel,
  onConfirm,
}: {
  calendar: Calendar;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}) {
  const [submitting, setSubmitting] = React.useState(false);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const confirm = async () => {
    setSubmitting(true);
    await onConfirm();
    setSubmitting(false);
  };

  const subtitle = calendar.teamLabel?.trim()
    ? `${calendar.teamLabel} (${calendar.name})`
    : calendar.name;
  // BUG-014 — a connected Google calendar is REMOVED from Label, never
  // deleted: the Google calendar and its events are not touched.
  const isGoogle = !!calendar.externalCalendarId;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      className="dialog-anim-backdrop fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="dialog-anim-card flex w-full max-w-[460px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      >
        {/* Header — pink-tinted bar. Source order is mirrored from a
            naive LTR build because we want the warning disc on the RTL
            start (right) and the close button on the RTL end (left).
            With dir="rtl" + flex-row the first child renders at the right
            and the last at the left, so order = [icon, title, close]. */}
        <div className="flex items-center gap-3 bg-[#FFEEF1] px-5 py-4">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#FFE0E2] text-[#FF2056]">
            <WarningGlyph size={20} />
          </span>
          <div className="min-w-0 flex-1 text-right">
            <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
              {isGoogle ? "הסרה מ-Label" : "מחיקת יומן"}
            </h2>
            <p className="mt-0.5 truncate text-[13px] text-[var(--color-fg-muted)]">
              {subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="סגור"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-white/60"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>

        {/* Body — question + emphasised warning callout. */}
        <div className="px-6 py-5">
          <p className="text-right text-[14px] leading-6 text-[var(--color-fg)]">
            {isGoogle
              ? <>האם להסיר את היומן &quot;{calendar.name}&quot; מ-Label?</>
              : <>האם אתה בטוח שברצונך למחוק את היומן &quot;{calendar.name}&quot;?</>}
          </p>
          <div className="mt-4 rounded-xl border border-[#FFC6CD] bg-[#FFF3F5] p-4 text-right">
            {/* Heading sits at the RTL start (right): icon to the LEFT of
                the "שים לב:" text. justify-start packs the cluster at the
                right; source order = [icon, text] → icon is rightmost in
                the cluster, but with dir=rtl the FIRST flex child renders
                rightmost so icon ends up on the right. We want text first
                visually, so source order = [text, icon]. */}
            <div className="mb-1 flex items-center justify-start gap-2 text-[14px] font-bold text-[var(--color-fg)]">
              <span>שים לב:</span>
              <WarningGlyph size={16} className="text-[#FF2056]" />
            </div>
            <p className="text-[13px] leading-6 text-[var(--color-fg-muted)]">
              {isGoogle
                ? "היומן והאירועים שלו יוסרו מ-Label בלבד והסנכרון שלו ייעצר. היומן ב-Google וכל האירועים שבו לא יושפעו. ניתן להחזיר אותו מסל המחזור במשך 30 יום."
                : "היומן וכל האירועים השייכים אליו יועברו לסל המחזור, ויישמרו בו 30 יום לפני מחיקה לצמיתות."}
            </p>
          </div>
        </div>

        {/* Footer — destructive button on the RTL end (left), cancel on
            the RTL start (right). justify-end packs the cluster at the
            LEFT in RTL; source order [cancel, delete] places cancel first
            (rightmost) and delete last (leftmost). */}
        <div className="flex items-center justify-end gap-3 bg-[var(--color-bg-soft)]/60 px-6 py-4">
          <button
            type="button"
            onClick={onCancel}
            className="h-11 rounded-xl border border-[var(--color-border)] bg-white px-5 text-[14px] font-medium text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
          >
            ביטול
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={submitting}
            aria-busy={submitting || undefined}
            className="relative inline-flex h-11 items-center gap-2 rounded-xl bg-[#FF2056] px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <span
              className={[
                "inline-flex items-center gap-2",
                submitting ? "invisible" : "",
              ].join(" ")}
            >
              <span>{isGoogle ? "הסרה מ-Label" : "מחק יומן"}</span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
              </svg>
            </span>
            <ButtonSpinner loading={submitting} />
          </button>
        </div>
      </div>
    </div>
  );
}

function WarningGlyph({
  size = 16,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 9v4M12 17h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
    </svg>
  );
}

/* ===========================================================================
 * Event quick view — rich panel matching the design.
 *
 * Positioning: docked on the LEFT edge of the viewport (next to where the
 * calendar grid sits), NOT centered. The backdrop uses `justify-start` and
 * left padding so the card lands on the left regardless of inherited
 * direction; the card itself flips to `dir="rtl"` for the Hebrew layout.
 *
 * Top bar (RTL right→left visual): video disc | close X.
 * Delete is reachable via a long-press on the close button (`onContextMenu`)
 * so the surface stays as clean as the design while the destructive action
 * is still available without bouncing through edit mode.
 * ========================================================================= */
export function EventQuickView({
  event,
  calendar,
  onClose,
  onDelete,
  onEdit,
  canDelete = true,
  presentation = "panel",
}: {
  event: CalendarEvent;
  calendar: Calendar | null;
  onClose: () => void;
  onDelete: () => void;
  onEdit?: () => void;
  /** Show the delete action. The calendar passes its edit permission;
   *  other callers keep the previous behaviour (delete available). */
  canDelete?: boolean;
  /** "panel" (default) = inline side panel for the calendar layout.
   *  "modal" = centered overlay with a backdrop, for reuse outside the
   *  calendar (e.g. the assistant page) where there's no grid row to sit in. */
  presentation?: "panel" | "modal";
}) {
  // Note 4.1 — delete straight from the panel, behind a confirmation.
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Escape belongs to the confirmation while it's open — closing the
      // panel underneath it would leave the confirm pointing at nothing.
      if (e.key === "Escape" && !confirmingDelete) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, confirmingDelete]);
  const requestDelete = () => {
    if (canDelete) setConfirmingDelete(true);
  };

  const s = new Date(event.startsAt);
  const en = new Date(event.endsAt);
  const fmtTime = (d: Date) =>
    `${String(d.getHours()).padStart(2, "0")}:${String(
      d.getMinutes(),
    ).padStart(2, "0")}`;
  const fmtDateOnly = (d: Date) =>
    `${String(d.getDate()).padStart(2, "0")}/${String(
      d.getMonth() + 1,
    ).padStart(2, "0")}/${d.getFullYear()}`;
  const dateLabel = fmtDateOnly(s);
  const timeLabel = event.allDay
    ? "כל היום"
    : `${fmtTime(s)} - ${fmtTime(en)}`;
  const isVideoLink =
    !!event.location && /^https?:\/\//i.test(event.location);
  // Spec 6.3 — show a Meeting Type chip derived from the location
  // field. A URL → online; non-URL location → in-person; otherwise
  // "פגישה" (generic meeting).
  const meetingType = event.allDay
    ? "אירוע יום"
    : isVideoLink
      ? "פגישה אונליין"
      : event.location
        ? "פגישה פיזית"
        : "פגישה";
  // Participants — surfaced from `linkedEntity` (the current data
  // model carries the linked-contact name there). When we add a
  // dedicated `participants` column at the DB layer this row picks up
  // the new field automatically.
  const participantsList =
    event.participants && event.participants.length > 0
      ? event.participants
      : event.linkedEntity
        ? event.linkedEntity.split(/[,;]/).map((s) => s.trim()).filter(Boolean)
        : [];

  // Spec 6.4 — real AI meeting-prep insight; falls back to a heuristic tip
  // on the server side so this is never empty.
  // Note 4.2 — keyed by a hash of the fields the prompt reads and cached in
  // the browser (lib/calendar/insight-cache), so reopening a meeting reuses
  // its insight; only a change to title/time/attendees/description/location
  // generates a new one.
  const insightInput = {
    title: event.title,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    allDay: event.allDay,
    location: event.location,
    description: event.description,
    participants: participantsList,
    linkedEntity: event.linkedEntity,
    meetLink: event.meetLink,
  };
  const insightKey = eventInsightKey(insightInput);
  const [aiInsight, setAiInsight] = React.useState<string | null>(() =>
    getCachedInsight(insightKey),
  );
  const [aiLoading, setAiLoading] = React.useState(aiInsight === null);
  React.useEffect(() => {
    let cancelled = false;
    const cached = getCachedInsight(insightKey);
    if (cached !== null) {
      setAiInsight(cached);
      setAiLoading(false);
      return;
    }
    setAiLoading(true);
    setAiInsight(null);
    void getOrGenerateInsight(insightKey, async () => {
      const res = await generateEventInsightAction(insightInput, event.id);
      return { text: res.text, cacheable: res.source === "ai" };
    })
      .then((text) => {
        if (!cancelled) setAiInsight(text);
      })
      .catch(() => {
        if (!cancelled) setAiInsight(null);
      })
      .finally(() => {
        if (!cancelled) setAiLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // insightKey covers every field insightInput carries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [insightKey]);

  const talkToAiAboutMeeting = () => {
    const whenLabel = new Date(event.startsAt).toLocaleDateString("he-IL", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
    const who =
      participantsList.length > 0 ? ` עם ${participantsList.join(", ")}` : "";
    const q = `עזור לי להתכונן לפגישה "${event.title || "ללא כותרת"}" בתאריך ${whenLabel}${who}. מה כדאי שאדע ואילו צעדי המשך כדאי לקבוע?`;
    window.location.assign(`/dashboard/assistant?q=${encodeURIComponent(q)}`);
  };

  // Panel: a direct flex child of the calendar's grid+panel row (fills the
  // row height, scrolls internally). Modal: a self-contained centered card
  // rendered inside a backdrop, for reuse where there's no grid row.
  const asideClass =
    presentation === "modal"
      ? "dialog-anim-card relative z-[101] flex max-h-[85vh] w-full max-w-[440px] flex-col overflow-y-auto rounded-3xl bg-white p-6 shadow-[0_20px_60px_rgba(15,17,21,0.25)]"
      : "dialog-anim-card fixed left-[max(1rem,env(safe-area-inset-left))] right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1rem,calc(env(safe-area-inset-bottom)+0.5rem))] z-[80] flex max-h-[70vh] flex-col overflow-y-auto rounded-3xl bg-white p-5 shadow-[0_20px_60px_rgba(15,17,21,0.18)] lg:static lg:inset-auto lg:z-auto lg:m-4 lg:ms-0 lg:max-h-none lg:w-[400px] lg:shrink-0 lg:p-7";

  const body = (
    <aside
      role="dialog"
      aria-modal={presentation === "modal"}
      dir="rtl"
      className={asideClass}
    >
        {/* Top bar — video disc (RTL start, right) + actions (RTL end,
            left): delete, then close. The trash button stays in view even
            when the phone sheet scrolls (Note 4.1). Right-clicking close
            still deletes, but now through the same confirmation. */}
        <div className="flex items-center justify-between">
          <span className="grid h-12 w-12 place-items-center rounded-full bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]">
            <VideoGlyph size={22} />
          </span>
          <div className="flex items-center gap-1">
            {canDelete && (
              <button
                type="button"
                onClick={requestDelete}
                aria-label="מחיקת אירוע"
                title="מחיקת אירוע"
                className="grid h-10 w-10 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[#FFE0E2] hover:text-[#FF2056] focus-visible:bg-[#FFE0E2] focus-visible:text-[#FF2056]"
              >
                <TrashPanelGlyph />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              onContextMenu={(e) => {
                e.preventDefault();
                requestDelete();
              }}
              aria-label="סגור"
              className="grid h-10 w-10 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:text-[var(--color-fg)]"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Identity — title, date, time, calendar chip. Date and
            time render as separate lines per spec 6.3 so the user
            can scan both at a glance. */}
        <div className="mt-6 text-right">
          <h2 className="text-[24px] font-bold leading-tight text-[var(--color-fg)]">
            {event.title || "ללא כותרת"}
          </h2>
          <p
            dir="ltr"
            className="mt-2 text-right text-[14px] font-semibold text-[var(--color-fg-muted)]"
          >
            {dateLabel}
          </p>
          <p className="mt-1 text-[16px] text-[var(--color-fg)]">{timeLabel}</p>
          {calendar && (
            <div className="mt-2 flex items-center justify-start gap-2 text-[13px] text-[var(--color-fg-muted)]">
              <span>
                {calendar.name}
                {calendar.teamLabel ? ` (${calendar.teamLabel})` : ""}
              </span>
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: calendar.color }}
              />
            </div>
          )}
        </div>

        {/* Meeting Type — spec 6.3. Derived from the event's
            availability/location/all-day shape until we add a
            dedicated meetingType column. */}
        <InfoRow
          icon={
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
              <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
              <path d="m7.5 4.21 4.5 2.6 4.5-2.6M3.27 6.96 12 12.01l8.73-5.05M12 22.08V12" />
            </svg>
          }
          label="סוג פגישה"
          value={
            <span className="font-medium text-[var(--color-fg)]">
              {meetingType}
            </span>
          }
        />

        {/* Participants — spec 6.3. Shows each linked person as its
            own pill so multi-attendee meetings read cleanly. */}
        {participantsList.length > 0 && (
          <InfoRow
            icon={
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
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
            }
            label="משתתפים"
            value={
              <span className="flex flex-wrap items-center justify-start gap-1.5">
                {participantsList.map((p) => (
                  <span
                    key={p}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-bg-soft)] px-2.5 py-0.5 text-[12.5px] font-medium text-[var(--color-fg)]"
                  >
                    <span className="grid h-5 w-5 place-items-center rounded-full bg-[#9DD9B8] text-[10px] font-bold text-white">
                      {p.trim().charAt(0).toUpperCase()}
                    </span>
                    {p}
                  </span>
                ))}
              </span>
            }
          />
        )}

        {/* Description callout. */}
        {event.description && (
          <div className="mt-5 rounded-2xl bg-[var(--color-bg-soft)]/60 p-4">
            <div className="mb-2 flex items-center justify-start gap-2 text-[13px] font-semibold text-[var(--color-fg)]">
              <span>תיאור</span>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M3 6h18M3 12h18M3 18h12" />
              </svg>
            </div>
            <p className="whitespace-pre-wrap text-right text-[14px] leading-6 text-[var(--color-fg)]">
              {event.description}
            </p>
          </div>
        )}

        {/* Video-call row — `location` doubles as the meet URL until we add
            a dedicated field. Only renders if it looks like a URL. */}
        {isVideoLink && (
          <InfoRow
            icon={<VideoGlyph size={18} />}
            label="שיחת וידאו"
            value={
              <a
                href={event.location}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--color-primary)] hover:underline"
              >
                הצטרף לשיחה
              </a>
            }
          />
        )}

        {/* Google Meet — real conference link provisioned by Google when
            the event was created/updated with a Meet room, or synced from
            an event that already had one. */}
        {event.meetLink && (
          <InfoRow
            icon={<VideoGlyph size={18} />}
            label="Google Meet"
            value={
              <a
                href={event.meetLink}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--color-primary)] hover:underline"
              >
                הצטרף לפגישה
              </a>
            }
          />
        )}

        {/* The legacy "לקוח משויך" (Associated customer) row was removed —
            it duplicated the new Participants row above (both read from
            `linkedEntity`). */}

        {/* Spec 6.4 — real AI meeting-prep insight (generated per event,
            server-side, with a heuristic fallback). border-s in RTL paints
            the stripe on the right edge. */}
        <div className="mt-7 rounded-2xl border-s-2 border-s-[var(--color-primary)] bg-[var(--color-bg-soft)]/60 p-4">
          <div className="mb-2 flex items-center justify-start gap-2 text-[14px] font-semibold text-[var(--color-fg)]">
            <span>תובנות Label AI</span>
            <SparkleGlyph />
          </div>
          {aiLoading ? (
            <div className="space-y-2">
              <Skeleton width="90%" height={12} />
              <Skeleton width="70%" height={12} />
            </div>
          ) : (
            <p className="text-right text-[13px] leading-6 text-[var(--color-fg-muted)]">
              {aiInsight ?? "אין תובנה זמינה לפגישה זו כרגע."}
            </p>
          )}
        </div>

        {/* Spec 6.4 — opens the AI assistant seeded with a prep question
            about this meeting. */}
        <button
          type="button"
          onClick={talkToAiAboutMeeting}
          className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--color-fg)] text-[14px] font-semibold text-white transition-opacity hover:opacity-90"
        >
          <span>דבר עם AI על הפגישה</span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
        </button>
        <button
          type="button"
          onClick={onEdit}
          disabled={!onEdit}
          className="mt-3 inline-flex h-12 w-full items-center justify-center rounded-2xl border border-[var(--color-border)] bg-white text-[14px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-60"
        >
          ערוך פרטים
        </button>
        {canDelete && (
          <button
            type="button"
            onClick={requestDelete}
            className="mt-3 inline-flex h-12 w-full shrink-0 items-center justify-center gap-2 rounded-2xl border border-[#FFC9CF] bg-white text-[14px] font-semibold text-[#FF2056] transition-colors hover:bg-[#FFE0E2]"
          >
            <TrashPanelGlyph />
            <span>מחיקת אירוע</span>
          </button>
        )}
        {/* Portaled: the panel/modal card animates with a transform, which
            would otherwise trap a fixed-position overlay inside it. */}
        {confirmingDelete &&
          createPortal(
            <ConfirmDialog
              open
              tone="danger"
              title="מחיקת אירוע"
              body={`האם למחוק את האירוע "${event.title || "ללא כותרת"}"?`}
              confirmLabel="מחיקה"
              onCancel={() => setConfirmingDelete(false)}
              onConfirm={() => {
                setConfirmingDelete(false);
                onDelete();
              }}
            />,
            document.body,
          )}
    </aside>
  );

  if (presentation === "modal") {
    return (
      <div
        dir="rtl"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        className="dialog-anim-backdrop fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-black/40 p-4 backdrop-blur-sm sm:items-center"
      >
        {body}
      </div>
    );
  }
  return body;
}

/** Icon-disc + label/value pair, RTL-aligned. */
function InfoRow({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="mt-4 flex items-center gap-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]">
        {icon}
      </span>
      <div className="min-w-0 flex-1 text-right">
        <p className="text-[12px] text-[var(--color-fg-muted)]">{label}</p>
        <div className="text-[14px] font-semibold">{value}</div>
      </div>
    </div>
  );
}

function VideoGlyph({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="6" width="14" height="12" rx="2" />
      <path d="m23 7-6 5 6 5z" />
    </svg>
  );
}

function SparkleGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="text-[var(--color-primary)]">
      <path d="M12 2 13.5 8.5 20 10 13.5 11.5 12 18 10.5 11.5 4 10 10.5 8.5z" />
      <circle cx="19" cy="4" r="1.5" />
      <circle cx="5" cy="19" r="1" />
    </svg>
  );
}

/* ===========================================================================
 * Glyphs
 * ========================================================================= */
function PlusGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
  );
}
/** Tiny arrow-out hint at the end of each calendar event chip. Always
 *  visible — same intent as the OpenItemIndicator on tabular rows, just
 *  scaled down so it fits inside the day-cell chip. */
/** Open-circle glyph rendered on Google Tasks. Matches the ○ icon
 *  Google Calendar's own grid uses to differentiate tasks from
 *  regular events. Stroke color tracks the calendar color so it
 *  reads as a colored task instead of a black outline. */
function TaskCircleGlyph({ color }: { color: string }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth="2.2"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle cx="12" cy="12" r="9" />
    </svg>
  );
}

function EventOpenGlyph() {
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
      className="shrink-0 opacity-60 group-hover/event:opacity-100"
    >
      <path d="M14 3h7v7M21 3l-9 9" />
    </svg>
  );
}

function PencilTinyMenuGlyph() {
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
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
    </svg>
  );
}

function TrashPanelGlyph() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6" />
    </svg>
  );
}

function TrashTinyMenuGlyph() {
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
    >
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-2 14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
      <path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
    </svg>
  );
}

function DotsVerticalGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="12" cy="5" r="1.4" />
      <circle cx="12" cy="12" r="1.4" />
      <circle cx="12" cy="19" r="1.4" />
    </svg>
  );
}
function GoogleGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3c-1.6 4.7-6.2 8-11.3 8a12 12 0 1 1 0-24c3 0 5.7 1.1 7.8 3l5.7-5.7C34.3 5.5 29.4 3.5 24 3.5 12.7 3.5 3.5 12.7 3.5 24S12.7 44.5 24 44.5c11.3 0 20.5-9.2 20.5-20.5 0-1.2-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.6 16 18.9 13 24 13c3 0 5.7 1.1 7.8 3l5.7-5.7C34.3 5.5 29.4 3.5 24 3.5 16.1 3.5 9.3 8 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44.5c5.3 0 10.1-2 13.7-5.3l-6.3-5.3a12 12 0 0 1-18.4-5.4l-6.5 5C9 40 16 44.5 24 44.5z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.1 4.1-3.9 5.4l6.3 5.3C42.9 35 44.5 30 44.5 24c0-1.2-.1-2.4-.9-3.5z" />
    </svg>
  );
}
