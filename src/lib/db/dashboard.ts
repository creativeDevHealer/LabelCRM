/**
 * Spec 15 — Dashboard data aggregation. One server-side function the
 * dashboard page calls to build all KPI / chart / list values in a
 * single round-trip. The page is server-rendered; the resulting
 * `DashboardSnapshot` flows into the client widget grid as a single
 * prop so the customize-panel can toggle widgets without refetching.
 *
 * Each computation is best-effort: a failure in one block returns an
 * empty/zero value for that block rather than poisoning the whole
 * snapshot. The dashboard renders the same widgets either way; the
 * widgets show their empty state when their slice is empty.
 */

import { listCalendarEvents } from "@/lib/db/calendars";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { listPipelineItems, listPipelines } from "@/lib/db/pipelines";
import { listTasks } from "@/lib/db/tasks";
import { withoutGoogleData } from "@/lib/ai/workspace-isolation";
import {
  stageLifecycleCategory,
  type Pipeline,
  type PipelineItem,
} from "@/lib/db/pipeline-types";
import type { Task } from "@/lib/db/task-types";
import type { CalendarEvent } from "@/lib/db/calendar-types";

export type DashboardKpi = {
  /** Stable id for the customize-panel toggle. */
  key: "open_pipeline" | "conversion_rate" | "monthly_revenue";
  label: string;
  /** Already formatted for display (₪, %, count, …). */
  display: string;
  /** Trend pill copy, e.g. "+14.5%" or "ללא שינוי". */
  trendLabel: string;
  /** "positive" | "negative" | "flat" — drives the trend pill color. */
  trendKind: "positive" | "negative" | "flat";
};

export type LeadSourceSlice = {
  source: string;
  count: number;
};

export type MonthlyRevenuePoint = {
  /** ISO yyyy-mm */
  month: string;
  /** Hebrew short label ("ינו", "פבר", …) */
  label: string;
  revenue: number;
};

export type DashboardUrgentTask = {
  id: string;
  title: string;
  /** Free-text task body — shown in the spec-14 review modal. */
  description: string;
  dueDate: string | null;
  priority: string;
  assignee: string;
  /** Linked contact / pipeline blurb, "" when the task is unlinked. */
  linkedEntity: string;
  overdue: boolean;
};

export type DashboardUpcomingMeeting = {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  /** Physical / virtual location, "" when unset. */
  location: string;
  /** Google Meet conference URL, null when the event has no room. */
  meetLink: string | null;
  /** Attendee names / emails from the event's chip picker. */
  participants: string[];
  /** Linked entity / participant blurb. */
  linkedEntity: string;
};

export type DashboardActivePipelineItem = {
  id: string;
  title: string;
  statusLabel: string;
  valueAmount: number | null;
  assignee: string;
  contactName: string;
};

export type DashboardAiInsight = {
  id: string;
  /** Tone of the insight — drives the icon palette. */
  tone: "info" | "warning" | "opportunity";
  title: string;
  body: string;
  /** Where the insight came from — "ai" (LLM-generated) or
   *  "heuristic" (deterministic rules). Drives the widget badge and
   *  lets the client know whether an AI upgrade already happened. */
  source?: "ai" | "heuristic";
};

/**
 * Compact numeric summary of the current period, fed to the LLM to
 * generate natural-language insights. Kept small + already-aggregated
 * so we never ship raw rows to the model (privacy + token cost).
 */
export type DashboardInsightMetrics = {
  range: DashboardRange;
  openDeals: number;
  activeValue: number;
  wonCount: number;
  lostCount: number;
  conversionPct: number | null;
  prevConversionPct: number | null;
  revenue: number;
  prevRevenue: number;
  overdueTasks: number;
  dueTodayTasks: number;
  completedThisWeek: number;
  noFollowupCount: number;
  noFollowupValue: number;
  stagnantCount: number;
  stagnantValue: number;
  unassignedHighValueCount: number;
  unassignedHighValue: number;
  avgSalesCycleDays: number | null;
  topLeadSources: { source: string; count: number }[];
  monthlyRevenue: { label: string; revenue: number }[];
  upcomingMeetings: number;
};

export type DashboardSnapshot = {
  kpis: DashboardKpi[];
  leadSources: LeadSourceSlice[];
  monthlyRevenue: MonthlyRevenuePoint[];
  urgentTasks: DashboardUrgentTask[];
  upcomingMeetings: DashboardUpcomingMeeting[];
  activePipelineItems: DashboardActivePipelineItem[];
  aiInsights: DashboardAiInsight[];
  /** Echo of the range the snapshot was computed for — drives the
   *  range-picker UI's initial value + comparison labels. */
  range: DashboardRange;
};

/**
 * Spec 15 — date range applied to every time-bucketed widget. ISO
 * yyyy-mm-dd strings (inclusive at both ends). When omitted we
 * default to the current calendar month.
 */
export type DashboardRange = {
  start: string;
  end: string;
};

/** Default range — current calendar month (1st → last day of month). */
export function defaultDashboardRange(now: Date = new Date()): DashboardRange {
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return {
    start: toIsoDate(start),
    end: toIsoDate(end),
  };
}

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/* ===========================================================================
 * Public entry — one call that builds the whole snapshot.
 * ========================================================================= */

export async function getDashboardSnapshot(
  range?: DashboardRange,
): Promise<DashboardSnapshot> {
  const effectiveRange = range ?? defaultDashboardRange();
  if (!(await crmReadAllowed())) {
    return {
      kpis: [],
      leadSources: [],
      monthlyRevenue: [],
      urgentTasks: [],
      upcomingMeetings: [],
      activePipelineItems: [],
      aiInsights: [],
      range: effectiveRange,
    };
  }

  // Parallelise the underlying fetches — they're independent.
  const [pipelinesRes, itemsRes, tasksRes, eventsRes] = await Promise.allSettled([
    safelyListPipelines(),
    safelyListPipelineItems(),
    safelyListTasks(),
    safelyListCalendarEvents(),
  ]);

  const pipelines = pipelinesRes.status === "fulfilled" ? pipelinesRes.value : [];
  const items = itemsRes.status === "fulfilled" ? itemsRes.value : [];
  const tasks = tasksRes.status === "fulfilled" ? tasksRes.value : [];
  const events = eventsRes.status === "fulfilled" ? eventsRes.value : [];

  return {
    kpis: buildKpis(items, pipelines, effectiveRange),
    leadSources: buildLeadSources(items, effectiveRange),
    monthlyRevenue: buildMonthlyRevenue(items, pipelines, effectiveRange),
    urgentTasks: buildUrgentTasks(tasks),
    upcomingMeetings: buildUpcomingMeetings(events, effectiveRange),
    activePipelineItems: buildActivePipelineItems(items, pipelines),
    aiInsights: buildAiInsights(items, tasks, pipelines, effectiveRange),
    range: effectiveRange,
  };
}

/* ===========================================================================
 * Safe-listing wrappers (so one failed query doesn't kill the page).
 * ========================================================================= */

async function safelyListPipelines(): Promise<Pipeline[]> {
  try {
    return await listPipelines();
  } catch {
    return [];
  }
}
async function safelyListPipelineItems(): Promise<PipelineItem[]> {
  try {
    return await listPipelineItems();
  } catch {
    return [];
  }
}
async function safelyListTasks(): Promise<Task[]> {
  try {
    return await listTasks();
  } catch {
    return [];
  }
}
async function safelyListCalendarEvents(): Promise<CalendarEvent[]> {
  try {
    return await listCalendarEvents();
  } catch {
    return [];
  }
}

/* ===========================================================================
 * KPIs
 * ========================================================================= */

function buildKpis(
  items: PipelineItem[],
  pipelines: Pipeline[],
  range: DashboardRange,
): DashboardKpi[] {
  const pipelinesById = new Map(pipelines.map((p) => [p.id, p]));

  // Active = not in success/failure lifecycle. KPI is a "snapshot
  // now" count, NOT a range-filtered count — "open pipeline" only
  // makes sense as the current state, not a historical view.
  const isActive = (it: PipelineItem) => {
    const p = pipelinesById.get(it.pipelineId);
    if (!p) return true;
    const stage = p.stages.find((s) => s.key === it.stageKey);
    if (!stage) return true;
    const cat = stageLifecycleCategory(stage);
    return cat !== "success" && cat !== "failure";
  };

  const openCount = items.filter(isActive).length;

  // Conversion = closed_won / (closed_won + closed_lost) — restricted
  // to closings that happened INSIDE the range, so the metric reflects
  // the period the user is looking at.
  const rangeStart = isoToTimestamp(range.start, "start");
  const rangeEnd = isoToTimestamp(range.end, "end");
  let wonCount = 0;
  let lostCount = 0;
  for (const it of items) {
    const p = pipelinesById.get(it.pipelineId);
    if (!p) continue;
    const stage = p.stages.find((s) => s.key === it.stageKey);
    if (!stage) continue;
    const cat = stageLifecycleCategory(stage);
    if (cat !== "success" && cat !== "failure") continue;
    if (!it.lastStageChangeAt) continue;
    const ts = new Date(it.lastStageChangeAt).getTime();
    if (ts < rangeStart || ts > rangeEnd) continue;
    if (cat === "success") wonCount++;
    else lostCount++;
  }
  const conversionDenom = wonCount + lostCount;
  const conversionPct =
    conversionDenom > 0 ? (wonCount / conversionDenom) * 100 : null;

  // Compare to the immediately-preceding range of the same length.
  // E.g. for "this month", compare with "previous month".
  const rangeMs = rangeEnd - rangeStart;
  const prevStart = rangeStart - rangeMs;
  const prevEnd = rangeStart;

  let prevWon = 0;
  let prevLost = 0;
  let prevRevenue = 0;
  for (const it of items) {
    if (!it.lastStageChangeAt) continue;
    const ts = new Date(it.lastStageChangeAt).getTime();
    if (ts < prevStart || ts > prevEnd) continue;
    const p = pipelinesById.get(it.pipelineId);
    if (!p) continue;
    const stage = p.stages.find((s) => s.key === it.stageKey);
    if (!stage) continue;
    const cat = stageLifecycleCategory(stage);
    if (cat === "success") {
      prevWon++;
      prevRevenue += it.valueAmount ?? 0;
    } else if (cat === "failure") {
      prevLost++;
    }
  }

  // Revenue: sum of value on success-stage items closed INSIDE the range.
  const rangeRevenue = items
    .filter((it) => {
      const p = pipelinesById.get(it.pipelineId);
      if (!p) return false;
      const stage = p.stages.find((s) => s.key === it.stageKey);
      if (!stage) return false;
      if (stageLifecycleCategory(stage) !== "success") return false;
      if (!it.lastStageChangeAt) return false;
      const ts = new Date(it.lastStageChangeAt).getTime();
      return ts >= rangeStart && ts <= rangeEnd;
    })
    .reduce((sum, it) => sum + (it.valueAmount ?? 0), 0);

  // Conversion trend vs previous period.
  const prevConversionDenom = prevWon + prevLost;
  const prevConversionPct =
    prevConversionDenom > 0 ? (prevWon / prevConversionDenom) * 100 : null;
  const conversionTrend = pctTrend(conversionPct, prevConversionPct);
  const revenueTrend = pctTrend(rangeRevenue, prevRevenue);

  return [
    {
      key: "open_pipeline",
      label: "עסקאות פתוחות",
      display: openCount.toString(),
      trendLabel: "ללא שינוי",
      trendKind: "flat",
    },
    {
      key: "conversion_rate",
      label: "יחס המרה (ליד ללקוח)",
      display:
        conversionPct == null ? "—" : `${conversionPct.toFixed(1)}%`,
      trendLabel: conversionTrend.label,
      trendKind: conversionTrend.kind,
    },
    {
      key: "monthly_revenue",
      label: rangeLabelFor(range),
      display: `₪${formatNumber(rangeRevenue)}`,
      trendLabel: revenueTrend.label,
      trendKind: revenueTrend.kind,
    },
  ];
}

/**
 * Compute a trend label + kind by comparing `current` to `previous`.
 * Returns "ללא שינוי" with kind "flat" when previous was zero/null or
 * the change is < 0.1%.
 */
function pctTrend(
  current: number | null,
  previous: number | null,
): { label: string; kind: "positive" | "negative" | "flat" } {
  if (current == null || previous == null || previous === 0) {
    return { label: "אין נתוני השוואה", kind: "flat" };
  }
  const change = ((current - previous) / previous) * 100;
  if (Math.abs(change) < 0.1) {
    return { label: "ללא שינוי", kind: "flat" };
  }
  const sign = change > 0 ? "+" : "";
  return {
    label: `${sign}${change.toFixed(1)}%`,
    kind: change > 0 ? "positive" : "negative",
  };
}

/** Human-readable label for a range — "החודש", "30 הימים האחרונים", etc. */
function rangeLabelFor(range: DashboardRange): string {
  const today = toIsoDate(new Date());
  const startOfMonth = toIsoDate(
    new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  if (range.start === startOfMonth && range.end >= today) {
    return "הכנסות (חודש נוכחי)";
  }
  return "הכנסות (בטווח הנבחר)";
}

function isoToTimestamp(iso: string, edge: "start" | "end"): number {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return edge === "start" ? -Infinity : Infinity;
  const date =
    edge === "start"
      ? new Date(y, m - 1, d, 0, 0, 0, 0)
      : new Date(y, m - 1, d, 23, 59, 59, 999);
  return date.getTime();
}

/* ===========================================================================
 * Lead sources — donut chart slices
 * ========================================================================= */

function buildLeadSources(
  items: PipelineItem[],
  range: DashboardRange,
): LeadSourceSlice[] {
  // Restrict to items CREATED inside the range so the donut reflects
  // "where did this period's leads come from".
  const start = isoToTimestamp(range.start, "start");
  const end = isoToTimestamp(range.end, "end");
  const counts = new Map<string, number>();
  for (const it of items) {
    if (!it.createdAt) continue;
    const ts = new Date(it.createdAt).getTime();
    if (ts < start || ts > end) continue;
    const raw = (it.source || "").trim();
    const key = raw || "אורגני";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([source, count]) => ({ source, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
}

/* ===========================================================================
 * Monthly revenue — last 6 months from success-stage items
 * ========================================================================= */

const MONTH_LABELS_HE = [
  "ינו",
  "פבר",
  "מרץ",
  "אפר",
  "מאי",
  "יונ",
  "יול",
  "אוג",
  "ספט",
  "אוק",
  "נוב",
  "דצמ",
];

function buildMonthlyRevenue(
  items: PipelineItem[],
  pipelines: Pipeline[],
  range: DashboardRange,
): MonthlyRevenuePoint[] {
  // The chart anchors on the RANGE END and walks back N months. N is
  // 6 by default but expands up to 12 if the range spans more than 6
  // months (so a yearly view still shows the full curve).
  const pipelinesById = new Map(pipelines.map((p) => [p.id, p]));
  const endDate = new Date(isoToTimestamp(range.end, "end"));
  const startDate = new Date(isoToTimestamp(range.start, "start"));
  const monthsSpan =
    (endDate.getFullYear() - startDate.getFullYear()) * 12 +
    (endDate.getMonth() - startDate.getMonth()) +
    1;
  const bucketCount = Math.min(12, Math.max(6, monthsSpan));

  const buckets: MonthlyRevenuePoint[] = [];
  for (let i = bucketCount - 1; i >= 0; i--) {
    const d = new Date(endDate.getFullYear(), endDate.getMonth() - i, 1);
    const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    buckets.push({
      month,
      label: MONTH_LABELS_HE[d.getMonth()],
      revenue: 0,
    });
  }
  const bucketIdxFor = (date: Date) => {
    const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    return buckets.findIndex((b) => b.month === month);
  };
  for (const it of items) {
    const p = pipelinesById.get(it.pipelineId);
    if (!p) continue;
    const stage = p.stages.find((s) => s.key === it.stageKey);
    if (!stage) continue;
    if (stageLifecycleCategory(stage) !== "success") continue;
    if (!it.lastStageChangeAt) continue;
    const idx = bucketIdxFor(new Date(it.lastStageChangeAt));
    if (idx === -1) continue;
    buckets[idx].revenue += it.valueAmount ?? 0;
  }
  return buckets;
}

/* ===========================================================================
 * Urgent tasks — overdue + due-today, max 5
 * ========================================================================= */

function buildUrgentTasks(tasks: Task[]): DashboardUrgentTask[] {
  const todayIso = todayIsoDate();
  const out: DashboardUrgentTask[] = [];
  for (const t of tasks) {
    if (t.status === "הושלם" || t.status === "בוטל") continue;
    if (!t.dueDate) continue;
    const date = t.dueDate.slice(0, 10);
    const overdue = date < todayIso;
    const dueToday = date === todayIso;
    if (!overdue && !dueToday) continue;
    out.push({
      id: t.id,
      title: t.title,
      description: t.description,
      dueDate: t.dueDate,
      priority: t.priority,
      assignee: t.assignee,
      linkedEntity: t.linkedEntity,
      overdue,
    });
  }
  out.sort((a, b) => {
    if (a.overdue && !b.overdue) return -1;
    if (!a.overdue && b.overdue) return 1;
    return (a.dueDate ?? "").localeCompare(b.dueDate ?? "");
  });
  return out.slice(0, 5);
}

/* ===========================================================================
 * Upcoming meetings — next 7 days, max 5
 * ========================================================================= */

function buildUpcomingMeetings(
  events: CalendarEvent[],
  range: DashboardRange,
): DashboardUpcomingMeeting[] {
  // Two modes:
  //   - Range INCLUDES today  → show "next 7 days from now" (the
  //     classic "what's coming up" widget).
  //   - Range is fully in the past or future → show events INSIDE
  //     the range. Useful for "what meetings did we have last
  //     quarter" retrospectives.
  const now = Date.now();
  const rangeStart = isoToTimestamp(range.start, "start");
  const rangeEnd = isoToTimestamp(range.end, "end");
  const rangeIncludesNow = rangeStart <= now && now <= rangeEnd;
  const windowStart = rangeIncludesNow ? now : rangeStart;
  const windowEnd = rangeIncludesNow
    ? Math.min(rangeEnd, now + 7 * 24 * 60 * 60 * 1000)
    : rangeEnd;
  return events
    .filter((e) => {
      const t = new Date(e.startsAt).getTime();
      return t >= windowStart && t <= windowEnd;
    })
    .sort(
      (a, b) =>
        new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime(),
    )
    .slice(0, 5)
    .map((e) => ({
      id: e.id,
      title: e.title || "ללא כותרת",
      startsAt: e.startsAt,
      endsAt: e.endsAt,
      allDay: e.allDay,
      location: e.location || "",
      meetLink: e.meetLink,
      participants: e.participants ?? [],
      linkedEntity: e.linkedEntity || "",
    }));
}

/* ===========================================================================
 * Active pipeline items — top 5 by value
 * ========================================================================= */

function buildActivePipelineItems(
  items: PipelineItem[],
  pipelines: Pipeline[],
): DashboardActivePipelineItem[] {
  const pipelinesById = new Map(pipelines.map((p) => [p.id, p]));
  return items
    .filter((it) => {
      const p = pipelinesById.get(it.pipelineId);
      if (!p) return true;
      const stage = p.stages.find((s) => s.key === it.stageKey);
      if (!stage) return true;
      const cat = stageLifecycleCategory(stage);
      return cat !== "success" && cat !== "failure";
    })
    .sort((a, b) => (b.valueAmount ?? 0) - (a.valueAmount ?? 0))
    .slice(0, 5)
    .map((it) => {
      const p = pipelinesById.get(it.pipelineId);
      const stage = p?.stages.find((s) => s.key === it.stageKey);
      return {
        id: it.id,
        title: it.title,
        statusLabel: stage?.label ?? it.stageKey,
        valueAmount: it.valueAmount,
        assignee: it.assignee,
        contactName: it.contactName,
      };
    });
}

/* ===========================================================================
 * AI Insights — heuristic stub
 * Real ML lives elsewhere; we surface a small set of rule-driven
 * insights so the widget feels alive on day 1.
 * ========================================================================= */

function buildAiInsights(
  items: PipelineItem[],
  tasks: Task[],
  pipelines: Pipeline[],
  range: DashboardRange,
): DashboardAiInsight[] {
  const pipelinesById = new Map(pipelines.map((p) => [p.id, p]));
  const insights: DashboardAiInsight[] = [];
  const todayIso = todayIsoDate();
  const rangeStart = isoToTimestamp(range.start, "start");
  const rangeEnd = isoToTimestamp(range.end, "end");

  /* --- 1. Active pipeline value with no follow-up --- */
  const noFollowupActive = items.filter((it) => {
    const p = pipelinesById.get(it.pipelineId);
    if (!p) return false;
    const stage = p.stages.find((s) => s.key === it.stageKey);
    if (!stage) return false;
    return (
      stageLifecycleCategory(stage) === "in_progress" && !it.followUpAt
    );
  });
  if (noFollowupActive.length > 0) {
    const total = noFollowupActive.reduce(
      (sum, it) => sum + (it.valueAmount ?? 0),
      0,
    );
    insights.push({
      id: "insight-no-followup",
      tone: "warning",
      title: `${noFollowupActive.length} עסקאות פעילות ללא תאריך פולו-אפ`,
      body:
        total > 0
          ? `שווי כולל ₪${formatNumber(total)}. כדאי לקבוע תאריך פולו-אפ כדי לא לאבד את הפרויקט.`
          : "כדאי לקבוע תאריך פולו-אפ כדי לא לאבד את הפרויקט.",
    });
  }

  /* --- 2. Overdue tasks --- */
  const overdueTasks = tasks.filter(
    (t) =>
      t.status !== "הושלם" &&
      t.status !== "בוטל" &&
      t.dueDate &&
      t.dueDate.slice(0, 10) < todayIso,
  );
  if (overdueTasks.length > 0) {
    insights.push({
      id: "insight-overdue-tasks",
      tone: "warning",
      title: `${overdueTasks.length} משימות באיחור`,
      body: "מומלץ לעדכן מצב, לדחות תאריך, או להשלים את המשימות.",
    });
  }

  /* --- 3. Top lead source within the range --- */
  const sourceCounts = new Map<string, number>();
  for (const it of items) {
    if (!it.createdAt) continue;
    const ts = new Date(it.createdAt).getTime();
    if (ts < rangeStart || ts > rangeEnd) continue;
    const src = (it.source || "").trim() || "אורגני";
    sourceCounts.set(src, (sourceCounts.get(src) ?? 0) + 1);
  }
  const sourceRanking = [...sourceCounts.entries()].sort(
    (a, b) => b[1] - a[1],
  );
  const topSource = sourceRanking[0];
  if (topSource && topSource[1] >= 3) {
    insights.push({
      id: "insight-top-source",
      tone: "opportunity",
      title: `${topSource[0]} הוא מקור הלידים החזק בתקופה`,
      body: `${topSource[1]} לידים חדשים בטווח הנבחר. כדאי להמשיך להשקיע בערוץ.`,
    });
  }

  /* --- 4. Stagnant pipeline items (no activity > 30 days) --- */
  const stagnationCutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const stagnant = items.filter((it) => {
    const p = pipelinesById.get(it.pipelineId);
    if (!p) return false;
    const stage = p.stages.find((s) => s.key === it.stageKey);
    if (!stage) return false;
    if (stageLifecycleCategory(stage) !== "in_progress") return false;
    const ref = it.lastStageChangeAt ?? it.createdAt;
    if (!ref) return false;
    return new Date(ref).getTime() < stagnationCutoff;
  });
  if (stagnant.length > 0) {
    const total = stagnant.reduce(
      (sum, it) => sum + (it.valueAmount ?? 0),
      0,
    );
    insights.push({
      id: "insight-stagnant",
      tone: "warning",
      title: `${stagnant.length} עסקאות תקועות מעל 30 ימים`,
      body:
        total > 0
          ? `שווי כולל ₪${formatNumber(total)}. כדאי להניע את הפרויקט או לסגור את העסקה.`
          : "כדאי להניע את הפרויקט או לסגור את העסקה.",
    });
  }

  /* --- 5. Win-rate improvement vs previous period --- */
  const rangeMs = rangeEnd - rangeStart;
  const prevStart = rangeStart - rangeMs;
  const prevEnd = rangeStart;
  const closingsIn = (start: number, end: number) => {
    let won = 0;
    let lost = 0;
    for (const it of items) {
      if (!it.lastStageChangeAt) continue;
      const ts = new Date(it.lastStageChangeAt).getTime();
      if (ts < start || ts > end) continue;
      const p = pipelinesById.get(it.pipelineId);
      if (!p) continue;
      const stage = p.stages.find((s) => s.key === it.stageKey);
      if (!stage) continue;
      const cat = stageLifecycleCategory(stage);
      if (cat === "success") won++;
      else if (cat === "failure") lost++;
    }
    return { won, lost };
  };
  const cur = closingsIn(rangeStart, rangeEnd);
  const prev = closingsIn(prevStart, prevEnd);
  const curRate = cur.won + cur.lost > 0 ? cur.won / (cur.won + cur.lost) : null;
  const prevRate =
    prev.won + prev.lost > 0 ? prev.won / (prev.won + prev.lost) : null;
  if (curRate != null && prevRate != null && curRate - prevRate >= 0.1) {
    insights.push({
      id: "insight-win-rate-up",
      tone: "opportunity",
      title: `יחס ההמרה השתפר ב-${Math.round((curRate - prevRate) * 100)}%`,
      body: `התקופה הקודמת ${Math.round(prevRate * 100)}% → התקופה הנוכחית ${Math.round(curRate * 100)}%. המשך לעקוב כדי לבסס את המגמה.`,
    });
  } else if (
    curRate != null &&
    prevRate != null &&
    prevRate - curRate >= 0.1
  ) {
    insights.push({
      id: "insight-win-rate-down",
      tone: "warning",
      title: `יחס ההמרה ירד ב-${Math.round((prevRate - curRate) * 100)}%`,
      body: `התקופה הקודמת ${Math.round(prevRate * 100)}% → התקופה הנוכחית ${Math.round(curRate * 100)}%. כדאי לבחון תהליכי מכירה.`,
    });
  }

  /* --- 6. Unassigned high-value pipeline --- */
  const unassignedHighValue = items.filter((it) => {
    if (it.assignee.trim()) return false;
    if ((it.valueAmount ?? 0) < 5000) return false;
    const p = pipelinesById.get(it.pipelineId);
    if (!p) return true;
    const stage = p.stages.find((s) => s.key === it.stageKey);
    if (!stage) return true;
    const cat = stageLifecycleCategory(stage);
    return cat !== "success" && cat !== "failure";
  });
  if (unassignedHighValue.length > 0) {
    const total = unassignedHighValue.reduce(
      (sum, it) => sum + (it.valueAmount ?? 0),
      0,
    );
    insights.push({
      id: "insight-unassigned-value",
      tone: "warning",
      title: `${unassignedHighValue.length} עסקאות בשווי גבוה ללא מטפל`,
      body: `שווי כולל ₪${formatNumber(total)}. שייכו אחראי כדי לוודא טיפול.`,
    });
  }

  /* --- 7. Tasks completed celebrating streak (opportunity) --- */
  const completedThisWeekCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const completedThisWeek = tasks.filter(
    (t) =>
      t.status === "הושלם" &&
      t.dueDate &&
      new Date(t.dueDate).getTime() >= completedThisWeekCutoff,
  );
  if (completedThisWeek.length >= 5) {
    insights.push({
      id: "insight-task-momentum",
      tone: "opportunity",
      title: `${completedThisWeek.length} משימות הושלמו השבוע — מומנטום מצוין`,
      body: "הצוות בתנועה. ניצול ההזדמנות לתכנן את האתגרים הבאים.",
    });
  }

  /* --- 8. Long sales cycle (avg time from creation to close) --- */
  const closedRecently = items.filter((it) => {
    if (!it.lastStageChangeAt || !it.createdAt) return false;
    const p = pipelinesById.get(it.pipelineId);
    if (!p) return false;
    const stage = p.stages.find((s) => s.key === it.stageKey);
    if (!stage) return false;
    if (stageLifecycleCategory(stage) !== "success") return false;
    const ts = new Date(it.lastStageChangeAt).getTime();
    return ts >= rangeStart && ts <= rangeEnd;
  });
  if (closedRecently.length >= 3) {
    const avgDays =
      closedRecently.reduce((sum, it) => {
        const created = new Date(it.createdAt!).getTime();
        const closed = new Date(it.lastStageChangeAt!).getTime();
        return sum + Math.max(0, (closed - created) / (24 * 60 * 60 * 1000));
      }, 0) / closedRecently.length;
    if (avgDays > 60) {
      insights.push({
        id: "insight-long-cycle",
        tone: "info",
        title: `מחזור מכירה ממוצע: ${Math.round(avgDays)} ימים`,
        body: "מחזורים ארוכים מעידים על עסקאות מורכבות — שקלו להוסיף שלבי ביניים או תזכורות אוטומטיות.",
      });
    } else if (avgDays < 14) {
      insights.push({
        id: "insight-short-cycle",
        tone: "opportunity",
        title: `מחזור מכירה מהיר: ${Math.round(avgDays)} ימים בממוצע`,
        body: "תהליך המכירה יעיל. שמרו על הקצב והכפילו את הערוץ המוביל.",
      });
    }
  }

  /* --- Fallback if nothing actionable --- */
  if (insights.length === 0) {
    insights.push({
      id: "insight-empty",
      tone: "info",
      title: "אין תובנות חדשות כרגע",
      body: "המערכת אוספת נתונים. ככל שיהיו יותר עסקאות ומשימות, תובנות יופיעו כאן אוטומטית.",
    });
  }

  // Cap at 5 — too many cards turns the widget into noise.
  return insights.slice(0, 5).map((ins) => ({ ...ins, source: "heuristic" as const }));
}

/* ===========================================================================
 * Insight metrics — compact, pre-aggregated summary for the LLM.
 * Fetches the same underlying data as the snapshot and reduces it to a
 * small set of numbers. Returned alongside the deterministic heuristic
 * insights so the caller always has a fallback if the model is
 * unavailable.
 * ========================================================================= */

export async function getDashboardInsightsData(
  range?: DashboardRange,
): Promise<{
  metrics: DashboardInsightMetrics;
  heuristic: DashboardAiInsight[];
}> {
  if (!(await crmReadAllowed())) {
    const effectiveRange = range ?? defaultDashboardRange();
    return {
      metrics: buildInsightMetrics([], [], [], [], effectiveRange),
      heuristic: [],
    };
  }
  const effectiveRange = range ?? defaultDashboardRange();
  const [pipelinesRes, itemsRes, tasksRes, eventsRes] = await Promise.allSettled([
    safelyListPipelines(),
    safelyListPipelineItems(),
    safelyListTasks(),
    safelyListCalendarEvents(),
  ]);
  const pipelines = pipelinesRes.status === "fulfilled" ? pipelinesRes.value : [];
  const items = itemsRes.status === "fulfilled" ? itemsRes.value : [];
  const tasks = tasksRes.status === "fulfilled" ? tasksRes.value : [];
  const events = eventsRes.status === "fulfilled" ? eventsRes.value : [];

  return {
    metrics: buildInsightMetrics(items, tasks, pipelines, events, effectiveRange),
    heuristic: buildAiInsights(items, tasks, pipelines, effectiveRange),
  };
}

function buildInsightMetrics(
  items: PipelineItem[],
  tasks: Task[],
  pipelines: Pipeline[],
  events: CalendarEvent[],
  range: DashboardRange,
): DashboardInsightMetrics {
  const pipelinesById = new Map(pipelines.map((p) => [p.id, p]));
  const rangeStart = isoToTimestamp(range.start, "start");
  const rangeEnd = isoToTimestamp(range.end, "end");
  const rangeMs = rangeEnd - rangeStart;
  const prevStart = rangeStart - rangeMs;
  const prevEnd = rangeStart;
  const todayIso = todayIsoDate();
  const now = Date.now();

  const catOf = (it: PipelineItem) => {
    const p = pipelinesById.get(it.pipelineId);
    if (!p) return null;
    const stage = p.stages.find((s) => s.key === it.stageKey);
    if (!stage) return null;
    return stageLifecycleCategory(stage);
  };
  const isActive = (it: PipelineItem) => {
    const cat = catOf(it);
    return cat !== "success" && cat !== "failure";
  };

  const activeItems = items.filter(isActive);
  const openDeals = activeItems.length;
  const activeValue = activeItems.reduce((s, it) => s + (it.valueAmount ?? 0), 0);

  const closingsIn = (start: number, end: number) => {
    let won = 0;
    let lost = 0;
    let revenue = 0;
    for (const it of items) {
      if (!it.lastStageChangeAt) continue;
      const ts = new Date(it.lastStageChangeAt).getTime();
      if (ts < start || ts > end) continue;
      const cat = catOf(it);
      if (cat === "success") {
        won++;
        revenue += it.valueAmount ?? 0;
      } else if (cat === "failure") {
        lost++;
      }
    }
    return { won, lost, revenue };
  };
  const cur = closingsIn(rangeStart, rangeEnd);
  const prev = closingsIn(prevStart, prevEnd);
  const conversionPct =
    cur.won + cur.lost > 0 ? (cur.won / (cur.won + cur.lost)) * 100 : null;
  const prevConversionPct =
    prev.won + prev.lost > 0 ? (prev.won / (prev.won + prev.lost)) * 100 : null;

  const overdueTasks = tasks.filter(
    (t) =>
      t.status !== "הושלם" &&
      t.status !== "בוטל" &&
      t.dueDate &&
      t.dueDate.slice(0, 10) < todayIso,
  ).length;
  const dueTodayTasks = tasks.filter(
    (t) =>
      t.status !== "הושלם" &&
      t.status !== "בוטל" &&
      t.dueDate &&
      t.dueDate.slice(0, 10) === todayIso,
  ).length;
  const completedThisWeekCutoff = now - 7 * 24 * 60 * 60 * 1000;
  const completedThisWeek = tasks.filter(
    (t) =>
      t.status === "הושלם" &&
      t.dueDate &&
      new Date(t.dueDate).getTime() >= completedThisWeekCutoff,
  ).length;

  const noFollowup = activeItems.filter(
    (it) => catOf(it) === "in_progress" && !it.followUpAt,
  );
  const stagnationCutoff = now - 30 * 24 * 60 * 60 * 1000;
  const stagnant = activeItems.filter((it) => {
    if (catOf(it) !== "in_progress") return false;
    const ref = it.lastStageChangeAt ?? it.createdAt;
    return ref ? new Date(ref).getTime() < stagnationCutoff : false;
  });
  const unassignedHighValue = activeItems.filter(
    (it) => !it.assignee.trim() && (it.valueAmount ?? 0) >= 5000,
  );

  const closedInRange = items.filter((it) => {
    if (!it.lastStageChangeAt || !it.createdAt) return false;
    if (catOf(it) !== "success") return false;
    const ts = new Date(it.lastStageChangeAt).getTime();
    return ts >= rangeStart && ts <= rangeEnd;
  });
  const avgSalesCycleDays =
    closedInRange.length > 0
      ? closedInRange.reduce((sum, it) => {
          const created = new Date(it.createdAt!).getTime();
          const closed = new Date(it.lastStageChangeAt!).getTime();
          return sum + Math.max(0, (closed - created) / (24 * 60 * 60 * 1000));
        }, 0) / closedInRange.length
      : null;

  const sum = (arr: PipelineItem[]) =>
    arr.reduce((s, it) => s + (it.valueAmount ?? 0), 0);

  // Google-synced events are excluded from this count on purpose. These
  // metrics are sent to a third-party model provider for the AI insights
  // panel, and Limited Use covers "raw, aggregated, or derived" Workspace
  // data — a count computed over Google rows is derived Workspace data.
  // The dashboard's own meetings list (buildUpcomingMeetings) is unaffected
  // and still shows everything.
  const upcomingMeetings = withoutGoogleData(events).filter((e) => {
    const t = new Date(e.startsAt).getTime();
    return t >= now && t <= now + 7 * 24 * 60 * 60 * 1000;
  }).length;

  return {
    range,
    openDeals,
    activeValue: Math.round(activeValue),
    wonCount: cur.won,
    lostCount: cur.lost,
    conversionPct: conversionPct == null ? null : Math.round(conversionPct * 10) / 10,
    prevConversionPct:
      prevConversionPct == null ? null : Math.round(prevConversionPct * 10) / 10,
    revenue: Math.round(cur.revenue),
    prevRevenue: Math.round(prev.revenue),
    overdueTasks,
    dueTodayTasks,
    completedThisWeek,
    noFollowupCount: noFollowup.length,
    noFollowupValue: Math.round(sum(noFollowup)),
    stagnantCount: stagnant.length,
    stagnantValue: Math.round(sum(stagnant)),
    unassignedHighValueCount: unassignedHighValue.length,
    unassignedHighValue: Math.round(sum(unassignedHighValue)),
    avgSalesCycleDays: avgSalesCycleDays == null ? null : Math.round(avgSalesCycleDays),
    topLeadSources: buildLeadSources(items, range).map((s) => ({
      source: s.source,
      count: s.count,
    })),
    monthlyRevenue: buildMonthlyRevenue(items, pipelines, range).map((m) => ({
      label: m.label,
      revenue: Math.round(m.revenue),
    })),
    upcomingMeetings,
  };
}

/* ===========================================================================
 * Helpers
 * ========================================================================= */

function formatNumber(n: number): string {
  return n.toLocaleString("he-IL", { maximumFractionDigits: 0 });
}

function todayIsoDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
