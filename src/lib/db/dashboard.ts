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
 *
 * Spec 8 §21 — the reads are bounded in SQL to what the widgets can use
 * (open deals + recent closings, urgent tasks, a meetings window, the
 * range's new contacts) instead of pulling every row the team ever made.
 * Each bounded read falls back to the old full read if PostgREST rejects
 * the filter, so a malformed filter can cost speed but never data.
 */

import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamId } from "@/lib/db/teams";
import { listCalendarEvents, rowToEvent } from "@/lib/db/calendars";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import {
  ITEM_SELECT,
  listPipelineItems,
  listPipelines,
  rowToItem,
} from "@/lib/db/pipelines";
import { listTasks, rowToTask } from "@/lib/db/tasks";
import { fetchAllRows, type CountedPage } from "@/lib/db/paged-read";
import { withoutGoogleOriginData } from "@/lib/ai/google-origin";
import {
  stageLifecycleCategory,
  type Pipeline,
  type PipelineItem,
  type PipelineStage,
} from "@/lib/db/pipeline-types";
import {
  LEAD_SOURCE_OTHER,
  LEAD_SOURCE_UNKNOWN,
  dashboardItemsOrFilter,
  groupLeadSources,
  isOpenStageType,
  type LeadSourceRow,
} from "@/lib/dashboard/aggregate";
import type { Task } from "@/lib/db/task-types";
import type { CalendarEvent } from "@/lib/db/calendar-types";
import {
  isMyContactRow,
  isMyEvent,
  isMyPipelineItem,
  isMyTask,
  normalizeSlice,
  tagRowOwner,
  type PersonalSlice,
} from "@/lib/dashboard/personal-slice";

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
  /** Spec 8 §21 — the LLM's input, computed with the snapshot so the AI
   *  widget can send it straight back instead of the server re-running every
   *  query. Null on an empty (gated) snapshot. */
  insightMetrics: DashboardInsightMetrics | null;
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

/** The snapshot a gated / signed-out caller gets — every widget empty. */
export function emptyDashboardSnapshot(range: DashboardRange): DashboardSnapshot {
  return {
    kpis: [],
    leadSources: [],
    monthlyRevenue: [],
    urgentTasks: [],
    upcomingMeetings: [],
    activePipelineItems: [],
    aiInsights: [],
    insightMetrics: null,
    range,
  };
}

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/* ===========================================================================
 * Public entry — one call that builds the whole snapshot.
 * ========================================================================= */

export async function getDashboardSnapshot(
  range?: DashboardRange,
): Promise<DashboardSnapshot> {
  const effectiveRange = range ?? defaultDashboardRange();
  if (!(await crmReadAllowed())) return emptyDashboardSnapshot(effectiveRange);

  const { pipelines, items, tasks, events, leadRows } =
    await loadDashboardData(effectiveRange);

  const leadSources = groupLeadSources(leadRows);
  const monthlyRevenue = buildMonthlyRevenue(items, pipelines, effectiveRange);

  return {
    kpis: buildKpis(items, pipelines, effectiveRange),
    leadSources,
    monthlyRevenue,
    urgentTasks: buildUrgentTasks(tasks),
    upcomingMeetings: buildUpcomingMeetings(events, effectiveRange),
    activePipelineItems: buildActivePipelineItems(items, pipelines),
    aiInsights: buildAiInsights(items, tasks, pipelines, leadSources, effectiveRange),
    insightMetrics: buildInsightMetrics(
      items,
      tasks,
      pipelines,
      // AI boundary: only meetings that did not come from Google (QA 29-09
      // §15 — Label meetings synced to Google still count).
      await withoutGoogleOriginData(events),
      leadSources,
      monthlyRevenue,
      effectiveRange,
    ),
    range: effectiveRange,
  };
}

type DashboardData = {
  pipelines: Pipeline[];
  items: PipelineItem[];
  tasks: Task[];
  events: CalendarEvent[];
  leadRows: LeadSourceRow[];
};

/** Every read the snapshot (and the insight metrics) is built from. */
async function loadDashboardData(range: DashboardRange): Promise<DashboardData> {
  // Parallelise the underlying fetches. Only the items read depends on
  // another result (it needs the pipelines' stage types for its filter), and
  // pipelines are one tiny query.
  const pipelinesP = safely(listPipelines, [] as Pipeline[]);
  const [pipelines, items, tasks, events, leadRows] = await Promise.all([
    pipelinesP,
    pipelinesP.then((p) =>
      safely(() => listDashboardPipelineItems(p, range), []),
    ),
    safely(listDashboardTasks, [] as Task[]),
    safely(() => listDashboardEvents(range), [] as CalendarEvent[]),
    safely(() => listLeadSourceRows(range), [] as LeadSourceRow[]),
  ]);
  return { pipelines, items, tasks, events, leadRows };
}

/* ===========================================================================
 * Bounded reads (Spec 8 §21)
 * ========================================================================= */

async function safely<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

/** ISO timestamp → PostgREST-quotable string; null for an unbounded edge. */
function isoAt(ts: number): string | null {
  return Number.isFinite(ts) ? new Date(ts).toISOString() : null;
}

/**
 * Earliest stage change any builder compares against: the previous period
 * (conversion / revenue trends) or the first month of the revenue chart,
 * whichever is older — plus a day of slack for timezone edges.
 */
function itemsChangedSince(range: DashboardRange): string | null {
  const start = isoToTimestamp(range.start, "start");
  const end = isoToTimestamp(range.end, "end");
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const prevStart = start - (end - start);
  const endDate = new Date(end);
  const firstBucket = new Date(
    endDate.getFullYear(),
    endDate.getMonth() - (monthlyBucketCount(range) - 1),
    1,
  ).getTime();
  return isoAt(Math.min(prevStart, firstBucket) - DAY_MS);
}

/** Open deals + anything whose stage moved inside the windows we chart. */
async function listDashboardPipelineItems(
  pipelines: Pipeline[],
  range: DashboardRange,
): Promise<PipelineItem[]> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const since = itemsChangedSince(range);
  const filter = since
    ? dashboardItemsOrFilter(
        pipelines.map((p) => p.stages),
        since,
      )
    : null;
  if (!filter) return listPipelineItems();

  // Spec 8 §21 — range-paged like the full list (PostgREST caps a response
  // at 1,000 rows); `id` makes the order total so paging can't skip a row.
  const supabase = await createClient();
  type Row = Parameters<typeof rowToItem>[0];
  const { rows, error } = await fetchAllRows<Row>(
    (from, to, withCount) =>
      supabase
        .from("pipeline_items")
        .select(ITEM_SELECT, withCount ? { count: "exact" } : undefined)
        .eq("team_id", teamId)
        .or(filter)
        .order("position", { ascending: true })
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<CountedPage<Row>>,
  );
  if (error) return listPipelineItems();
  return rows.map(rowToItem);
}

const TASK_DONE = "הושלם";
const TASK_CANCELLED = "בוטל";

/**
 * Only the tasks a widget or insight reads: open tasks due by today
 * (overdue + due today) and tasks completed with a due date in the last
 * week. `due_date` is text ("YYYY-MM-DD[THH:MM]"), so a date-prefix
 * comparison matches the JS `slice(0, 10)` checks exactly.
 */
async function listDashboardTasks(): Promise<Task[]> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const now = new Date();
  const tomorrow = toIsoDate(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1),
  );
  const weekAgo = toIsoDate(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - 8),
  );
  const supabase = await createClient();
  const taskWindow =
    `and(status.not.in.("${TASK_DONE}","${TASK_CANCELLED}"),due_date.lt."${tomorrow}"),` +
    `and(status.eq."${TASK_DONE}",due_date.gte."${weekAgo}")`;
  // Spec 8 §21 — range-paged (a team with a big overdue backlog can pass the
  // 1,000-row cap); `id` breaks created_at ties for stable paging.
  type Row = Parameters<typeof rowToTask>[0];
  const { rows, error } = await fetchAllRows<Row>(
    (from, to, withCount) =>
      supabase
        .from("tasks")
        .select("*", withCount ? { count: "exact" } : undefined)
        .eq("team_id", teamId)
        .or(taskWindow)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to) as unknown as PromiseLike<CountedPage<Row>>,
  );
  if (error) return listTasks();
  // Personal AI insights need the creator (`user_id`), which the mapped Task
  // drops — tagged under a Symbol so nothing else sees it.
  return rows.map((r) =>
    tagRowOwner(rowToTask(r), (r as { user_id?: string | null }).user_id),
  );
}

/** The meetings window (see buildUpcomingMeetings) ∪ the next 7 days the
 *  insight metrics count. */
async function listDashboardEvents(
  range: DashboardRange,
): Promise<CalendarEvent[]> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const window = upcomingWindow(range);
  const now = Date.now();
  const w1 = [isoAt(window.start), isoAt(window.end)];
  const w2 = [isoAt(now), isoAt(now + WEEK_MS)];
  if (w1.some((v) => !v) || w2.some((v) => !v)) return listCalendarEvents();

  const within = ([a, b]: (string | null)[]) =>
    `and(starts_at.gte."${a}",starts_at.lte."${b}")`;
  const supabase = await createClient();
  // `*` rather than an explicit list: older databases lack some of the
  // optional event columns, and rowToEvent already defaults every one.
  // Spec 8 §21 — range-paged, `id` as the tie-breaker (see listCalendarEvents).
  type Row = Parameters<typeof rowToEvent>[0];
  const { rows, error } = await fetchAllRows<Row>(
    (from, to, withCount) =>
      supabase
        .from("calendar_events")
        .select("*", withCount ? { count: "exact" } : undefined)
        .eq("team_id", teamId)
        .or(`${within(w1)},${within(w2)}`)
        .order("starts_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<CountedPage<Row>>,
  );
  if (error) return listCalendarEvents();
  return rows.map((r) =>
    tagRowOwner(rowToEvent(r), (r as { user_id?: string | null }).user_id),
  );
}

/**
 * Spec 8 §5.2 — contacts created in the range, reduced to the attribution
 * fields the lead-source grouping reads.
 *
 * Contacts, not pipeline items: the landing-page webhook only ever creates a
 * contact, so counting items left the chart empty for every webhook team.
 * Paged because PostgREST caps a single response (an import can land
 * thousands of contacts in one month).
 */
async function listLeadSourceRows(
  range: DashboardRange,
): Promise<LeadSourceRow[]> {
  const teamId = await getCurrentTeamId();
  if (!teamId) return [];
  const from = isoAt(isoToTimestamp(range.start, "start"));
  const to = isoAt(isoToTimestamp(range.end, "end"));
  const supabase = await createClient();

  const PAGE = 1000;
  const MAX_PAGES = 20;
  const out: LeadSourceRow[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    let q = supabase
      .from("contacts")
      .select(
        "type, platform:utm->>platform, source:utm->>source, medium:utm->>medium, user_id",
      )
      .eq("team_id", teamId);
    if (from) q = q.gte("created_at", from);
    if (to) q = q.lte("created_at", to);
    const { data, error } = await q
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1);
    if (error || !data) break;
    out.push(...(data as unknown as LeadSourceRow[]));
    if (data.length < PAGE) break;
  }
  return out;
}

/* ===========================================================================
 * Single-row reads for the in-place drawers (Spec 8 §21 — a row click used
 * to pull every task + every contact, or every event, to open one record).
 * ========================================================================= */

export async function getDashboardTask(id: string): Promise<Task | null> {
  if (!(await crmReadAllowed())) return null;
  const teamId = await getCurrentTeamId();
  if (!teamId) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("tasks")
    .select("*")
    .eq("team_id", teamId)
    .eq("id", id)
    .maybeSingle();
  return data ? rowToTask(data as Parameters<typeof rowToTask>[0]) : null;
}

export async function getDashboardCalendarEvent(
  id: string,
): Promise<CalendarEvent | null> {
  if (!(await crmReadAllowed())) return null;
  const teamId = await getCurrentTeamId();
  if (!teamId) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("calendar_events")
    .select("*")
    .eq("team_id", teamId)
    .eq("id", id)
    .maybeSingle();
  return data ? rowToEvent(data as Parameters<typeof rowToEvent>[0]) : null;
}

/* ===========================================================================
 * Stage helpers
 * ========================================================================= */

type PipelineIndex = Map<string, Pipeline>;

function indexPipelines(pipelines: Pipeline[]): PipelineIndex {
  return new Map(pipelines.map((p) => [p.id, p]));
}

function stageFor(idx: PipelineIndex, it: PipelineItem): PipelineStage | null {
  const p = idx.get(it.pipelineId);
  if (!p) return null;
  return p.stages.find((s) => s.key === it.stageKey) ?? null;
}

/** Open = not in a closing stage. An item whose pipeline / stage can't be
 *  resolved stays open, as it always has for the KPI + active list. */
function isOpenItem(idx: PipelineIndex, it: PipelineItem): boolean {
  const stage = stageFor(idx, it);
  return stage ? isOpenStageType(stage.type) : true;
}

/** Open AND in a stage we can see — the stricter test the follow-up /
 *  stagnation insights have always applied (they used to read
 *  `in_progress` only; Spec 8 §10 folds every non-closed type into open). */
function isOpenKnownStage(idx: PipelineIndex, it: PipelineItem): boolean {
  const stage = stageFor(idx, it);
  return !!stage && isOpenStageType(stage.type);
}

/** Won / lost outcome for revenue + conversion. Unchanged by §10. */
function outcomeOf(
  idx: PipelineIndex,
  it: PipelineItem,
): "success" | "failure" | null {
  const stage = stageFor(idx, it);
  if (!stage) return null;
  const cat = stageLifecycleCategory(stage);
  return cat === "success" || cat === "failure" ? cat : null;
}

/* ===========================================================================
 * KPIs
 * ========================================================================= */

function buildKpis(
  items: PipelineItem[],
  pipelines: Pipeline[],
  range: DashboardRange,
): DashboardKpi[] {
  const idx = indexPipelines(pipelines);

  // Open = not in a closing stage. KPI is a "snapshot now" count, NOT a
  // range-filtered count — "open pipeline" only makes sense as the current
  // state, not a historical view.
  const openCount = items.filter((it) => isOpenItem(idx, it)).length;

  // Conversion = closed_won / (closed_won + closed_lost) — restricted
  // to closings that happened INSIDE the range, so the metric reflects
  // the period the user is looking at.
  const rangeStart = isoToTimestamp(range.start, "start");
  const rangeEnd = isoToTimestamp(range.end, "end");
  let wonCount = 0;
  let lostCount = 0;
  for (const it of items) {
    const outcome = outcomeOf(idx, it);
    if (!outcome) continue;
    if (!it.lastStageChangeAt) continue;
    const ts = new Date(it.lastStageChangeAt).getTime();
    if (ts < rangeStart || ts > rangeEnd) continue;
    if (outcome === "success") wonCount++;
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
    const outcome = outcomeOf(idx, it);
    if (outcome === "success") {
      prevWon++;
      prevRevenue += it.valueAmount ?? 0;
    } else if (outcome === "failure") {
      prevLost++;
    }
  }

  // Revenue: sum of value on success-stage items closed INSIDE the range.
  const rangeRevenue = items
    .filter((it) => {
      if (outcomeOf(idx, it) !== "success") return false;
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

/** 6 by default, expanding up to 12 when the range spans more than 6
 *  months (so a yearly view still shows the full curve). */
function monthlyBucketCount(range: DashboardRange): number {
  const endDate = new Date(isoToTimestamp(range.end, "end"));
  const startDate = new Date(isoToTimestamp(range.start, "start"));
  const monthsSpan =
    (endDate.getFullYear() - startDate.getFullYear()) * 12 +
    (endDate.getMonth() - startDate.getMonth()) +
    1;
  return Number.isFinite(monthsSpan) ? Math.min(12, Math.max(6, monthsSpan)) : 6;
}

function buildMonthlyRevenue(
  items: PipelineItem[],
  pipelines: Pipeline[],
  range: DashboardRange,
): MonthlyRevenuePoint[] {
  // The chart anchors on the RANGE END and walks back N months.
  const idx = indexPipelines(pipelines);
  const endDate = new Date(isoToTimestamp(range.end, "end"));
  const bucketCount = monthlyBucketCount(range);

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
    if (outcomeOf(idx, it) !== "success") continue;
    if (!it.lastStageChangeAt) continue;
    const bucket = bucketIdxFor(new Date(it.lastStageChangeAt));
    if (bucket === -1) continue;
    buckets[bucket].revenue += it.valueAmount ?? 0;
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
    if (t.status === TASK_DONE || t.status === TASK_CANCELLED) continue;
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

/**
 * Two modes:
 *   - Range INCLUDES today  → "next 7 days from now" (the classic
 *     "what's coming up" widget).
 *   - Range is fully in the past or future → events INSIDE the range.
 *     Useful for "what meetings did we have last quarter" retrospectives.
 */
function upcomingWindow(range: DashboardRange): { start: number; end: number } {
  const now = Date.now();
  const rangeStart = isoToTimestamp(range.start, "start");
  const rangeEnd = isoToTimestamp(range.end, "end");
  const rangeIncludesNow = rangeStart <= now && now <= rangeEnd;
  return {
    start: rangeIncludesNow ? now : rangeStart,
    end: rangeIncludesNow ? Math.min(rangeEnd, now + WEEK_MS) : rangeEnd,
  };
}

function buildUpcomingMeetings(
  events: CalendarEvent[],
  range: DashboardRange,
): DashboardUpcomingMeeting[] {
  const window = upcomingWindow(range);
  return events
    .filter((e) => {
      const t = new Date(e.startsAt).getTime();
      return t >= window.start && t <= window.end;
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
  const idx = indexPipelines(pipelines);
  return items
    .filter((it) => isOpenItem(idx, it))
    .sort((a, b) => (b.valueAmount ?? 0) - (a.valueAmount ?? 0))
    .slice(0, 5)
    .map((it) => {
      const stage = stageFor(idx, it);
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
  leadSources: LeadSourceSlice[],
  range: DashboardRange,
): DashboardAiInsight[] {
  const idx = indexPipelines(pipelines);
  const insights: DashboardAiInsight[] = [];
  const todayIso = todayIsoDate();
  const rangeStart = isoToTimestamp(range.start, "start");
  const rangeEnd = isoToTimestamp(range.end, "end");

  /* --- 1. Open pipeline value with no follow-up --- */
  const noFollowupActive = items.filter(
    (it) => isOpenKnownStage(idx, it) && !it.followUpAt,
  );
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
      t.status !== TASK_DONE &&
      t.status !== TASK_CANCELLED &&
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
  // Same grouping the donut shows, so the insight and the chart agree. The
  // overflow / unattributed buckets aren't a channel you can invest in.
  const topSource = leadSources.find(
    (s) => s.source !== LEAD_SOURCE_OTHER && s.source !== LEAD_SOURCE_UNKNOWN,
  );
  if (topSource && topSource === leadSources[0] && topSource.count >= 3) {
    insights.push({
      id: "insight-top-source",
      tone: "opportunity",
      title: `${topSource.source} הוא מקור הלידים החזק בתקופה`,
      body: `${topSource.count} לידים חדשים בטווח הנבחר. כדאי להמשיך להשקיע בערוץ.`,
    });
  }

  /* --- 4. Stagnant open deals (no activity > 30 days) --- */
  const stagnationCutoff = Date.now() - 30 * DAY_MS;
  const stagnant = items.filter((it) => {
    if (!isOpenKnownStage(idx, it)) return false;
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
      const outcome = outcomeOf(idx, it);
      if (outcome === "success") won++;
      else if (outcome === "failure") lost++;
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
    return isOpenItem(idx, it);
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
  const completedThisWeekCutoff = Date.now() - WEEK_MS;
  const completedThisWeek = tasks.filter(
    (t) =>
      t.status === TASK_DONE &&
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
    if (outcomeOf(idx, it) !== "success") return false;
    const ts = new Date(it.lastStageChangeAt).getTime();
    return ts >= rangeStart && ts <= rangeEnd;
  });
  if (closedRecently.length >= 3) {
    const avgDays =
      closedRecently.reduce((sum, it) => {
        const created = new Date(it.createdAt!).getTime();
        const closed = new Date(it.lastStageChangeAt!).getTime();
        return sum + Math.max(0, (closed - created) / DAY_MS);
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
 * Built with the snapshot (Spec 8 §21) and shipped to the client, which
 * hands it back to the insights action instead of making the server run
 * the same queries a second time.
 * ========================================================================= */

/**
 * Metrics + heuristic fallback for a range, computed from scratch. Only
 * used when the client has no snapshot metrics to send (older client
 * bundle, empty snapshot).
 */
export async function getDashboardInsightsData(
  range?: DashboardRange,
): Promise<{
  metrics: DashboardInsightMetrics;
  heuristic: DashboardAiInsight[];
}> {
  const effectiveRange = range ?? defaultDashboardRange();
  const snapshot = await getDashboardSnapshot(effectiveRange);
  return {
    metrics:
      snapshot.insightMetrics ??
      buildInsightMetrics([], [], [], [], [], [], effectiveRange),
    heuristic: snapshot.aiInsights,
  };
}

/**
 * Personal AI insights — the same metrics + heuristic set, computed over only
 * the viewer's slice of the team's data (see lib/dashboard/personal-slice for
 * the per-table mapping). Same reads as the snapshot; filtered in memory.
 */
export async function getPersonalDashboardInsightsData(
  range: DashboardRange,
  slice: PersonalSlice,
): Promise<{
  metrics: DashboardInsightMetrics;
  heuristic: DashboardAiInsight[];
}> {
  const empty = {
    metrics: buildInsightMetrics([], [], [], [], [], [], range),
    heuristic: [] as DashboardAiInsight[],
  };
  if (!(await crmReadAllowed())) return empty;
  const s = normalizeSlice(slice);
  const data = await loadDashboardData(range);
  const items = data.items.filter((it) => isMyPipelineItem(it, s));
  const tasks = data.tasks.filter((t) => isMyTask(t, s));
  const events = data.events.filter((e) => isMyEvent(e, s));
  const leadRows = data.leadRows.filter((r) =>
    isMyContactRow(r as { user_id?: string | null }, s),
  );
  const leadSources = groupLeadSources(leadRows);
  const monthlyRevenue = buildMonthlyRevenue(items, data.pipelines, range);
  return {
    metrics: buildInsightMetrics(
      items,
      tasks,
      data.pipelines,
      await withoutGoogleOriginData(events),
      leadSources,
      monthlyRevenue,
      range,
    ),
    heuristic: buildAiInsights(items, tasks, data.pipelines, leadSources, range),
  };
}

function buildInsightMetrics(
  items: PipelineItem[],
  tasks: Task[],
  pipelines: Pipeline[],
  events: CalendarEvent[],
  leadSources: LeadSourceSlice[],
  monthlyRevenue: MonthlyRevenuePoint[],
  range: DashboardRange,
): DashboardInsightMetrics {
  const idx = indexPipelines(pipelines);
  const rangeStart = isoToTimestamp(range.start, "start");
  const rangeEnd = isoToTimestamp(range.end, "end");
  const rangeMs = rangeEnd - rangeStart;
  const prevStart = rangeStart - rangeMs;
  const prevEnd = rangeStart;
  const todayIso = todayIsoDate();
  const now = Date.now();

  const activeItems = items.filter((it) => isOpenItem(idx, it));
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
      const outcome = outcomeOf(idx, it);
      if (outcome === "success") {
        won++;
        revenue += it.valueAmount ?? 0;
      } else if (outcome === "failure") {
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
      t.status !== TASK_DONE &&
      t.status !== TASK_CANCELLED &&
      t.dueDate &&
      t.dueDate.slice(0, 10) < todayIso,
  ).length;
  const dueTodayTasks = tasks.filter(
    (t) =>
      t.status !== TASK_DONE &&
      t.status !== TASK_CANCELLED &&
      t.dueDate &&
      t.dueDate.slice(0, 10) === todayIso,
  ).length;
  const completedThisWeekCutoff = now - WEEK_MS;
  const completedThisWeek = tasks.filter(
    (t) =>
      t.status === TASK_DONE &&
      t.dueDate &&
      new Date(t.dueDate).getTime() >= completedThisWeekCutoff,
  ).length;

  const noFollowup = activeItems.filter(
    (it) => isOpenKnownStage(idx, it) && !it.followUpAt,
  );
  const stagnationCutoff = now - 30 * DAY_MS;
  const stagnant = activeItems.filter((it) => {
    if (!isOpenKnownStage(idx, it)) return false;
    const ref = it.lastStageChangeAt ?? it.createdAt;
    return ref ? new Date(ref).getTime() < stagnationCutoff : false;
  });
  const unassignedHighValue = activeItems.filter(
    (it) => !it.assignee.trim() && (it.valueAmount ?? 0) >= 5000,
  );

  const closedInRange = items.filter((it) => {
    if (!it.lastStageChangeAt || !it.createdAt) return false;
    if (outcomeOf(idx, it) !== "success") return false;
    const ts = new Date(it.lastStageChangeAt).getTime();
    return ts >= rangeStart && ts <= rangeEnd;
  });
  const avgSalesCycleDays =
    closedInRange.length > 0
      ? closedInRange.reduce((sum, it) => {
          const created = new Date(it.createdAt!).getTime();
          const closed = new Date(it.lastStageChangeAt!).getTime();
          return sum + Math.max(0, (closed - created) / DAY_MS);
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
  // `events` arrives already stripped of Google-origin rows (the caller runs
  // withoutGoogleOriginData — this function is synchronous).
  const upcomingMeetings = events.filter((e) => {
    const t = new Date(e.startsAt).getTime();
    return t >= now && t <= now + WEEK_MS;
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
    topLeadSources: leadSources.map((s) => ({
      source: s.source,
      count: s.count,
    })),
    monthlyRevenue: monthlyRevenue.map((m) => ({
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
