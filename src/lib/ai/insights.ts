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
- עסקאות פעילות (פתוחות): ${m.openDeals}, שווי כולל ${fmt(m.activeValue)}
- נסגרו בהצלחה בתקופה: ${m.wonCount}, נסגרו באובדן: ${m.lostCount}
- יחס המרה בתקופה: ${pct(m.conversionPct)} (תקופה קודמת: ${pct(m.prevConversionPct)})
- הכנסות בתקופה: ${fmt(m.revenue)} (תקופה קודמת: ${fmt(m.prevRevenue)})
- מחזור מכירה ממוצע: ${m.avgSalesCycleDays == null ? "אין נתונים" : `${m.avgSalesCycleDays} ימים`}

סיכונים בצנרת:
- עסקאות פעילות ללא תאריך פולו-אפ: ${m.noFollowupCount}, שווי ${fmt(m.noFollowupValue)}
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
