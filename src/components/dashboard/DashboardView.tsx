"use client";

import * as React from "react";
import Link from "next/link";
import { DatePickerField } from "@/components/ui/DatePickerField";
import { isWithinDatePicker } from "@/components/ui/DatePicker";
import { formatRangePill } from "@/lib/dates/range-pill";
import {
  EMPTY_DRAFT,
  stageCustomRange,
  type RangeDraft,
} from "@/lib/dates/custom-range";
import type {
  DashboardActivePipelineItem,
  DashboardAiInsight,
  DashboardInsightMetrics,
  DashboardKpi,
  DashboardRange,
  DashboardSnapshot,
  DashboardUpcomingMeeting,
  DashboardUrgentTask,
  LeadSourceSlice,
  MonthlyRevenuePoint,
} from "@/lib/db/dashboard";
import type {
  DashboardSetup,
  DashboardTeamMember,
} from "@/lib/db/dashboard-setup";
import { LEAD_SOURCE_OTHER } from "@/lib/dashboard/aggregate";
import {
  getDashboardEventAction,
  getDashboardInsightsAction,
  getDashboardTaskAction,
  listDashboardTeamRolesAction,
  refreshDashboardAction,
  saveDashboardLayoutAction,
} from "@/app/dashboard/dashboard-actions";
import type { DashboardLayout } from "@/lib/db/dashboard-layout";
// Shared task drawer + create dialog — clicking a widget row opens the full
// editable drawer IN PLACE (same as the Tasks page / assistant), and
// "+ משימה חדשה" creates in place (spec 15).
import { TaskDrawer, TaskFormDialog } from "@/components/dashboard/TasksView";
import { EventQuickView } from "@/components/dashboard/CalendarView";
import { NewEventDialog } from "@/components/dashboard/NewEventDialog";
// Spec 8 §5.2 / §5.3 — the same dialogs the contacts + users screens open.
import { LeadSourceConnectDialog } from "@/components/dashboard/LeadSourceConnectDialog";
import { NewUserDialog } from "@/components/dashboard/NewUserDialog";
import {
  createTaskAction,
  deleteTasksAction,
  listTasksAction,
  updateTaskAction,
} from "@/app/dashboard/tasks/actions";
import { listContactsAction } from "@/app/dashboard/contacts/actions";
import {
  deleteCalendarEventAction,
  listCalendarsAction,
  updateCalendarEventAction,
} from "@/app/dashboard/calendar/actions";
import { createMemberAction } from "@/app/dashboard/users/actions";
import { usePermissions } from "@/lib/permissions/PermissionsProvider";
import type { Task, TaskInput } from "@/lib/db/task-types";
import type { Calendar, CalendarEvent } from "@/lib/db/calendar-types";
import type { Contact as CrmContact } from "@/lib/db/contact-types";
import type { TeamRole } from "@/lib/db/team-types";
import { Toast, Toaster, useToast } from "@/components/ui/Toast";
import { restoreFromBin } from "@/lib/recycle-bin/client";
import { deletedMessage, restoredMessage } from "@/lib/recycle-bin/types";

/* ===========================================================================
 * Widget registry — used by both the visible grid and the customize
 * drawer. Keep this in one place so adding a new widget only needs:
 *   1. Add its key + label + renderer below
 *   2. Add its data to DashboardSnapshot (server side)
 *   3. (Optional) seed the default order in `DEFAULT_WIDGET_ORDER`
 * ========================================================================= */

type WidgetKey =
  | "kpis"
  | "lead_sources"
  | "monthly_revenue"
  | "urgent_tasks"
  | "upcoming_meetings"
  | "active_pipeline"
  | "ai_insights"
  | "team_members";

type WidgetMeta = {
  key: WidgetKey;
  label: string;
  description: string;
  /** Grid span — drives the layout columns. */
  span: "full" | "half" | "third";
};

const WIDGET_CATALOG: WidgetMeta[] = [
  {
    key: "kpis",
    label: "KPI ראשיים",
    description: "עסקאות פתוחות, יחס המרה, הכנסות",
    span: "full",
  },
  {
    key: "lead_sources",
    label: "מקורות הגעה",
    description: "התפלגות לידים לפי ערוץ",
    span: "half",
  },
  {
    key: "monthly_revenue",
    label: "הכנסות",
    description: "מגמה חצי-שנתית של הכנסות",
    span: "half",
  },
  {
    key: "urgent_tasks",
    label: "משימות דחופות",
    description: "משימות באיחור או דחופות להיום",
    span: "half",
  },
  {
    key: "upcoming_meetings",
    label: "פגישות קרובות",
    description: "אירועים בשבוע הקרוב",
    span: "half",
  },
  {
    key: "active_pipeline",
    label: "עסקאות פעילות",
    description: "עסקאות פתוחות במצטבר",
    span: "half",
  },
  {
    key: "ai_insights",
    label: "תובנות Label AI",
    description: "המלצות חכמות מהמערכת",
    span: "half",
  },
  {
    // Spec 8 §5.3. Being in DEFAULT_WIDGET_ORDER is what appends it to
    // layouts saved before it existed (see resolveLayout).
    key: "team_members",
    label: "אנשי צוות",
    description: "חברי הצוות והוספת איש צוות",
    span: "half",
  },
];

const DEFAULT_WIDGET_ORDER: WidgetKey[] = [
  "kpis",
  "lead_sources",
  "monthly_revenue",
  "urgent_tasks",
  "upcoming_meetings",
  "active_pipeline",
  "ai_insights",
  "team_members",
];

/** Widgets that start switched off. Applies to a dashboard that was never
 *  customised, and to a widget appended to an older saved layout — never to
 *  a widget the user has already seen and left on. */
const DEFAULT_HIDDEN_WIDGETS: WidgetKey[] = [
  "active_pipeline",
  "ai_insights",
  "team_members",
];

/** Spec 8 §5.4 — every widget's title opens the screen it summarises
 *  (the KPI cards link individually). `label` is the screen reader cue. */
const WIDGET_LINKS: Record<WidgetKey, { href: string; label: string }> = {
  kpis: { href: "/dashboard/pipeline", label: "מעבר לפרויקטים" },
  lead_sources: { href: "/dashboard/contacts", label: "מעבר לאנשי קשר" },
  monthly_revenue: { href: "/dashboard/pipeline", label: "מעבר לפרויקטים" },
  urgent_tasks: { href: "/dashboard/tasks", label: "מעבר למשימות" },
  upcoming_meetings: {
    href: "/dashboard/calendar",
    label: "מעבר ליומן פגישות",
  },
  active_pipeline: { href: "/dashboard/pipeline", label: "מעבר לפרויקטים" },
  ai_insights: { href: "/dashboard/assistant", label: "מעבר לעוזר האישי" },
  team_members: { href: "/dashboard/users", label: "מעבר לניהול משתמשים" },
};

/** Roster rows the team widget shows — matches getDashboardSetup(). */
const TEAM_MEMBERS_SHOWN = 6;

/** Spec 8 §5.1 — Google OAuth start; `from` brings the user back here. */
const CALENDAR_CONNECT_HREF =
  "/api/integrations/google-calendar/connect?from=/dashboard";

const STORAGE_KEY_ORDER = "labelcrm-dashboard-widget-order";
const STORAGE_KEY_HIDDEN = "labelcrm-dashboard-widget-hidden";

/**
 * Normalise a stored layout into renderable state.
 *
 * Tolerates anything: unknown keys (a widget that was removed since the layout
 * was saved) are dropped, and widgets added since are appended in their default
 * position (and default visibility) rather than vanishing. An empty/absent
 * order falls back to the default layout, DEFAULT_HIDDEN_WIDGETS included —
 * but a saved order's empty `hidden` is taken literally, since "nothing hidden"
 * is a legitimate saved state.
 */
function resolveLayout(layout: DashboardLayout | null | undefined): {
  order: WidgetKey[];
  hidden: Set<WidgetKey>;
} {
  const known = (k: string): k is WidgetKey =>
    (DEFAULT_WIDGET_ORDER as string[]).includes(k);

  const valid = (layout?.order ?? []).filter(known);
  if (valid.length === 0) {
    return {
      order: DEFAULT_WIDGET_ORDER,
      hidden: new Set(DEFAULT_HIDDEN_WIDGETS),
    };
  }
  const missing = DEFAULT_WIDGET_ORDER.filter((k) => !valid.includes(k));
  return {
    order: [...valid, ...missing],
    hidden: new Set([
      ...(layout?.hidden ?? []).filter(known),
      ...missing.filter((k) => DEFAULT_HIDDEN_WIDGETS.includes(k)),
    ]),
  };
}

/* ===========================================================================
 * Entry — the full dashboard view
 * ========================================================================= */

export function DashboardView({
  greetingName,
  snapshot: initialSnapshot,
  initialLayout = null,
  setup,
  currentUserName = "אני",
  canViewTeamInsights = false,
}: {
  greetingName: string;
  /** Personal vs Team AI insights — owner, or a role with "צפייה בתובנות AI
   *  של הצוות". Resolved on the server with the same check the insights
   *  action enforces; this only decides whether the "צוות" toggle renders. */
  canViewTeamInsights?: boolean;
  /** Full name (the greeting uses the first name only) — handed to the task
   *  drawer as `currentUser`, as the Tasks screen does. */
  currentUserName?: string;
  snapshot: DashboardSnapshot;
  /** The saved layout, read on the server so the first paint is already
   *  correct. Null when this user has never saved one. */
  initialLayout?: DashboardLayout | null;
  /** Spec 8 §5 — range-independent data: which "connect" prompts to show
   *  and the team roster. Read once with the page. */
  setup: DashboardSetup;
}) {
  const [snapshot, setSnapshot] = React.useState(initialSnapshot);
  const [snapshotLoading, setSnapshotLoading] = React.useState(false);
  // Seeded from the server, NOT fetched in an effect. Hidden widgets used to
  // render on every reload and then disappear once a client-side round-trip
  // resolved — the layout has to be known before the first paint, which means
  // it has to arrive as a prop.
  const [order, setOrder] = React.useState<WidgetKey[]>(
    () => resolveLayout(initialLayout).order,
  );
  const [hidden, setHidden] = React.useState<Set<WidgetKey>>(
    () => resolveLayout(initialLayout).hidden,
  );
  const [customizeOpen, setCustomizeOpen] = React.useState(false);

  // Spec 14 — clicking a widget row opens the full editable drawer IN PLACE
  // (same as the Tasks page / assistant). The snapshot rows are light, so the
  // full Task / CalendarEvent is resolved by id on click.
  const [drawerTask, setDrawerTask] = React.useState<Task | null>(null);
  const [drawerEvent, setDrawerEvent] = React.useState<CalendarEvent | null>(
    null,
  );
  const [editingEvent, setEditingEvent] = React.useState<CalendarEvent | null>(
    null,
  );
  const [calendars, setCalendars] = React.useState<Calendar[]>([]);
  const [linkableContacts, setLinkableContacts] = React.useState<CrmContact[]>(
    [],
  );
  /** Spec 8 §21 regression fix — the team's tasks, for the drawer's
   *  @-mentions and entity-link picker. Loaded lazily; see loadMentionTasks. */
  const [mentionTasks, setMentionTasks] = React.useState<Task[]>([]);
  const undoRef = React.useRef<(() => void) | null>(null);

  // Spec 8 §5.3 — the roster is kept locally so a member added from here
  // shows up without a reload.
  const [teamMembers, setTeamMembers] = React.useState<DashboardTeamMember[]>(
    setup.teamMembers,
  );
  const [teamMemberTotal, setTeamMemberTotal] = React.useState(
    setup.teamMemberTotal,
  );
  const [leadSourceDialogOpen, setLeadSourceDialogOpen] = React.useState(false);
  const [addMemberOpen, setAddMemberOpen] = React.useState(false);
  const [roles, setRoles] = React.useState<TeamRole[] | null>(null);
  // Same gate as the users screen's "משתמש חדש": the owner manages the
  // roster. RLS enforces it; this only decides whether to offer the button.
  const { isOwner } = usePermissions();

  // Spec 15 — "+ משימה חדשה" opens the shared TaskFormDialog in place.
  const [newTaskOpen, setNewTaskOpen] = React.useState(false);
  const { toast, showToast, dismissToast } = useToast();

  // One-shot rescue for layouts that only ever lived in localStorage — users
  // who last customised the dashboard before it was persisted server-side.
  //
  // This is the only path that can still flash, because localStorage is not
  // readable on the server. It heals itself: the layout is copied to the
  // database immediately, so every later load is server-rendered like everyone
  // else's. Skipped entirely once a saved layout exists.
  React.useEffect(() => {
    if (initialLayout) return;
    let cancelled = false;
    try {
      const rawOrder = localStorage.getItem(STORAGE_KEY_ORDER);
      const rawHidden = localStorage.getItem(STORAGE_KEY_HIDDEN);
      if (!rawOrder && !rawHidden) return;

      const stored = resolveLayout({
        order: rawOrder ? (JSON.parse(rawOrder) as string[]) : [],
        hidden: rawHidden ? (JSON.parse(rawHidden) as string[]) : [],
      });
      if (cancelled) return;
      setOrder(stored.order);
      setHidden(stored.hidden);
      void saveDashboardLayoutAction({
        order: stored.order,
        hidden: [...stored.hidden],
      });
    } catch {
      /* corrupt storage — keep the defaults already on screen */
    }
    return () => {
      cancelled = true;
    };
    // Runs once: `initialLayout` is fixed for the lifetime of the page.
  }, [initialLayout]);

  // Debounced DB write — batches rapid drag events. localStorage is
  // updated immediately so a tab refresh during the debounce window
  // still preserves the layout.
  const saveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleSave = React.useCallback(
    (nextOrder: WidgetKey[], nextHidden: Set<WidgetKey>) => {
      try {
        localStorage.setItem(STORAGE_KEY_ORDER, JSON.stringify(nextOrder));
        localStorage.setItem(STORAGE_KEY_HIDDEN, JSON.stringify([...nextHidden]));
      } catch {
        /* quota or private-mode */
      }
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        void saveDashboardLayoutAction({
          order: nextOrder,
          hidden: [...nextHidden],
        });
      }, 600);
    },
    [],
  );

  const persistOrder = (next: WidgetKey[]) => {
    setOrder(next);
    scheduleSave(next, hidden);
  };
  const persistHidden = (next: Set<WidgetKey>) => {
    setHidden(next);
    scheduleSave(order, next);
  };

  // Date range — initial value comes from the server snapshot so the
  // picker matches what's currently displayed.
  const [range, setRange] = React.useState<DashboardRange>(snapshot.range);
  const handleRangeChange = React.useCallback(async (next: DashboardRange) => {
    setRange(next);
    setSnapshotLoading(true);
    try {
      const fresh = await refreshDashboardAction(next);
      setSnapshot(fresh);
    } finally {
      setSnapshotLoading(false);
    }
  }, []);

  // Spec 15 — create the task via the same server action the Tasks
  // Board uses, then re-pull the snapshot so the urgent-tasks widget
  // reflects the new row (when it qualifies as overdue / due-today)
  // without a full page navigation.
  const submitNewTask = React.useCallback(
    async (input: TaskInput) => {
      const res = await createTaskAction(input);
      if (res.error) {
        showToast({ message: res.error, variant: "error" });
        return;
      }
      setNewTaskOpen(false);
      showToast("המשימה נוצרה בהצלחה");
      // The cached mention list predates this task — refetch on next open.
      mentionTasksRequested.current = false;
      try {
        const fresh = await refreshDashboardAction(range);
        setSnapshot(fresh);
      } catch {
        /* snapshot refresh is best-effort — the task itself was saved */
      }
    },
    [range, showToast],
  );

  const refreshSnapshot = React.useCallback(async () => {
    try {
      setSnapshot(await refreshDashboardAction(range));
    } catch {
      /* best-effort — the mutation itself already succeeded */
    }
  }, [range]);

  // Spec 8 §21 — the drawer opens from ONE task (plus the contact it links
  // to), fetched by id. It used to wait for every task and every contact in
  // the team first.
  //
  // The full contact list only feeds the drawer's @-mention picker, so it is
  // loaded once per visit, in the background, after the drawer is on screen.
  const mentionContactsRequested = React.useRef(false);
  const loadMentionContacts = React.useCallback(() => {
    if (mentionContactsRequested.current) return;
    mentionContactsRequested.current = true;
    listContactsAction()
      .then((all) => {
        if (all.length > 0) setLinkableContacts(all);
      })
      .catch(() => {
        mentionContactsRequested.current = false;
      });
  }, []);

  // The same goes for the task list. The Tasks screen's drawer offers every
  // task as an @-mention (and as a link target); when the drawer stopped
  // waiting for the full task list, the dashboard's copy silently lost them.
  // Loaded the same way — after the drawer is on screen, once, then cached —
  // and handed to the drawer exactly as TasksView hands it (`allTasks`).
  // A task created here resets the cache so the next drawer sees it.
  const mentionTasksRequested = React.useRef(false);
  const loadMentionTasks = React.useCallback(() => {
    if (mentionTasksRequested.current) return;
    mentionTasksRequested.current = true;
    listTasksAction()
      .then(setMentionTasks)
      .catch(() => {
        mentionTasksRequested.current = false;
      });
  }, []);

  const openTaskDrawer = React.useCallback(
    (t: DashboardUrgentTask) => {
      void (async () => {
        const res = await getDashboardTaskAction(t.id);
        if (!res) {
          showToast({ message: "המשימה לא נמצאה", variant: "error" });
          return;
        }
        const linked = res.linkedContact;
        if (linked) {
          setLinkableContacts((prev) =>
            prev.some((c) => c.id === linked.id) ? prev : [linked, ...prev],
          );
        }
        setDrawerTask(res.task);
        loadMentionContacts();
        loadMentionTasks();
      })();
    },
    [loadMentionContacts, loadMentionTasks, showToast],
  );

  // Resolve the full CalendarEvent by id and open its drawer in place.
  const openMeetingDrawer = React.useCallback(
    (m: DashboardUpcomingMeeting) => {
      void (async () => {
        const full = await getDashboardEventAction(m.id);
        if (full) setDrawerEvent(full);
        else showToast({ message: "הפגישה לא נמצאה", variant: "error" });
      })();
    },
    [showToast],
  );

  // The calendar list is only needed by the edit dialog's picker, so it is
  // fetched when editing starts rather than on every meeting click.
  const editEvent = React.useCallback(
    (event: CalendarEvent) => {
      setDrawerEvent(null);
      void (async () => {
        if (calendars.length === 0) {
          try {
            setCalendars(await listCalendarsAction());
          } catch {
            /* the dialog still opens; its calendar picker starts empty */
          }
        }
        setEditingEvent(event);
      })();
    },
    [calendars.length],
  );

  // Spec 8 §5.3 — the users screen's add-member dialog, in place. Roles are
  // fetched when it opens (never on page load); the save is the users
  // screen's own action, so the invitation and the seat-billing sync run
  // exactly as they do there.
  const openAddMember = React.useCallback(() => {
    setAddMemberOpen(true);
    if (roles === null) {
      listDashboardTeamRolesAction()
        .then(setRoles)
        .catch(() => setRoles([]));
    }
  }, [roles]);

  const saveNewMember = async (input: {
    fullName: string;
    email: string;
    phone: string;
    avatarUrl: string;
    roleId: string | null;
    roleName: string;
  }) => {
    const res = await createMemberAction(input);
    if (res.error || !res.data) return { error: res.error ?? "יצירה נכשלה" };
    const m = res.data;
    setTeamMembers((prev) =>
      [
        {
          id: m.id,
          fullName: m.fullName,
          email: m.email,
          avatarUrl: m.avatarUrl,
          roleName: m.roleName,
          active: m.status === "active",
        },
        ...prev,
      ].slice(0, TEAM_MEMBERS_SHOWN),
    );
    setTeamMemberTotal((n) => n + 1);
    setAddMemberOpen(false);
    if (res.inviteError) {
      showToast({
        message: `איש הצוות נוסף, אך שליחת ההזמנה נכשלה: ${res.inviteError}`,
        variant: "error",
      });
    } else {
      showToast("איש הצוות נוסף בהצלחה");
    }
  };

  const saveDrawerTask = async (patch: TaskInput) => {
    if (!drawerTask) return;
    const res = await updateTaskAction(drawerTask.id, patch);
    if (res.error) {
      showToast({ message: res.error, variant: "error" });
      return;
    }
    setDrawerTask((prev) => (prev ? { ...prev, ...patch } : prev));
    // Keep the cached mention list's copy in step (a renamed task should be
    // mentioned by its new title).
    const id = drawerTask.id;
    setMentionTasks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    );
    void refreshSnapshot();
  };

  const deleteDrawerTask = async () => {
    if (!drawerTask) return;
    const res = await deleteTasksAction([drawerTask.id]);
    if (res.error) {
      showToast({ message: res.error, variant: "error" });
      return;
    }
    const id = drawerTask.id;
    setMentionTasks((prev) => prev.filter((t) => t.id !== id));
    setDrawerTask(null);
    // Recycle Bin: the task went to the bin; "ביטול" brings it back.
    showToast(binToast("task", res.binIds));
    void refreshSnapshot();
  };

  const deleteDrawerEvent = async () => {
    if (!drawerEvent) return;
    const res = await deleteCalendarEventAction(drawerEvent.id);
    if (res.error) {
      showToast({ message: res.error, variant: "error" });
      return;
    }
    setDrawerEvent(null);
    showToast(binToast("calendar_event", res.binIds));
    void refreshSnapshot();
  };

  /** Toast for a delete that moved items to the Recycle Bin, with "ביטול"
   *  restoring them (and refreshing the dashboard) when bin ids came back. */
  function binToast(
    type: "task" | "calendar_event",
    binIds: string[] | undefined,
  ) {
    const message = deletedMessage(type);
    if (!binIds?.length) return message;
    return {
      message,
      undoLabel: "ביטול",
      onUndo: async () => {
        const undo = await restoreFromBin(binIds);
        if (undo.error) {
          showToast({ message: undo.error, variant: "error" as const });
          return;
        }
        showToast(restoredMessage(type));
        void refreshSnapshot();
      },
    };
  }

  const greetingPrefix = getGreetingPrefix();
  const dateLabel = formatTodayHebrew();

  const visibleWidgets = order.filter((k) => !hidden.has(k));

  return (
    <div dir="rtl" className="relative min-h-full bg-[var(--color-bg-soft)]/40">
      <div className="mx-auto max-w-[1280px] px-4 py-6 sm:px-10 sm:py-10">
        {/* Greeting row + controls */}
        <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
          <div className="text-right">
            <h1 className="flex items-center justify-start gap-2 text-[24px] sm:text-[32px] font-bold tracking-tight text-[var(--color-fg)]">
              <span aria-hidden="true">👋</span>
              <span>{greetingPrefix}, {greetingName}</span>
            </h1>
            <p className="mt-2 text-[14px] text-[var(--color-fg-muted)]">
              {dateLabel} · הנה מה שקורה בעסק שלך היום.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 gap-y-2">
            <DateRangePicker
              value={range}
              onChange={handleRangeChange}
              loading={snapshotLoading}
            />
            <button
              type="button"
              onClick={() => setCustomizeOpen(true)}
              className="inline-flex h-11 items-center gap-2 rounded-2xl bg-[var(--color-fg)] px-4 text-[14px] font-semibold text-white transition-opacity hover:opacity-90"
            >
              <GearGlyph />
              <span>התאמת דשבורד</span>
            </button>
          </div>
        </div>

        {/* Grid — two columns on lg+, single on smaller. The KPI widget
            is `full` and spans both columns. */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {visibleWidgets.map((key) => {
            const meta = WIDGET_CATALOG.find((w) => w.key === key);
            if (!meta) return null;
            return (
              <div
                key={key}
                className={meta.span === "full" ? "lg:col-span-2" : ""}
              >
                <WidgetRenderer
                  widget={key}
                  snapshot={snapshot}
                  onOpenTask={openTaskDrawer}
                  onOpenMeeting={openMeetingDrawer}
                  onNewTask={() => setNewTaskOpen(true)}
                  calendarConnected={setup.calendarConnected}
                  leadSourceConnected={setup.leadSourceConnected}
                  teamMembers={teamMembers}
                  teamMemberTotal={teamMemberTotal}
                  canAddMember={isOwner}
                  onConnectLeadSource={() => setLeadSourceDialogOpen(true)}
                  onAddMember={openAddMember}
                  canViewTeamInsights={canViewTeamInsights}
                />
              </div>
            );
          })}
          {visibleWidgets.length === 0 && (
            <div className="lg:col-span-2 rounded-2xl border border-dashed border-[var(--color-border)] bg-white px-6 py-16 text-center">
              <p className="text-[14px] text-[var(--color-fg-muted)]">
                כל הווידג'טים מוסתרים. פתח את "התאמת דשבורד" כדי להוסיף.
              </p>
            </div>
          )}
        </div>
      </div>

      <CustomizeDrawer
        open={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        order={order}
        hidden={hidden}
        onChangeOrder={persistOrder}
        onChangeHidden={persistHidden}
      />

      {/* Spec 14.1 — full editable task drawer, in place. */}
      {drawerTask && (
        <TaskDrawer
          contact={drawerTask}
          linkableContacts={linkableContacts}
          allTasks={mentionTasks}
          // Spec 8 §21 parity with the Tasks screen: the drawer loads the
          // team's projects itself (shared cache) when `opportunities` isn't
          // passed, so project @-mentions work here too.
          currentUser={currentUserName}
          undoRef={undoRef}
          onSuccessToast={(m) => showToast(m)}
          onErrorToast={(m) => showToast({ message: m, variant: "error" })}
          onClose={() => setDrawerTask(null)}
          onDelete={() => void deleteDrawerTask()}
          onSave={(patch) => void saveDrawerTask(patch)}
        />
      )}

      {/* Spec 14.2 — meeting detail drawer (view + edit + delete), in place. */}
      {drawerEvent && (
        <EventQuickView
          event={drawerEvent}
          calendar={null}
          presentation="modal"
          onClose={() => setDrawerEvent(null)}
          onDelete={() => void deleteDrawerEvent()}
          onEdit={() => editEvent(drawerEvent)}
        />
      )}

      {editingEvent && (
        <NewEventDialog
          calendars={calendars}
          initial={{ start: new Date(editingEvent.startsAt) }}
          editingEventId={editingEvent.id}
          initialValues={{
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
          }}
          onClose={() => setEditingEvent(null)}
          onSave={async (input) => {
            const { addMeet, ...eventInput } = input;
            const res = await updateCalendarEventAction(
              editingEvent.id,
              eventInput,
              { addMeet },
            );
            if (res.error || !res.data) {
              return { error: res.error ?? "עדכון הפגישה נכשל" };
            }
            setEditingEvent(null);
            showToast("הפגישה עודכנה");
            void refreshSnapshot();
          }}
        />
      )}

      {/* Spec 15 — in-place task creation via the shared dialog. The
          dashboard has no contact list in scope, so the linked-contact
          picker is hidden; linking can be done later from the board. */}
      {newTaskOpen && (
        <TaskFormDialog
          hideLinkedContact
          onClose={() => setNewTaskOpen(false)}
          onSave={submitNewTask}
        />
      )}

      {/* Spec 8 §5.2 — the contacts screen's lead-source chooser. */}
      {leadSourceDialogOpen && (
        <LeadSourceConnectDialog
          onClose={() => setLeadSourceDialogOpen(false)}
        />
      )}

      {/* Spec 8 §5.3 — the users screen's add-member dialog. */}
      {addMemberOpen && (
        <NewUserDialog
          initial={null}
          roles={roles ?? []}
          onClose={() => setAddMemberOpen(false)}
          onSave={saveNewMember}
        />
      )}

      {/* Project-wide toast — success / error feedback for spec 15. */}
      <Toaster>
        {toast && <Toast {...toast} onDismiss={dismissToast} />}
      </Toaster>
    </div>
  );
}

/* ===========================================================================
 * Widget renderer — dispatches to per-widget components
 * ========================================================================= */

function WidgetRenderer({
  widget,
  snapshot,
  onOpenTask,
  onOpenMeeting,
  onNewTask,
  calendarConnected,
  leadSourceConnected,
  teamMembers,
  teamMemberTotal,
  canAddMember,
  onConnectLeadSource,
  onAddMember,
  canViewTeamInsights,
}: {
  widget: WidgetKey;
  snapshot: DashboardSnapshot;
  onOpenTask: (task: DashboardUrgentTask) => void;
  onOpenMeeting: (meeting: DashboardUpcomingMeeting) => void;
  onNewTask: () => void;
  calendarConnected: boolean;
  leadSourceConnected: boolean;
  teamMembers: DashboardTeamMember[];
  teamMemberTotal: number;
  canAddMember: boolean;
  onConnectLeadSource: () => void;
  onAddMember: () => void;
  canViewTeamInsights: boolean;
}) {
  switch (widget) {
    case "kpis":
      return <KpisWidget kpis={snapshot.kpis} />;
    case "lead_sources":
      return (
        <LeadSourcesWidget
          slices={snapshot.leadSources}
          connected={leadSourceConnected}
          onConnect={onConnectLeadSource}
        />
      );
    case "monthly_revenue":
      return <MonthlyRevenueWidget points={snapshot.monthlyRevenue} />;
    case "urgent_tasks":
      return (
        <UrgentTasksWidget
          tasks={snapshot.urgentTasks}
          onOpenTask={onOpenTask}
          onNewTask={onNewTask}
        />
      );
    case "upcoming_meetings":
      return (
        <UpcomingMeetingsWidget
          meetings={snapshot.upcomingMeetings}
          onOpenMeeting={onOpenMeeting}
          calendarConnected={calendarConnected}
        />
      );
    case "active_pipeline":
      return <ActivePipelineWidget items={snapshot.activePipelineItems} />;
    case "ai_insights":
      return (
        <AiInsightsWidget
          insights={snapshot.aiInsights}
          metrics={snapshot.insightMetrics}
          range={snapshot.range}
          canViewTeam={canViewTeamInsights}
        />
      );
    case "team_members":
      return (
        <TeamMembersWidget
          members={teamMembers}
          total={teamMemberTotal}
          canAdd={canAddMember}
          onAdd={onAddMember}
        />
      );
    default:
      return null;
  }
}

/* ===========================================================================
 * Widget — KPIs (full-width 3-up grid)
 * ========================================================================= */

function KpisWidget({ kpis }: { kpis: DashboardKpi[] }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
      {kpis.map((kpi) => (
        <KpiCard key={kpi.key} kpi={kpi} />
      ))}
    </div>
  );
}

function KpiCard({ kpi }: { kpi: DashboardKpi }) {
  const trendStyle =
    kpi.trendKind === "positive"
      ? "bg-[#D1FADF] text-[#027A48]"
      : kpi.trendKind === "negative"
        ? "bg-[#FFE4EC] text-[#C81E4E]"
        : "bg-[var(--color-bg-soft)] text-[var(--color-fg-muted)]";
  return (
    // Spec 8 §5.4 — each KPI opens the projects screen it's computed from.
    <Link
      href={WIDGET_LINKS.kpis.href}
      className="group block h-full rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)] focus-visible:ring-offset-2"
    >
    <article className="relative h-full overflow-hidden rounded-2xl border border-[var(--color-border-soft)] bg-white p-5 shadow-[0_1px_2px_rgba(15,17,21,0.04)] transition-[box-shadow,border-color] group-hover:border-[var(--color-border)] group-hover:shadow-[0_6px_18px_rgba(15,17,21,0.08)]">
      <span className="sr-only">{WIDGET_LINKS.kpis.label}</span>
      <div className="flex items-center justify-between gap-2">
        <span
          className={[
            "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-semibold",
            trendStyle,
          ].join(" ")}
        >
          {kpi.trendKind === "positive" && <ArrowUpRight />}
          {kpi.trendKind === "negative" && <ArrowDownRight />}
          {kpi.trendLabel}
        </span>
        <span
          aria-hidden="true"
          className="grid h-10 w-10 place-items-center rounded-full bg-[var(--color-primary-bg)]/60 text-[var(--color-primary-strong)]"
        >
          <KpiIcon kpiKey={kpi.key} />
        </span>
      </div>
      <div className="mt-6 text-right">
        <p className="text-[13px] text-[var(--color-fg-muted)]">{kpi.label}</p>
        <p className="mt-1 text-[28px] font-bold text-[var(--color-fg)]">
          {kpi.display}
        </p>
      </div>
    </article>
    </Link>
  );
}

function KpiIcon({ kpiKey }: { kpiKey: DashboardKpi["key"] }) {
  switch (kpiKey) {
    case "open_pipeline":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="7" width="18" height="13" rx="2" />
          <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" />
        </svg>
      );
    case "conversion_rate":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      );
    case "monthly_revenue":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 17l6-6 4 4 8-8" />
          <path d="M14 7h7v7" />
        </svg>
      );
  }
}

/* ===========================================================================
 * Widget — Lead sources (donut)
 * ========================================================================= */

const LEAD_SOURCE_COLORS = [
  "#8B9BFF",
  "#F472B6",
  "#A6E22D",
  "#7DD3FC",
  "#F59E0B",
];
/** The "אחר" overflow slice is neutral grey so it never reads as a channel. */
const LEAD_SOURCE_OTHER_COLOR = "#CBD5E1";

function sliceColor(s: LeadSourceSlice, i: number): string {
  return s.source === LEAD_SOURCE_OTHER
    ? LEAD_SOURCE_OTHER_COLOR
    : LEAD_SOURCE_COLORS[i % LEAD_SOURCE_COLORS.length];
}

function LeadSourcesWidget({
  slices,
  connected,
  onConnect,
}: {
  slices: LeadSourceSlice[];
  /** Spec 8 §5.2 — team-wide: any lead webhook, or any member's Facebook
   *  lead forms. */
  connected: boolean;
  onConnect: () => void;
}) {
  const total = slices.reduce((sum, s) => sum + s.count, 0);
  return (
    <WidgetShell
      title="מקורות הגעה"
      subtitle="התפלגות לידים לפי מקור"
      linkTo="lead_sources"
      icon={
        connected ? undefined : (
          <SetupAction onClick={onConnect}>חיבור מקור לידים</SetupAction>
        )
      }
    >
      {total === 0 ? (
        <EmptyState
          message={
            connected
              ? "אין לידים חדשים בטווח הנבחר."
              : "אין עדיין לידים — חברו מקור לידים והם ייכנסו לכאן אוטומטית."
          }
        />
      ) : (
        <div className="flex flex-col items-center gap-5">
          <Donut slices={slices} total={total} />
          <div className="flex w-full flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[12px]">
            {slices.map((s, i) => (
              <div key={s.source} className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: sliceColor(s, i) }}
                />
                <span className="text-[var(--color-fg-muted)]">{s.source}</span>
                <span className="font-semibold text-[var(--color-fg)]">
                  {s.count}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </WidgetShell>
  );
}

function Donut({
  slices,
  total,
}: {
  slices: LeadSourceSlice[];
  total: number;
}) {
  // Build conic-gradient string. Each slice gets a segment proportional
  // to its share; transparent ring effect comes from the inner mask.
  let cursor = 0;
  const segments: string[] = [];
  slices.forEach((s, i) => {
    const pct = (s.count / total) * 100;
    const color = sliceColor(s, i);
    segments.push(`${color} ${cursor}% ${cursor + pct}%`);
    cursor += pct;
  });
  const gradient = `conic-gradient(${segments.join(", ")})`;
  return (
    <div className="relative">
      <div
        className="h-[180px] w-[180px] rounded-full"
        style={{ background: gradient }}
        role="img"
        aria-label="התפלגות לידים"
      />
      <div className="absolute inset-[20%] grid place-items-center rounded-full bg-white shadow-[inset_0_1px_2px_rgba(15,17,21,0.04)]">
        <div className="text-center">
          <p className="text-[10px] font-medium text-[var(--color-fg-muted)]">
            סה"כ
          </p>
          <p className="text-[20px] font-bold text-[var(--color-fg)]">
            {total}
          </p>
        </div>
      </div>
    </div>
  );
}

/* ===========================================================================
 * Widget — Monthly revenue (line area chart)
 * ========================================================================= */

function MonthlyRevenueWidget({ points }: { points: MonthlyRevenuePoint[] }) {
  return (
    <WidgetShell
      title="הכנסות"
      subtitle="מגמה חצי-שנתית"
      linkTo="monthly_revenue"
    >
      <RevenueChart points={points} />
    </WidgetShell>
  );
}

/** Axis numbers stay short on a phone: 1500 → "1.5K", 8000 → "8K". */
function formatAxisValue(v: number): string {
  if (v < 1000) return String(Math.round(v));
  const k = v / 1000;
  return `${Number.isInteger(k) ? k : k.toFixed(1)}K`;
}

/**
 * Spec 8 mobile — the chart used to be one 480-wide SVG scaled to the card,
 * so its 10–11px labels shrank to ~6px on a phone. Now only the shapes
 * scale (`preserveAspectRatio="none"` + non-scaling strokes); the axis
 * labels are HTML at a fixed, readable size, positioned by percentage.
 * Time runs left → right (oldest first), so the chart box is LTR.
 */
function RevenueChart({ points }: { points: MonthlyRevenuePoint[] }) {
  const gradId = `revGrad-${React.useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const max = Math.max(1, ...points.map((p) => p.revenue));
  const niceMax = Math.ceil(max / 2000) * 2000 || 8000;
  const n = points.length;

  const xPct = (i: number) => (n <= 1 ? 50 : (i / (n - 1)) * 100);
  const yPct = (v: number) => 100 - (v / niceMax) * 100;

  const linePath = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${xPct(i)} ${yPct(p.revenue)}`)
    .join(" ");
  const areaPath = `${linePath} L${xPct(n - 1)} 100 L${xPct(0)} 100 Z`;

  const yTicks = [0, niceMax * 0.25, niceMax * 0.5, niceMax * 0.75, niceMax];
  // Twelve month labels don't fit a phone-width card; show every other one
  // there and all of them from `sm` up.
  const thinOut = n > 8;

  return (
    <div
      dir="ltr"
      role="img"
      aria-label="הכנסות חצי-שנתית"
      className="relative h-[220px] w-full"
    >
      {/* Y-axis labels — visual left, since these are numbers */}
      <div aria-hidden="true" className="absolute bottom-7 left-0 top-3 w-10">
        {yTicks.map((t, i) => (
          <span
            key={i}
            className="absolute left-0 -translate-y-1/2 text-[11px] tabular-nums leading-none text-[#8E9AAF]"
            style={{ top: `${yPct(t)}%` }}
          >
            {formatAxisValue(t)}
          </span>
        ))}
      </div>
      <div className="absolute bottom-7 left-11 right-2 top-3">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="h-full w-full overflow-visible"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#8B9BFF" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#8B9BFF" stopOpacity="0" />
            </linearGradient>
          </defs>
          {/* Grid lines */}
          {yTicks.map((t, i) => (
            <line
              key={i}
              x1={0}
              x2={100}
              y1={yPct(t)}
              y2={yPct(t)}
              stroke="#E4E7EC"
              strokeWidth={1}
              strokeDasharray={i === 0 ? undefined : "3 4"}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {/* Area + line */}
          <path d={areaPath} fill={`url(#${gradId})`} />
          <path
            d={linePath}
            fill="none"
            stroke="#8B9BFF"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
      {/* X-axis labels */}
      <div aria-hidden="true" className="absolute bottom-0 left-11 right-2 h-6">
        {points.map((p, i) => (
          <span
            key={p.month}
            className={[
              "absolute top-1.5 -translate-x-1/2 whitespace-nowrap text-[11px] leading-none text-[#8E9AAF] sm:text-[12px]",
              thinOut && i % 2 === 1 && i !== n - 1 ? "hidden sm:block" : "",
            ].join(" ")}
            style={{ left: `${xPct(i)}%` }}
          >
            {p.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ===========================================================================
 * Widget — Urgent tasks
 * ========================================================================= */

function UrgentTasksWidget({
  tasks,
  onOpenTask,
  onNewTask,
}: {
  tasks: DashboardUrgentTask[];
  /** Spec 14.1 — row click opens an in-place review modal (no nav). */
  onOpenTask: (task: DashboardUrgentTask) => void;
  /** Spec 15 — opens the shared create-task dialog in place (no nav). */
  onNewTask: () => void;
}) {
  return (
    <WidgetShell
      title="משימות דחופות"
      subtitle="לטיפול היום"
      linkTo="urgent_tasks"
      icon={
        <button
          type="button"
          onClick={onNewTask}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[var(--color-primary)] px-3 text-[12px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)]"
        >
          <PlusGlyph />
          <span>משימה חדשה</span>
        </button>
      }
    >
      {tasks.length === 0 ? (
        <EmptyState message="אין משימות דחופות כרגע. כל הכבוד!" />
      ) : (
        <ul className="divide-y divide-[var(--color-border-soft)]">
          {tasks.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => onOpenTask(t)}
                className="-mx-2 flex w-[calc(100%+16px)] items-center gap-3 rounded-xl px-2 py-3 text-right transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span
                  aria-hidden="true"
                  className={[
                    "h-2 w-2 shrink-0 rounded-full",
                    t.overdue ? "bg-[#FF2056]" : "bg-[#F59E0B]",
                  ].join(" ")}
                />
                <div className="min-w-0 flex-1 text-right">
                  <p className="block truncate text-[13.5px] font-semibold text-[var(--color-fg)]">
                    {t.title}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-[var(--color-fg-muted)]">
                    {t.overdue ? "באיחור · " : "להיום · "}
                    {t.priority}
                    {t.assignee && ` · ${t.assignee}`}
                  </p>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      <FooterLink href="/dashboard/tasks">לכל המשימות ←</FooterLink>
    </WidgetShell>
  );
}

/* ===========================================================================
 * Widget — Upcoming meetings
 * ========================================================================= */

function UpcomingMeetingsWidget({
  meetings,
  onOpenMeeting,
  calendarConnected,
}: {
  meetings: DashboardUpcomingMeeting[];
  /** Spec 14.2 — row click opens an in-place review modal (no nav). */
  onOpenMeeting: (meeting: DashboardUpcomingMeeting) => void;
  /** Spec 8 §5.1 — the current user's Google Calendar. */
  calendarConnected: boolean;
}) {
  return (
    <WidgetShell
      title="פגישות קרובות"
      subtitle="השבוע הקרוב"
      linkTo="upcoming_meetings"
      icon={
        // Gone once connected: the OAuth callback runs the first sync and
        // returns here, so the list below then holds the Google events.
        calendarConnected ? undefined : (
          <SetupAction href={CALENDAR_CONNECT_HREF}>חיבור יומן</SetupAction>
        )
      }
    >
      {meetings.length === 0 ? (
        <EmptyState message="אין פגישות בשבוע הקרוב." />
      ) : (
        <ul className="divide-y divide-[var(--color-border-soft)]">
          {meetings.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => onOpenMeeting(m)}
                className="-mx-2 flex w-[calc(100%+16px)] items-center gap-3 rounded-xl px-2 py-3 text-right transition-colors hover:bg-[var(--color-bg-soft)]"
              >
                <span
                  aria-hidden="true"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#FCE7F3] text-[#9D174D]"
                >
                  <CalGlyph />
                </span>
                <div className="min-w-0 flex-1 text-right">
                  <p className="truncate text-[13.5px] font-semibold text-[var(--color-fg)]">
                    {m.title}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-[var(--color-fg-muted)]">
                    {formatMeetingTime(m.startsAt)}
                    {m.linkedEntity && ` · ${m.linkedEntity}`}
                  </p>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      <FooterLink href="/dashboard/calendar">ליומן המלא ←</FooterLink>
    </WidgetShell>
  );
}

/* ===========================================================================
 * Widget — Active pipeline items
 * ========================================================================= */

function ActivePipelineWidget({
  items,
}: {
  items: DashboardActivePipelineItem[];
}) {
  return (
    <WidgetShell
      title="עסקאות פעילות"
      subtitle="פרויקטים פתוחים לפי שווי"
      linkTo="active_pipeline"
    >
      {items.length === 0 ? (
        <EmptyState message="אין עסקאות פעילות כרגע." />
      ) : (
        <ul className="divide-y divide-[var(--color-border-soft)]">
          {items.map((it) => (
            <li key={it.id} className="flex items-center gap-3 py-3">
              <span
                aria-hidden="true"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#D1FADF] text-[#027A48]"
              >
                <PipelineGlyph />
              </span>
              <div className="min-w-0 flex-1 text-right">
                <Link
                  href={`/dashboard/pipeline?openItem=${it.id}`}
                  className="block truncate text-[13.5px] font-semibold text-[var(--color-fg)] hover:underline"
                >
                  {it.title}
                </Link>
                <p className="mt-0.5 text-[11.5px] text-[var(--color-fg-muted)]">
                  {it.statusLabel}
                  {it.contactName && ` · ${it.contactName}`}
                  {it.assignee && ` · ${it.assignee}`}
                </p>
              </div>
              {it.valueAmount != null && (
                <span className="shrink-0 text-[12.5px] font-bold text-[#027A48]">
                  ₪{it.valueAmount.toLocaleString("he-IL")}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <FooterLink href="/dashboard/pipeline">לפרויקטים ←</FooterLink>
    </WidgetShell>
  );
}

/* ===========================================================================
 * Widget — AI Insights
 * ========================================================================= */

/* Spec 8 §21 — AI insights are cached per browser session, keyed by the
 * exact metrics they were generated from (plus the Personal/Team mode).
 * Navigating back to the dashboard no longer costs a round-trip when nothing
 * changed; any change in the numbers (or the range) is a different key. The
 * refresh button bypasses it. The durable, cross-device copy is the server's
 * `ai_insights` row — this is only a per-tab shortcut in front of it. */
const AI_INSIGHTS_CACHE_PREFIX = "labelcrm-ai-insights:v2:";
const AI_INSIGHTS_CACHE_TTL_MS = 30 * 60 * 1000;

/* Personal vs Team — the last mode the viewer picked, per browser. Personal is
 * the default for everyone (owners and admins included) so the widget opens
 * the same way for every role; a remembered "team" is ignored when the viewer
 * no longer holds the permission. */
const AI_INSIGHTS_SCOPE_KEY = "labelcrm-ai-insights-scope";
type InsightsScope = "personal" | "team";

function readScopePref(): InsightsScope | null {
  try {
    const v = localStorage.getItem(AI_INSIGHTS_SCOPE_KEY);
    return v === "team" || v === "personal" ? v : null;
  } catch {
    return null;
  }
}

function writeScopePref(scope: InsightsScope) {
  try {
    localStorage.setItem(AI_INSIGHTS_SCOPE_KEY, scope);
  } catch {
    /* blocked storage — the choice just isn't remembered */
  }
}

function hashString(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function readCachedInsights(key: string): DashboardAiInsight[] | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const v = JSON.parse(raw) as { at?: number; insights?: unknown };
    if (typeof v?.at !== "number" || Date.now() - v.at > AI_INSIGHTS_CACHE_TTL_MS) {
      return null;
    }
    return Array.isArray(v.insights) && v.insights.length > 0
      ? (v.insights as DashboardAiInsight[])
      : null;
  } catch {
    return null;
  }
}

function writeCachedInsights(key: string, insights: DashboardAiInsight[]) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), insights }));
  } catch {
    /* quota or private-mode */
  }
}

function AiInsightsWidget({
  insights: teamHeuristic,
  metrics,
  range,
  canViewTeam,
}: {
  /** Team-wide heuristic insights from the snapshot — the Team mode's
   *  placeholder while the AI set loads. Empty without the Team permission. */
  insights: DashboardAiInsight[];
  /** Spec 8 §21 — the snapshot's own (team) metrics. Posted back in Team
   *  mode so the server can recognise its stored row is current. Null
   *  without the Team permission. */
  metrics: DashboardInsightMetrics | null;
  range: DashboardRange;
  canViewTeam: boolean;
}) {
  const [scopePref, setScopePref] = React.useState<InsightsScope>("personal");
  // The remembered mode lives in localStorage, which the server render can't
  // see — wait for it before the first request so a "team" viewer doesn't
  // fire a personal generation first.
  const [prefReady, setPrefReady] = React.useState(false);
  React.useEffect(() => {
    const stored = readScopePref();
    if (stored) setScopePref(stored);
    setPrefReady(true);
  }, []);
  const scope: InsightsScope = canViewTeam ? scopePref : "personal";

  const [insights, setInsights] = React.useState<DashboardAiInsight[]>(
    scope === "team" ? teamHeuristic : [],
  );
  const [loading, setLoading] = React.useState(true);
  // Responses from a previous mode / range must not overwrite the current one.
  const requestSeq = React.useRef(0);

  // Whether the currently-displayed set is AI-generated.
  const isAi = insights.some((i) => i.source === "ai");

  const rangeKey = `${range.start}_${range.end}`;
  const cacheKey = metrics
    ? `${AI_INSIGHTS_CACHE_PREFIX}${scope}:${hashString(JSON.stringify(metrics))}`
    : null;
  const generate = React.useCallback(
    async (force = false) => {
      const seq = ++requestSeq.current;
      if (!force && cacheKey) {
        const cached = readCachedInsights(cacheKey);
        if (cached) {
          setInsights(cached);
          setLoading(false);
          return;
        }
      }
      setLoading(true);
      try {
        const res = await getDashboardInsightsAction({
          range,
          scope,
          metrics: scope === "team" ? (metrics ?? undefined) : undefined,
          refresh: force,
        });
        if (seq !== requestSeq.current) return;
        if (res.error === "forbidden") {
          // The permission was revoked since the page rendered.
          setScopePref("personal");
          writeScopePref("personal");
          return;
        }
        if (res.insights.length > 0) {
          setInsights(res.insights);
          if (cacheKey && res.insights.some((i) => i.source === "ai")) {
            writeCachedInsights(cacheKey, res.insights);
          }
        }
      } catch {
        // keep whatever is on screen
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    // range + metrics are captured via rangeKey / cacheKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rangeKey, cacheKey, scope],
  );

  // Upgrade to AI insights on mount, on range change and on mode change —
  // not on every snapshot refresh (a task edit re-pulls the snapshot, and
  // that must not cost a request). Reset first so a stale list from the
  // previous range / mode doesn't linger while the new one loads: Team mode
  // shows the team heuristic set, Personal mode a skeleton (the snapshot has
  // no personal heuristics).
  React.useEffect(() => {
    if (!prefReady) return;
    setInsights(scope === "team" ? teamHeuristic : []);
    void generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeKey, scope, prefReady]);

  const pickScope = (next: InsightsScope) => {
    if (next === scope) return;
    setScopePref(next);
    writeScopePref(next);
  };

  const modeLabel = scope === "team" ? "תובנות צוות" : "תובנות אישיות";
  const sourceLabel = isAi ? "נותח על ידי Label.AI" : "המלצות חכמות מהמערכת";

  return (
    <WidgetShell
      title="תובנות Label AI"
      subtitle={`${modeLabel} · ${sourceLabel}`}
      linkTo="ai_insights"
      icon={
        <span className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void generate(true)}
            disabled={loading}
            aria-label="רענון תובנות"
            title="רענון תובנות"
            className="grid h-7 w-7 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] disabled:opacity-40"
          >
            <RefreshGlyph spinning={loading} />
          </button>
          <span className="grid h-7 w-7 place-items-center rounded-full bg-gradient-to-br from-[#8B9BFF] to-[#F472B6] text-white">
            <SparkleGlyph />
          </span>
        </span>
      }
    >
      {canViewTeam && (
        <div className="mb-3 flex items-center justify-between gap-3">
          <div
            role="radiogroup"
            aria-label="סוג תובנות"
            className="inline-flex shrink-0 rounded-full bg-[var(--color-bg-soft)] p-0.5 text-[12.5px] font-semibold"
          >
            {(
              [
                { value: "personal", label: "אישי" },
                { value: "team", label: "צוות" },
              ] as const
            ).map((o) => {
              const active = scope === o.value;
              return (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => pickScope(o.value)}
                  className={[
                    "rounded-full px-3.5 py-1 transition-colors",
                    active
                      ? "bg-white text-[var(--color-primary-strong)] shadow-[0_1px_3px_rgba(15,17,21,0.12)]"
                      : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
                  ].join(" ")}
                >
                  {o.label}
                </button>
              );
            })}
          </div>
          <p className="min-w-0 truncate text-[11.5px] text-[var(--color-fg-subtle)]">
            {scope === "team"
              ? "נתוני החשבון כולו, משותף לצוות"
              : "העסקאות, המשימות והפגישות שלך"}
          </p>
        </div>
      )}
      {loading && insights.length === 0 ? (
        <InsightsSkeleton />
      ) : (
        <ul className="space-y-3">
          {insights.map((ins) => {
          const tone =
            ins.tone === "warning"
              ? { bg: "#FEF3C7", fg: "#92400E", icon: <AlertGlyph /> }
              : ins.tone === "opportunity"
                ? { bg: "#D1FADF", fg: "#027A48", icon: <SparkleGlyph /> }
                : { bg: "var(--color-primary-bg)", fg: "var(--color-primary-strong)", icon: <InfoGlyph /> };
          return (
            <li
              key={ins.id}
              className="flex items-start gap-3 rounded-2xl border border-[var(--color-border-soft)] bg-white p-3"
            >
              <span
                aria-hidden="true"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full"
                style={{ backgroundColor: tone.bg, color: tone.fg }}
              >
                {tone.icon}
              </span>
              <div className="min-w-0 flex-1 text-right">
                <p className="text-[13.5px] font-bold text-[var(--color-fg)]">
                  {ins.title}
                </p>
                <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--color-fg-muted)]">
                  {ins.body}
                </p>
              </div>
            </li>
          );
          })}
        </ul>
      )}
    </WidgetShell>
  );
}

function InsightsSkeleton() {
  return (
    <ul className="space-y-3" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <li
          key={i}
          className="flex items-start gap-3 rounded-2xl border border-[var(--color-border-soft)] bg-white p-3"
        >
          <span className="h-8 w-8 shrink-0 animate-pulse rounded-full bg-[var(--color-bg-soft)]" />
          <div className="min-w-0 flex-1 space-y-2">
            <span className="block h-3 w-2/3 animate-pulse rounded bg-[var(--color-bg-soft)]" />
            <span className="block h-3 w-full animate-pulse rounded bg-[var(--color-bg-soft)]" />
          </div>
        </li>
      ))}
    </ul>
  );
}

function RefreshGlyph({ spinning }: { spinning?: boolean }) {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={spinning ? "animate-spin" : ""}
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

/* ===========================================================================
 * Shells + helpers
 * ========================================================================= */

function WidgetShell({
  title,
  subtitle,
  icon,
  linkTo,
  children,
}: {
  title: string;
  subtitle?: string;
  /** Header actions (visual left). Kept apart from the title link so a tap
   *  on a button never navigates. */
  icon?: React.ReactNode;
  /** Spec 8 §5.4 — the title becomes a link to this widget's screen. */
  linkTo?: WidgetKey;
  children: React.ReactNode;
}) {
  const link = linkTo ? WIDGET_LINKS[linkTo] : null;
  return (
    <section className="flex h-full flex-col rounded-2xl border border-[var(--color-border-soft)] bg-white p-5 shadow-[0_1px_2px_rgba(15,17,21,0.04)]">
      <header className="mb-4 flex items-start justify-between gap-3 text-right">
        {/* flex-1, not shrink-to-fit: the link's negative margin is subtracted
            from this block's intrinsic width, so a shrink-wrapped block came
            out narrower than the title and clipped it ("פגישות קר..."). The
            title wraps rather than truncates when the header is genuinely
            tight (narrow phone + a header action). */}
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-bold text-[var(--color-fg)]">
            {link ? (
              <Link
                href={link.href}
                title={link.label}
                // Negative margin + padding: a ~36px tap target without
                // shifting the title off the card's text edge.
                className="group -mx-1.5 -my-1.5 inline-flex min-h-9 max-w-full items-center gap-1 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-primary-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
              >
                <span>{title}</span>
                <ChevronStartGlyph />
                <span className="sr-only">{link.label}</span>
              </Link>
            ) : (
              title
            )}
          </h3>
          {subtitle && (
            <p className="mt-0.5 text-[12px] text-[var(--color-fg-muted)]">
              {subtitle}
            </p>
          )}
        </div>
        {icon}
      </header>
      <div className="flex-1">{children}</div>
    </section>
  );
}

/**
 * Spec 8 §5.1 / §5.2 — a "connect X" prompt in a widget header. The caller
 * stops rendering it once the thing is connected. `href` renders a plain
 * anchor: the Google OAuth start is an API route, not a page to prefetch.
 */
function SetupAction({
  href,
  onClick,
  children,
}: {
  href?: string;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  const cls =
    "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[var(--color-primary)] bg-white px-3 text-[12px] font-semibold text-[var(--color-primary-strong)] transition-colors hover:bg-[var(--color-primary-bg)]";
  if (href) {
    return (
      <a href={href} className={cls}>
        <LinkGlyph />
        <span>{children}</span>
      </a>
    );
  }
  return (
    <button type="button" onClick={onClick} className={cls}>
      <LinkGlyph />
      <span>{children}</span>
    </button>
  );
}

/* ===========================================================================
 * Widget — Team members (Spec 8 §5.3)
 * ========================================================================= */

function TeamMembersWidget({
  members,
  total,
  canAdd,
  onAdd,
}: {
  members: DashboardTeamMember[];
  total: number;
  /** Whoever may add members on the users screen (the team owner). */
  canAdd: boolean;
  onAdd: () => void;
}) {
  const more = total - members.length;
  return (
    <WidgetShell
      title="אנשי צוות"
      subtitle={
        total === 0
          ? "הצוות שלך במערכת"
          : total === 1
            ? "איש צוות אחד"
            : `${total} אנשי צוות`
      }
      linkTo="team_members"
      icon={
        // Always offered to the owner — also when the team already has
        // members; adding the next one is the point of the widget.
        canAdd ? (
          <button
            type="button"
            onClick={onAdd}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[var(--color-primary)] px-3 text-[12px] font-semibold text-white transition-colors hover:bg-[var(--color-primary-strong)]"
          >
            <PlusGlyph />
            <span>הוספת איש צוות</span>
          </button>
        ) : undefined
      }
    >
      {members.length === 0 ? (
        <EmptyState message="עדיין לא נוספו אנשי צוות." />
      ) : (
        <ul className="divide-y divide-[var(--color-border-soft)]">
          {members.map((m) => {
            const name = m.fullName || m.email || "—";
            return (
              <li key={m.id} className="flex items-center gap-3 py-2.5">
                <MemberAvatar name={name} url={m.avatarUrl} />
                <div className="min-w-0 flex-1 text-right">
                  <p className="truncate text-[13.5px] font-semibold text-[var(--color-fg)]">
                    {name}
                  </p>
                  <p className="mt-0.5 truncate text-[11.5px] text-[var(--color-fg-muted)]">
                    {m.roleName || "ללא תפקיד"}
                    {!m.active && " · לא פעיל"}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {more > 0 && (
        <p className="mt-2 text-[12px] text-[var(--color-fg-muted)]">
          ועוד {more} אנשי צוות
        </p>
      )}
    </WidgetShell>
  );
}

function MemberAvatar({ name, url }: { name: string; url: string }) {
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt=""
        className="h-9 w-9 shrink-0 rounded-full object-cover"
      />
    );
  }
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0] ?? "")
      .join("") || "?";
  return (
    <span
      aria-hidden="true"
      className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--color-primary-bg)] text-[12px] font-bold text-[var(--color-primary-strong)]"
    >
      {initials}
    </span>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <p className="py-8 text-center text-[12.5px] text-[var(--color-fg-muted)]">
      {message}
    </p>
  );
}

function FooterLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mt-3 border-t border-[var(--color-border-soft)] pt-3 text-left">
      <Link
        href={href}
        className="text-[12px] font-semibold text-[var(--color-primary-strong)] hover:underline"
      >
        {children}
      </Link>
    </div>
  );
}

/* ===========================================================================
 * Date range picker — preset row + custom dates
 * ========================================================================= */

type DatePreset = {
  key: string;
  label: string;
  resolve: () => DashboardRange;
};

const DATE_PRESETS: DatePreset[] = [
  {
    key: "today",
    label: "היום",
    resolve: () => {
      const d = isoToday();
      return { start: d, end: d };
    },
  },
  {
    key: "last_7",
    label: "7 ימים",
    resolve: () => {
      const end = isoToday();
      const start = isoOffsetDays(-6);
      return { start, end };
    },
  },
  {
    key: "last_30",
    label: "30 ימים",
    resolve: () => {
      const end = isoToday();
      const start = isoOffsetDays(-29);
      return { start, end };
    },
  },
  {
    key: "this_month",
    label: "החודש",
    resolve: () => {
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      return { start: isoFromDate(start), end: isoFromDate(end) };
    },
  },
  {
    key: "last_month",
    label: "חודש קודם",
    resolve: () => {
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const end = new Date(now.getFullYear(), now.getMonth(), 0);
      return { start: isoFromDate(start), end: isoFromDate(end) };
    },
  },
  {
    key: "ytd",
    label: "מתחילת השנה",
    resolve: () => {
      const now = new Date();
      const start = new Date(now.getFullYear(), 0, 1);
      return { start: isoFromDate(start), end: isoToday() };
    },
  },
];

function DateRangePicker({
  value,
  onChange,
  loading,
}: {
  value: DashboardRange;
  onChange: (next: DashboardRange) => void;
  loading: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const wrapperRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      // The calendar is portalled to document.body, so it is not a descendant
      // of this wrapper — without this check, clicking a day closed the whole
      // popover and the range could never be set.
      if (isWithinDatePicker(e.target)) return;
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const activePreset = DATE_PRESETS.find((p) => {
    const r = p.resolve();
    return r.start === value.start && r.end === value.end;
  });

  // No preset matches the current value ⇒ the user is on a custom range.
  const onCustom = !activePreset;
  const [showCustom, setShowCustom] = React.useState(onCustom);

  // Custom dates are staged here and only applied once BOTH ends are set.
  // They used to be written straight through on each pick, pairing the new end
  // with whatever the outgoing preset had left in the other field — so the
  // first date you touched refetched the dashboard for a window you never
  // chose, and picking a start later than the old end produced an inverted
  // range that silently returned nothing.
  const [draft, setDraft] = React.useState<RangeDraft>({
    from: value.start,
    to: value.end,
  });
  React.useEffect(() => {
    setDraft({ from: value.start, to: value.end });
  }, [value.start, value.end]);

  const openCustom = () => {
    setShowCustom(true);
    // Blank, so "both ends set" means "the user picked both".
    setDraft(EMPTY_DRAFT);
  };

  const setCustom = (patch: Partial<RangeDraft>) => {
    const { draft: next, apply } = stageCustomRange(draft, patch);
    setDraft(next);
    if (apply) onChange({ start: apply.from, end: apply.to });
  };

  return (
    <div ref={wrapperRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="inline-flex h-11 items-center gap-2 rounded-2xl border border-[var(--color-border)] bg-white px-4 text-[13.5px] font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-soft)]"
      >
        <CalGlyph />
        <span dir="ltr" className="font-mono text-[12.5px]">
          {formatRangePill(value.start, value.end)}
        </span>
        {loading && (
          <span
            aria-label="טוען"
            className="h-3 w-3 animate-spin rounded-full border-2 border-[var(--color-primary)] border-t-transparent"
          />
        )}
      </button>
      {open && (
        <div
          dir="rtl"
          // Anchored to the trigger's RIGHT edge. The trigger is the
          // right-most control, and on a phone the controls wrap to the
          // right under the greeting — `left-0` ran the popover off-screen.
          className="dialog-anim-card absolute right-0 top-full z-40 mt-2 w-[min(320px,calc(100vw-2rem))] overflow-hidden rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
        >
          <div className="p-3">
            <p className="mb-2 text-[11.5px] font-semibold text-[var(--color-fg-muted)]">
              טווחים מהירים
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {DATE_PRESETS.map((p) => {
                const isActive = activePreset?.key === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => {
                      setShowCustom(false);
                      onChange(p.resolve());
                      setOpen(false);
                    }}
                    className={[
                      "rounded-lg px-3 py-2 text-[12.5px] font-semibold transition-colors",
                      isActive
                        ? "bg-[var(--color-primary)] text-white"
                        : "bg-[var(--color-bg-soft)] text-[var(--color-fg)] hover:bg-[var(--color-border-soft)]",
                    ].join(" ")}
                  >
                    {p.label}
                  </button>
                );
              })}
              {/* Custom belongs beside the presets, not in a section parked
                  permanently below them — it is one of the range choices. */}
              <button
                type="button"
                onClick={openCustom}
                className={[
                  "rounded-lg px-3 py-2 text-[12.5px] font-semibold transition-colors",
                  onCustom
                    ? "bg-[var(--color-primary)] text-white"
                    : "bg-[var(--color-bg-soft)] text-[var(--color-fg)] hover:bg-[var(--color-border-soft)]",
                ].join(" ")}
              >
                מותאם אישית
              </button>
            </div>
          </div>
          {(showCustom || onCustom) && (
          <div className="border-t border-[var(--color-border-soft)] p-3">
            <p className="mb-2 text-[11.5px] font-semibold text-[var(--color-fg-muted)]">
              טווח מותאם
            </p>
            <div className="flex items-center gap-2">
              <div className="flex flex-1 flex-col gap-1">
                <span className="text-[11px] text-[var(--color-fg-muted)]">
                  מתחילת
                </span>
                <DatePickerField
                  value={draft.from || null}
                  onChange={(iso) => setCustom({ from: iso ?? "" })}
                  placeholder="בחר תאריך"
                />
              </div>
              <div className="flex flex-1 flex-col gap-1">
                <span className="text-[11px] text-[var(--color-fg-muted)]">
                  עד
                </span>
                <DatePickerField
                  value={draft.to || null}
                  onChange={(iso) => setCustom({ to: iso ?? "" })}
                  placeholder="בחר תאריך"
                />
              </div>
            </div>
          </div>
          )}
        </div>
      )}
    </div>
  );
}

function isoToday(): string {
  return isoFromDate(new Date());
}
function isoOffsetDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return isoFromDate(d);
}
function isoFromDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/* ===========================================================================
 * Customize drawer
 * ========================================================================= */

/** Customize-drawer icons — 18px, stroke 1.8, matching the app's glyphs. */
function WidgetGlyph({ kind }: { kind: WidgetKey }) {
  const p = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (kind) {
    case "kpis":
      return (
        <svg {...p}>
          <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
        </svg>
      );
    case "lead_sources":
      return (
        <svg {...p}>
          <path d="M21 12a9 9 0 1 1-9-9v9z" />
          <path d="M15 3.5A9 9 0 0 1 20.5 9H15z" />
        </svg>
      );
    case "monthly_revenue":
      return (
        <svg {...p}>
          <path d="m3 17 6-6 4 4 8-8" />
          <path d="M14 7h7v7" />
        </svg>
      );
    case "urgent_tasks":
      return (
        <svg {...p}>
          <rect x="3.5" y="3.5" width="17" height="17" rx="4" />
          <path d="m8 12 3 3 5-6" />
        </svg>
      );
    case "upcoming_meetings":
      return (
        <svg {...p}>
          <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
          <path d="M3.5 10h17M8 3v4M16 3v4" />
        </svg>
      );
    case "active_pipeline":
      return (
        <svg {...p}>
          <rect x="3" y="7" width="18" height="13" rx="3" />
          <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 12.5h18" />
        </svg>
      );
    case "ai_insights":
      return (
        <svg {...p}>
          <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
          <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
        </svg>
      );
    case "team_members":
      return (
        <svg {...p}>
          <circle cx="9" cy="8" r="3.5" />
          <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18.5 20a6.5 6.5 0 0 0-3-5.5" />
        </svg>
      );
  }
}

function CustomizeDrawer({
  open,
  onClose,
  order,
  hidden,
  onChangeOrder,
  onChangeHidden,
}: {
  open: boolean;
  onClose: () => void;
  order: WidgetKey[];
  hidden: Set<WidgetKey>;
  onChangeOrder: (next: WidgetKey[]) => void;
  onChangeHidden: (next: Set<WidgetKey>) => void;
}) {
  const [query, setQuery] = React.useState("");
  // HTML5 drag state — the key being dragged and the key the dragged
  // item is currently HOVERING over (drives the dotted insertion line).
  const [dragKey, setDragKey] = React.useState<WidgetKey | null>(null);
  const [dragOverKey, setDragOverKey] = React.useState<WidgetKey | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const toggleHidden = (key: WidgetKey) => {
    const next = new Set(hidden);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onChangeHidden(next);
  };

  const moveWidget = (from: WidgetKey, to: WidgetKey) => {
    if (from === to) return;
    const fromIdx = order.indexOf(from);
    const toIdx = order.indexOf(to);
    if (fromIdx === -1 || toIdx === -1) return;
    const next = [...order];
    next.splice(fromIdx, 1);
    next.splice(toIdx, 0, from);
    onChangeOrder(next);
  };

  // Iterate in the current `order` (so the list reflects user-made
  // drag-and-drop changes) and resolve each key to its catalog
  // metadata. Any widget that exists in the catalog but isn't in
  // `order` yet (newly-shipped widget) gets appended.
  const catalogByKey = new Map(WIDGET_CATALOG.map((w) => [w.key, w]));
  const orderedKeys: WidgetKey[] = [
    ...order.filter((k) => catalogByKey.has(k)),
    ...WIDGET_CATALOG.map((w) => w.key).filter((k) => !order.includes(k)),
  ];
  const orderedMetas = orderedKeys
    .map((k) => catalogByKey.get(k))
    .filter((m): m is WidgetMeta => !!m);

  // Spec 8 mobile — HTML5 drag-and-drop never fires on touch screens, so
  // each row also gets up / down buttons that swap it with its neighbour.
  const moveBy = (key: WidgetKey, delta: -1 | 1) => {
    const idx = orderedKeys.indexOf(key);
    const target = idx + delta;
    if (idx === -1 || target < 0 || target >= orderedKeys.length) return;
    const next = [...orderedKeys];
    [next[idx], next[target]] = [next[target], next[idx]];
    onChangeOrder(next);
  };
  const q = query.trim();
  const filtered = q
    ? orderedMetas.filter(
        (m) => m.label.includes(q) || m.description.includes(q),
      )
    : orderedMetas;

  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className="dialog-anim-backdrop fixed inset-0 z-[70] bg-black/30 backdrop-blur-sm"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="התאמת דשבורד"
        dir="rtl"
        // Spec 8 §22 — safe-area padding on the edges the drawer touches.
        className="dialog-anim-card fixed inset-y-0 left-0 z-[80] flex w-full max-w-[420px] flex-col bg-white pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pt-[env(safe-area-inset-top)] shadow-[12px_0_32px_rgba(15,17,21,0.08)]"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--color-border-soft)] px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)]"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
          <h2 className="text-[18px] font-bold text-[var(--color-fg)]">
            התאמת דשבורד
          </h2>
        </div>
        <div className="px-5 py-4">
          <p className="rounded-2xl bg-[var(--color-primary-bg)]/40 px-4 py-3 text-[12.5px] leading-relaxed text-[var(--color-fg)]">
            <span className="me-1 font-bold">התאימו את הדשבורד שלכם.</span>
            הציגו או הסתירו ווידג'טים והעבירו אותם למעלה ולמטה כדי לסדר את
            המידע שהכי חשוב לכם.
          </p>
        </div>
        <div className="px-5">
          <div className="relative">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="חפש ווידג'ט..."
              className="h-10 w-full rounded-xl bg-[var(--color-bg-soft)] px-4 ps-10 text-right text-[13px] outline-none placeholder:text-[var(--color-fg-subtle)] focus:ring-1 focus:ring-[var(--color-primary)]"
            />
            <span className="pointer-events-none absolute inset-y-0 start-3 grid place-items-center text-[var(--color-fg-subtle)]">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
            </span>
          </div>
        </div>
        <ul className="scrollbar-modern min-h-0 flex-1 space-y-2 overflow-y-auto px-5 py-4">
          {filtered.map((meta) => {
            const isHidden = hidden.has(meta.key);
            const isDragging = dragKey === meta.key;
            const isDragOver = dragOverKey === meta.key && dragKey && dragKey !== meta.key;
            const pos = orderedKeys.indexOf(meta.key);
            return (
              <li
                key={meta.key}
                draggable
                onDragStart={(e) => {
                  // Spec 15 follow-up — HTML5 native drag-and-drop.
                  // Using the widget key as the dataTransfer payload
                  // keeps the handler stateless across drag/drop pairs.
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/dashboard-widget", meta.key);
                  setDragKey(meta.key);
                }}
                onDragOver={(e) => {
                  if (!dragKey || dragKey === meta.key) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  setDragOverKey(meta.key);
                }}
                onDragLeave={() => {
                  setDragOverKey((prev) => (prev === meta.key ? null : prev));
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const from = e.dataTransfer.getData(
                    "text/dashboard-widget",
                  ) as WidgetKey;
                  if (from && from !== meta.key) {
                    moveWidget(from, meta.key);
                  }
                  setDragKey(null);
                  setDragOverKey(null);
                }}
                onDragEnd={() => {
                  setDragKey(null);
                  setDragOverKey(null);
                }}
                className={[
                  "flex items-center gap-2.5 rounded-2xl border bg-white px-3 py-3 text-right transition-all",
                  isDragging
                    ? "border-[var(--color-primary)] opacity-50 shadow-lg"
                    : "border-[var(--color-border-soft)]",
                  isDragOver
                    ? "border-t-4 border-t-[var(--color-primary)]"
                    : "",
                ].join(" ")}
              >
                {/* Drag handle — visually grippy "::" pattern so
                    users discover the row is draggable. */}
                <span
                  aria-hidden="true"
                  className="grid h-7 w-5 shrink-0 cursor-grab place-items-center text-[var(--color-fg-subtle)] active:cursor-grabbing"
                  title="גרור לסידור"
                >
                  <svg width="12" height="14" viewBox="0 0 12 14" fill="currentColor" aria-hidden="true">
                    <circle cx="3" cy="3" r="1.3" />
                    <circle cx="9" cy="3" r="1.3" />
                    <circle cx="3" cy="7" r="1.3" />
                    <circle cx="9" cy="7" r="1.3" />
                    <circle cx="3" cy="11" r="1.3" />
                    <circle cx="9" cy="11" r="1.3" />
                  </svg>
                </span>
                {/* QA 29-09 §6.2 — one icon per widget, same stroke set. */}
                <span
                  aria-hidden="true"
                  className={[
                    "grid h-9 w-9 shrink-0 place-items-center rounded-xl transition-colors",
                    isHidden
                      ? "bg-[var(--color-bg-soft)] text-[var(--color-fg-subtle)]"
                      : "bg-[var(--color-primary-bg)] text-[var(--color-primary-accessible)]",
                  ].join(" ")}
                >
                  <WidgetGlyph kind={meta.key} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-semibold text-[var(--color-fg)]">
                    {meta.label}
                  </p>
                  <p className="mt-0.5 truncate text-[11.5px] text-[var(--color-fg-muted)]">
                    {meta.description}
                  </p>
                </div>
                <div className="flex shrink-0 items-center">
                  <button
                    type="button"
                    onClick={() => moveBy(meta.key, -1)}
                    disabled={pos <= 0}
                    aria-label={`הזזת ${meta.label} למעלה`}
                    title="הזז למעלה"
                    className="grid h-9 w-8 place-items-center rounded-lg text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)] disabled:pointer-events-none disabled:opacity-30"
                  >
                    <ChevronUpGlyph />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveBy(meta.key, 1)}
                    disabled={pos === -1 || pos >= orderedKeys.length - 1}
                    aria-label={`הזזת ${meta.label} למטה`}
                    title="הזז למטה"
                    className="grid h-9 w-8 place-items-center rounded-lg text-[var(--color-fg-muted)] transition-colors hover:bg-[var(--color-bg-soft)] hover:text-[var(--color-fg)] disabled:pointer-events-none disabled:opacity-30"
                  >
                    <ChevronDownGlyph />
                  </button>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!isHidden}
                  // QA BUG-012 — name the widget; aria-checked is the state.
                  aria-label={`הצגת ${meta.label}`}
                  onClick={() => toggleHidden(meta.key)}
                  className={[
                    "relative h-6 w-10 shrink-0 rounded-full transition-colors",
                    isHidden ? "bg-[var(--color-border)]" : "bg-[var(--color-primary)]",
                  ].join(" ")}
                >
                  <span
                    aria-hidden="true"
                    className={[
                      "absolute top-0.5 grid h-5 w-5 place-items-center rounded-full bg-white shadow-[0_1px_3px_rgba(15,17,21,0.18)] transition-all",
                      isHidden ? "right-[19px]" : "right-0.5",
                    ].join(" ")}
                  />
                </button>
              </li>
            );
          })}
        </ul>
      </aside>
    </>
  );
}

/* ===========================================================================
 * Helpers
 * ========================================================================= */

function getGreetingPrefix(): string {
  const h = new Date().getHours();
  if (h < 12) return "בוקר טוב";
  if (h < 17) return "צהריים טובים";
  if (h < 21) return "ערב טוב";
  return "לילה טוב";
}

const DAYS_HE = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const MONTHS_HE_LONG = [
  "ינואר",
  "פברואר",
  "מרץ",
  "אפריל",
  "מאי",
  "יוני",
  "יולי",
  "אוגוסט",
  "ספטמבר",
  "אוקטובר",
  "נובמבר",
  "דצמבר",
];

function formatTodayHebrew(): string {
  const d = new Date();
  return `יום ${DAYS_HE[d.getDay()]}, ${d.getDate()} ב${MONTHS_HE_LONG[d.getMonth()]} ${d.getFullYear()}`;
}

function formatMeetingTime(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const isToday =
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate();
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const isTomorrow =
    d.getFullYear() === tomorrow.getFullYear() &&
    d.getMonth() === tomorrow.getMonth() &&
    d.getDate() === tomorrow.getDate();
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (isToday) return `היום, ${time}`;
  if (isTomorrow) return `מחר, ${time}`;
  const day = DAYS_HE[d.getDay()];
  return `יום ${day}, ${time}`;
}

/* ===========================================================================
 * Tiny inline glyphs
 * ========================================================================= */

function ArrowUpRight() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 17L17 7M9 7h8v8" />
    </svg>
  );
}
function ArrowDownRight() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 7l10 10M9 17h8V9" />
    </svg>
  );
}
function GearGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}
function PlusGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
function CalGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
}
function PipelineGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="6" height="18" rx="1.5" />
      <rect x="10" y="7" width="6" height="14" rx="1.5" />
      <rect x="17" y="11" width="4" height="10" rx="1.5" />
    </svg>
  );
}
function SparkleGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />
    </svg>
  );
}
function AlertGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}
function InfoGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="16" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12.01" y2="8" />
    </svg>
  );
}
/** "Go" chevron for RTL — points left, i.e. forward in reading order. */
function ChevronStartGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0 text-[var(--color-fg-subtle)] transition-transform group-hover:-translate-x-0.5 group-hover:text-current"
    >
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}
function ChevronUpGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m18 15-6-6-6 6" />
    </svg>
  );
}
function ChevronDownGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}
function LinkGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}
