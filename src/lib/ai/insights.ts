/**
 * Spec 15 + 16 — LLM-generated dashboard insights.
 *
 * The dashboard computes a compact, pre-aggregated metrics summary
 * (`DashboardInsightMetrics`) and hands it here. We prompt the chat
 * model to turn those numbers into a small set of prioritised,
 * actionable Hebrew insights.
 *
 * Design notes:
 *  - We NEVER send raw CRM rows to the model — only aggregate numbers.
 *    That keeps token cost + data exposure minimal.
 *  - The model returns strict JSON (enforced via `response_format`),
 *    which we validate defensively before trusting it.
 *  - Callers pass a deterministic `fallback` (the heuristic insights).
 *    Any failure — no API key, network error, malformed JSON — returns
 *    that fallback so the widget is never empty.
 *
 * Server-only.
 */

import type {
  DashboardAiInsight,
  DashboardInsightMetrics,
} from "@/lib/db/dashboard";
import { getChatModel, getOpenAI, isOpenAiConfigured } from "@/lib/ai/openai-client";

const MAX_INSIGHTS = 5;

/**
 * Generate AI insights from pre-aggregated metrics. Returns the
 * `fallback` heuristic insights on any failure so the caller always
 * has something to render.
 */
export async function generateAiInsights(
  metrics: DashboardInsightMetrics,
  fallback: DashboardAiInsight[],
): Promise<DashboardAiInsight[]> {
  if (!isOpenAiConfigured()) return fallback;

  try {
    const openai = getOpenAI();
    const model = getChatModel();
    const completion = await openai.chat.completions.create({
      model,
      temperature: 0.4,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: buildUserPrompt(metrics) },
      ],
    });
    const raw = completion.choices[0]?.message?.content?.trim();
    if (!raw) return fallback;

    const parsed = JSON.parse(raw) as unknown;
    const insights = coerceInsights(parsed);
    // If the model returned nothing usable, keep the deterministic set.
    return insights.length > 0 ? insights : fallback;
  } catch {
    return fallback;
  }
}

const SYSTEM_PROMPT = `אתה Label.AI — אנליסט מכירות חכם בתוך מערכת CRM בעברית.
מקבלים נתונים מספריים מצטברים על ביצועי המכירות בתקופה. המשימה: להפיק תובנות עסקיות קצרות, חדות וניתנות לפעולה.

כללים:
- ענה אך ורק בעברית.
- החזר בין 3 ל-5 תובנות, ממויינות מהחשוב לפחות חשוב.
- כל תובנה חייבת להתבסס על הנתונים שסופקו בלבד. אל תמציא מספרים.
- כל תובנה מכילה: title (שורת פתיחה קצרה עם המספר הרלוונטי), body (משפט אחד עם המלצה קונקרטית לפעולה), tone.
- tone הוא אחד מ: "warning" (סיכון/בעיה שדורשת טיפול), "opportunity" (הזדמנות/מגמה חיובית), "info" (מידע ניטרלי).
- העדף תובנות שמצביעות על פעולה ברורה (למשל: לשייך אחראי, לקבוע פולו-אפ, להניע עסקאות תקועות).
- אם אין נתונים משמעותיים, החזר תובנה אחת ניטרלית בלבד.
- אל תשתמש באימוג'י.
- אל תזכיר שמות של קטגוריות סטטוס פנימיות (כמו "התחלה", "בתהליך", "בהמתנה", "הצלחה", "כישלון", "לא רלוונטי" או מונחים באנגלית כמו in_progress). דבר על עסקאות פתוחות, עסקאות שנסגרו בזכייה ועסקאות שנסגרו ללא זכייה.

החזר JSON תקין במבנה הבא בלבד:
{"insights":[{"title":"...","body":"...","tone":"warning|opportunity|info"}]}`;

function buildUserPrompt(m: DashboardInsightMetrics): string {
  const fmt = (n: number) => `₪${n.toLocaleString("he-IL")}`;
  const pct = (n: number | null) => (n == null ? "אין נתונים" : `${n}%`);
  const sources =
    m.topLeadSources.length > 0
      ? m.topLeadSources.map((s) => `${s.source} (${s.count})`).join(", ")
      : "אין";
  const revenueTrend = m.monthlyRevenue
    .map((r) => `${r.label}: ${fmt(r.revenue)}`)
    .join(" | ");

  return `נתוני התקופה (${m.range.start} עד ${m.range.end}):

עסקאות:
- עסקאות פתוחות: ${m.openDeals}, שווי כולל ${fmt(m.activeValue)}
- עסקאות שנסגרו בזכייה בתקופה: ${m.wonCount}, עסקאות שנסגרו ללא זכייה: ${m.lostCount}
- יחס המרה בתקופה: ${pct(m.conversionPct)} (תקופה קודמת: ${pct(m.prevConversionPct)})
- הכנסות בתקופה: ${fmt(m.revenue)} (תקופה קודמת: ${fmt(m.prevRevenue)})
- מחזור מכירה ממוצע: ${m.avgSalesCycleDays == null ? "אין נתונים" : `${m.avgSalesCycleDays} ימים`}

סיכונים בצנרת:
- עסקאות פתוחות ללא תאריך פולו-אפ: ${m.noFollowupCount}, שווי ${fmt(m.noFollowupValue)}
- עסקאות תקועות מעל 30 ימים: ${m.stagnantCount}, שווי ${fmt(m.stagnantValue)}
- עסקאות בשווי גבוה ללא אחראי: ${m.unassignedHighValueCount}, שווי ${fmt(m.unassignedHighValue)}

משימות ופגישות:
- משימות באיחור: ${m.overdueTasks}
- משימות להיום: ${m.dueTodayTasks}
- משימות שהושלמו השבוע: ${m.completedThisWeek}
- פגישות בשבוע הקרוב: ${m.upcomingMeetings}

מקורות לידים מובילים: ${sources}
מגמת הכנסות חודשית: ${revenueTrend || "אין"}

הפק את התובנות.`;
}

/* ===========================================================================
 * Spec 8 §21 — metrics sent back from the client.
 *
 * The dashboard snapshot already carries the metrics, so the AI widget posts
 * them to the insights action instead of the server re-running every query.
 * That makes this a trust boundary: the payload is only ever the caller's own
 * aggregates (the action still enforces the read gate), but it is shaped by
 * the browser, so it is rebuilt field by field — finite numbers only, short
 * single-line labels, bounded arrays — before it reaches the prompt.
 * ========================================================================= */

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const METRIC_NUMBER_KEYS = [
  "openDeals",
  "activeValue",
  "wonCount",
  "lostCount",
  "revenue",
  "prevRevenue",
  "overdueTasks",
  "dueTodayTasks",
  "completedThisWeek",
  "noFollowupCount",
  "noFollowupValue",
  "stagnantCount",
  "stagnantValue",
  "unassignedHighValueCount",
  "unassignedHighValue",
  "upcomingMeetings",
] as const;
const METRIC_NULLABLE_KEYS = [
  "conversionPct",
  "prevConversionPct",
  "avgSalesCycleDays",
] as const;

function finiteNumber(v: unknown): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  return Math.max(-1e12, Math.min(1e12, v));
}

function shortLabel(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  // Collapse newlines / control characters: a label is one line of the
  // prompt and must not be able to start a new "instruction" line.
  const flat = Array.from(v, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? " " : ch;
  })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return flat ? flat.slice(0, max) : undefined;
}

/** Rebuild client-posted metrics into a trusted shape, or null when the
 *  payload isn't recognisably the snapshot's metrics. Exported for tests. */
export function sanitizeInsightMetrics(
  raw: unknown,
): DashboardInsightMetrics | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const range = r.range as Record<string, unknown> | undefined;
  if (
    !range ||
    typeof range.start !== "string" ||
    typeof range.end !== "string" ||
    !ISO_DATE_RE.test(range.start) ||
    !ISO_DATE_RE.test(range.end)
  ) {
    return null;
  }

  const numbers = {} as Record<(typeof METRIC_NUMBER_KEYS)[number], number>;
  for (const key of METRIC_NUMBER_KEYS) {
    const n = finiteNumber(r[key]);
    if (n === undefined) return null;
    numbers[key] = n;
  }
  const nullables = {} as Record<
    (typeof METRIC_NULLABLE_KEYS)[number],
    number | null
  >;
  for (const key of METRIC_NULLABLE_KEYS) {
    if (r[key] === null) {
      nullables[key] = null;
      continue;
    }
    const n = finiteNumber(r[key]);
    if (n === undefined) return null;
    nullables[key] = n;
  }

  const topLeadSources: DashboardInsightMetrics["topLeadSources"] = [];
  for (const s of Array.isArray(r.topLeadSources) ? r.topLeadSources : []) {
    if (topLeadSources.length >= 10) break;
    const o = s as Record<string, unknown> | null;
    const source = shortLabel(o?.source, 60);
    const count = finiteNumber(o?.count);
    if (source && count !== undefined) topLeadSources.push({ source, count });
  }
  const monthlyRevenue: DashboardInsightMetrics["monthlyRevenue"] = [];
  for (const m of Array.isArray(r.monthlyRevenue) ? r.monthlyRevenue : []) {
    if (monthlyRevenue.length >= 12) break;
    const o = m as Record<string, unknown> | null;
    const label = shortLabel(o?.label, 12);
    const revenue = finiteNumber(o?.revenue);
    if (label && revenue !== undefined) monthlyRevenue.push({ label, revenue });
  }

  return {
    range: { start: range.start, end: range.end },
    ...numbers,
    ...nullables,
    topLeadSources,
    monthlyRevenue,
  };
}

/** Validate + normalise the model's JSON into our insight shape. Exported for tests. */
export function parseAiInsightsJson(parsed: unknown): DashboardAiInsight[] {
  return coerceInsights(parsed);
}

function coerceInsights(parsed: unknown): DashboardAiInsight[] {
  if (!parsed || typeof parsed !== "object") return [];
  const arr = (parsed as { insights?: unknown }).insights;
  if (!Array.isArray(arr)) return [];

  const out: DashboardAiInsight[] = [];
  arr.forEach((raw, idx) => {
    if (!raw || typeof raw !== "object") return;
    const obj = raw as Record<string, unknown>;
    const title = typeof obj.title === "string" ? obj.title.trim() : "";
    const body = typeof obj.body === "string" ? obj.body.trim() : "";
    if (!title) return;
    const tone: DashboardAiInsight["tone"] =
      obj.tone === "warning" || obj.tone === "opportunity" ? obj.tone : "info";
    out.push({
      id: `ai-insight-${idx}`,
      tone,
      title,
      body,
      source: "ai",
    });
  });
  return out.slice(0, MAX_INSIGHTS);
}
