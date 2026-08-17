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
  DashboardKpi,
  DashboardRange,
  DashboardSnapshot,
  DashboardUpcomingMeeting,
  DashboardUrgentTask,
  LeadSourceSlice,
  MonthlyRevenuePoint,
} from "@/lib/db/dashboard";
import {
  generateDashboardInsightsAction,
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
import {
  createTaskAction,
  deleteTasksAction,
  listTasksAction,
  updateTaskAction,
} from "@/app/dashboard/tasks/actions";
import { listContactsAction } from "@/app/dashboard/contacts/actions";
import {
  deleteCalendarEventAction,
  listCalendarEventsAction,
  listCalendarsAction,
  updateCalendarEventAction,
} from "@/app/dashboard/calendar/actions";
import type { Task, TaskInput } from "@/lib/db/task-types";
import type { Calendar, CalendarEvent } from "@/lib/db/calendar-types";
import type { Contact as CrmContact } from "@/lib/db/contact-types";
import { Toast, Toaster, useToast } from "@/components/ui/Toast";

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
  | "ai_insights";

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
    label: "הכנסות מול יעד",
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
];

const DEFAULT_WIDGET_ORDER: WidgetKey[] = [
  "kpis",
  "lead_sources",
  "monthly_revenue",
  "urgent_tasks",
  "upcoming_meetings",
  "active_pipeline",
  "ai_insights",
];

const STORAGE_KEY_ORDER = "labelcrm-dashboard-widget-order";
const STORAGE_KEY_HIDDEN = "labelcrm-dashboard-widget-hidden";

/**
 * Normalise a stored layout into renderable state.
 *
 * Tolerates anything: unknown keys (a widget that was removed since the layout
 * was saved) are dropped, and widgets added since are appended in their default
 * position rather than vanishing. An empty/absent order falls back to the
 * default — but an empty `hidden` is taken literally, since "nothing hidden" is
 * a legitimate saved state.
 */
function resolveLayout(layout: DashboardLayout | null | undefined): {
  order: WidgetKey[];
  hidden: Set<WidgetKey>;
} {
  const known = (k: string): k is WidgetKey =>
    (DEFAULT_WIDGET_ORDER as string[]).includes(k);

  const valid = (layout?.order ?? []).filter(known);
  const missing = DEFAULT_WIDGET_ORDER.filter((k) => !valid.includes(k));
  return {
    order: valid.length > 0 ? [...valid, ...missing] : DEFAULT_WIDGET_ORDER,
    hidden: new Set((layout?.hidden ?? []).filter(known)),
  };
}

/* ===========================================================================
 * Entry — the full dashboard view
 * ========================================================================= */

export function DashboardView({
  greetingName,
  snapshot: initialSnapshot,
  initialLayout = null,
}: {
  greetingName: string;
  snapshot: DashboardSnapshot;
  /** The saved layout, read on the server so the first paint is already
   *  correct. Null when this user has never saved one. */
  initialLayout?: DashboardLayout | null;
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
  const [allTasks, setAllTasks] = React.useState<Task[]>([]);
  const undoRef = React.useRef<(() => void) | null>(null);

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

  // Resolve the full Task by id and open the editable drawer in place.
  const openTaskDrawer = React.useCallback(
    (t: DashboardUrgentTask) => {
      void (async () => {
        const [tasks, contacts] = await Promise.all([
          listTasksAction(),
          linkableContacts.length
            ? Promise.resolve(linkableContacts)
            : listContactsAction(),
        ]);
        setAllTasks(tasks);
        if (!linkableContacts.length) setLinkableContacts(contacts);
        const full = tasks.find((x) => x.id === t.id);
        if (full) setDrawerTask(full);
        else showToast({ message: "המשימה לא נמצאה", variant: "error" });
      })();
    },
    [linkableContacts, showToast],
  );

  // Resolve the full CalendarEvent by id and open its drawer in place.
  const openMeetingDrawer = React.useCallback(
    (m: DashboardUpcomingMeeting) => {
      void (async () => {
        const [events, cals] = await Promise.all([
          listCalendarEventsAction(),
          calendars.length ? Promise.resolve(calendars) : listCalendarsAction(),
        ]);
        if (!calendars.length) setCalendars(cals);
        const full = events.find((x) => x.id === m.id);
        if (full) setDrawerEvent(full);
        else showToast({ message: "הפגישה לא נמצאה", variant: "error" });
      })();
    },
    [calendars, showToast],
  );

  const saveDrawerTask = async (patch: TaskInput) => {
    if (!drawerTask) return;
    const res = await updateTaskAction(drawerTask.id, patch);
    if (res.error) {
      showToast({ message: res.error, variant: "error" });
      return;
    }
    setDrawerTask((prev) => (prev ? { ...prev, ...patch } : prev));
    void refreshSnapshot();
  };

  const deleteDrawerTask = async () => {
    if (!drawerTask) return;
    const res = await deleteTasksAction([drawerTask.id]);
    if (res.error) {
      showToast({ message: res.error, variant: "error" });
      return;
    }
    setDrawerTask(null);
    showToast("המשימה נמחקה");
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
    showToast("הפגישה נמחקה");
    void refreshSnapshot();
  };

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
          allTasks={allTasks}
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
          onEdit={() => {
            setEditingEvent(drawerEvent);
            setDrawerEvent(null);
          }}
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
}: {
  widget: WidgetKey;
  snapshot: DashboardSnapshot;
  onOpenTask: (task: DashboardUrgentTask) => void;
  onOpenMeeting: (meeting: DashboardUpcomingMeeting) => void;
  onNewTask: () => void;
}) {
  switch (widget) {
    case "kpis":
      return <KpisWidget kpis={snapshot.kpis} />;
    case "lead_sources":
      return <LeadSourcesWidget slices={snapshot.leadSources} />;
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
        />
      );
    case "active_pipeline":
      return <ActivePipelineWidget items={snapshot.activePipelineItems} />;
    case "ai_insights":
      return (
        <AiInsightsWidget
          insights={snapshot.aiInsights}
          range={snapshot.range}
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
    <article className="relative overflow-hidden rounded-2xl border border-[var(--color-border-soft)] bg-white p-5 shadow-[0_1px_2px_rgba(15,17,21,0.04)]">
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

function LeadSourcesWidget({ slices }: { slices: LeadSourceSlice[] }) {
  const total = slices.reduce((sum, s) => sum + s.count, 0);
  return (
    <WidgetShell title="מקורות הגעה" subtitle="התפלגות לידים לפי מקור">
      {total === 0 ? (
        <EmptyState message="אין עדיין לידים — כשתיכנסו עסקאות נתחיל לצייר תרשים." />
      ) : (
        <div className="flex flex-col items-center gap-5">
          <Donut slices={slices} total={total} />
          <div className="flex w-full flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[12px]">
            {slices.map((s, i) => (
              <div key={s.source} className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: LEAD_SOURCE_COLORS[i % LEAD_SOURCE_COLORS.length] }}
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
    const color = LEAD_SOURCE_COLORS[i % LEAD_SOURCE_COLORS.length];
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
    <WidgetShell title="הכנסות מול יעד" subtitle="מגמה חצי-שנתית">
      <RevenueChart points={points} />
    </WidgetShell>
  );
}

function RevenueChart({ points }: { points: MonthlyRevenuePoint[] }) {
  const width = 480;
  const height = 220;
  const padTop = 20;
  const padBottom = 28;
  const padX = 12;

  const max = Math.max(1, ...points.map((p) => p.revenue));
  const niceMax = Math.ceil(max / 2000) * 2000 || 8000;

  const xFor = (i: number) =>
    padX + (i * (width - 2 * padX)) / Math.max(1, points.length - 1);
  const yFor = (v: number) =>
    height - padBottom - (v / niceMax) * (height - padTop - padBottom);

  const linePath = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${xFor(i)} ${yFor(p.revenue)}`)
    .join(" ");
  const areaPath = `${linePath} L${xFor(points.length - 1)} ${height - padBottom} L${xFor(0)} ${height - padBottom} Z`;

  const yTicks = [0, niceMax * 0.25, niceMax * 0.5, niceMax * 0.75, niceMax];

  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[220px] w-full"
        role="img"
        aria-label="הכנסות חצי-שנתית"
      >
        <defs>
          <linearGradient id="revGrad" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#8B9BFF" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#8B9BFF" stopOpacity="0" />
          </linearGradient>
        </defs>
        {/* Grid lines */}
        {yTicks.map((t, i) => (
          <line
            key={i}
            x1={padX}
            x2={width - padX}
            y1={yFor(t)}
            y2={yFor(t)}
            stroke="#E4E7EC"
            strokeWidth={1}
            strokeDasharray={i === 0 ? "0" : "3 4"}
          />
        ))}
        {/* Y-axis labels — visual left (LTR) since these are numbers */}
        {yTicks.map((t, i) => (
          <text
            key={`yt-${i}`}
            x={4}
            y={yFor(t) + 4}
            fontSize={10}
            fill="#8E9AAF"
          >
            {Math.round(t)}
          </text>
        ))}
        {/* Area + line */}
        <path d={areaPath} fill="url(#revGrad)" />
        <path
          d={linePath}
          fill="none"
          stroke="#8B9BFF"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* X-axis labels */}
        {points.map((p, i) => (
          <text
            key={p.month}
            x={xFor(i)}
            y={height - 8}
            textAnchor="middle"
            fontSize={11}
            fill="#8E9AAF"
          >
            {p.label}
          </text>
        ))}
      </svg>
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
}: {
  meetings: DashboardUpcomingMeeting[];
  /** Spec 14.2 — row click opens an in-place review modal (no nav). */
  onOpenMeeting: (meeting: DashboardUpcomingMeeting) => void;
}) {
  return (
    <WidgetShell title="פגישות קרובות" subtitle="השבוע הקרוב">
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
    <WidgetShell title="עסקאות פעילות" subtitle="פרויקטים פתוחים לפי שווי">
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

function AiInsightsWidget({
  insights: initialInsights,
  range,
}: {
  insights: DashboardAiInsight[];
  range: DashboardRange;
}) {
  const [insights, setInsights] =
    React.useState<DashboardAiInsight[]>(initialInsights);
  const [loading, setLoading] = React.useState(false);

  // Whether the currently-displayed set is AI-generated. The initial
  // server snapshot ships heuristic insights; we upgrade to AI ones on
  // mount + whenever the range changes.
  const isAi = insights.some((i) => i.source === "ai");

  const rangeKey = `${range.start}_${range.end}`;
  const generate = React.useCallback(async () => {
    setLoading(true);
    try {
      const fresh = await generateDashboardInsightsAction(range);
      if (fresh.length > 0) setInsights(fresh);
    } finally {
      setLoading(false);
    }
    // range is captured via rangeKey below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeKey]);

  // Upgrade to AI insights on mount and on range change. Reset to the
  // server-provided heuristic set first so a stale AI list from the
  // previous range doesn't linger while the new one loads.
  React.useEffect(() => {
    setInsights(initialInsights);
    void generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeKey]);

  return (
    <WidgetShell
      title="תובנות Label AI"
      subtitle={isAi ? "נותח על ידי Label.AI" : "המלצות חכמות מהמערכת"}
      icon={
        <span className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void generate()}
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
  children,
}: {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex h-full flex-col rounded-2xl border border-[var(--color-border-soft)] bg-white p-5 shadow-[0_1px_2px_rgba(15,17,21,0.04)]">
      <header className="mb-4 flex items-start justify-between gap-3 text-right">
        <div className="min-w-0">
          <h3 className="text-[15px] font-bold text-[var(--color-fg)]">
            {title}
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
          className="dialog-anim-card absolute left-0 top-full z-40 mt-2 w-[min(320px,calc(100vw-2rem))] overflow-hidden rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,17,21,0.16)] ring-1 ring-[var(--color-border-soft)]"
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
        className="dialog-anim-card fixed inset-y-0 left-0 z-[80] flex w-full max-w-[420px] flex-col bg-white shadow-[12px_0_32px_rgba(15,17,21,0.08)]"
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
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-semibold text-[var(--color-fg)]">
                    {meta.label}
                  </p>
                  <p className="mt-0.5 truncate text-[11.5px] text-[var(--color-fg-muted)]">
                    {meta.description}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!isHidden}
                  aria-label={isHidden ? "הצג" : "הסתר"}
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
