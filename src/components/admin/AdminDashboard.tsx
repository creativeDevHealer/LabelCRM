"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  AdminButton,
  AdminCard,
  AdminTable,
  KpiCard,
  KpiGrid,
  Pill,
  Td,
  Th,
  Tr,
  TrackingCoverageNote,
  formatDate,
  formatMoney,
  formatNumber,
  formatPercent,
  formatRelative,
} from "@/components/admin/AdminUi";
import { AdminDateFilter } from "@/components/admin/AdminDateFilter";
import { FunnelChart, GrowthChart, JourneyChart } from "@/components/admin/AdminCharts";
import {
  GROUPING_LABEL,
  HEALTH_LABEL,
  RISK_REASON_LABEL,
  STATUS_LABEL,
} from "@/lib/superadmin/types";
import type {
  CustomerRow,
  DateRange,
  FunnelStage,
  JourneyStep,
  GrowthPoint,
  Grouping,
  HealthStatus,
  RevenueOverview,
  UsageOverview,
} from "@/lib/superadmin/types";
import type { DashboardMetrics } from "@/lib/superadmin/queries";

const GROUPINGS: Grouping[] = ["day", "week", "month", "year"];

export const HEALTH_TONE: Record<HealthStatus, "green" | "amber" | "red"> = {
  healthy: "green",
  attention: "amber",
  at_risk: "red",
};

export function AdminDashboard({
  range,
  grouping,
  metrics,
  growth,
  funnel,
  journey,
  revenue,
  usage,
  customers,
  generatedAt,
}: {
  range: DateRange;
  grouping: Grouping;
  metrics: DashboardMetrics;
  growth: GrowthPoint[];
  funnel: FunnelStage[];
  journey: JourneyStep[];
  revenue: RevenueOverview;
  usage: UsageOverview;
  customers: CustomerRow[];
  generatedAt: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [refreshing, setRefreshing] = React.useState(false);

  // §45 — an explicit refresh. `router.refresh()` re-runs the server component
  // tree with the same URL, which re-queries everything without a full reload.
  const refresh = () => {
    setRefreshing(true);
    router.refresh();
    // No completion signal from router.refresh(), so the spinner is released on
    // a short timer rather than left spinning forever.
    setTimeout(() => setRefreshing(false), 1200);
  };

  const setGrouping = (g: Grouping) => {
    const q = new URLSearchParams(params.toString());
    q.set("group", g);
    router.push(`${pathname}?${q.toString()}`);
  };

  // §31/§33 — the customers most worth acting on today, worst first.
  const atRisk = customers
    .filter((c) => c.health !== "healthy")
    .sort((a, b) => {
      const rank = { at_risk: 0, attention: 1, healthy: 2 } as const;
      return rank[a.health] - rank[b.health];
    })
    .slice(0, 12);

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--color-fg)]">
            לוח בקרה
          </h1>
          <p className="mt-0.5 text-[12px] text-[var(--color-fg-muted)]">
            עודכן לאחרונה:{" "}
            {new Date(generatedAt).toLocaleTimeString("he-IL", {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </p>
        </div>
        {/* The range picker is a compact pill now, so it belongs beside the
            refresh control rather than on a row of its own. */}
        <div className="flex items-center gap-2">
          <AdminDateFilter range={range} />
          <AdminButton
            onClick={refresh}
            disabled={refreshing}
            className="h-11 rounded-2xl"
          >
            {refreshing ? "מרענן…" : "רענון"}
          </AdminButton>
        </div>
      </header>

      {/* §10 — KPI cards. Every tooltip states what the metric means AND how it
          is calculated, per §11. */}
      <KpiGrid>
        <KpiCard
          label="סך כל החברות"
          value={formatNumber(metrics.totalWorkspaces)}
          tooltip="מספר החברות / סביבות העבודה הכולל שנפתחו במערכת. נספרות כל החברות אי פעם, ללא תלות בטווח התאריכים."
        />
        <KpiCard
          label="הרשמות חדשות"
          value={formatNumber(metrics.newWorkspaces)}
          tooltip="מספר החברות החדשות שנרשמו בתקופה שנבחרה. מחושב לפי תאריך יצירת החברה."
        />
        <KpiCard
          label="לקוחות משלמים"
          value={formatNumber(metrics.payingWorkspaces)}
          tooltip="מספר החברות עם מנוי פעיל בתשלום. נספרות חברות שהמנוי שלהן פעיל, אינו בתקופת ניסיון ולא פג תוקפו."
        />
        <KpiCard
          label="בתקופת ניסיון"
          value={formatNumber(metrics.trialWorkspaces)}
          tooltip="מספר החברות שנמצאות כרגע בתקופת ניסיון."
        />
        <KpiCard
          label="אחוז מעבר לניסיון בתשלום"
          value={formatPercent(metrics.trialToPaidPct)}
          tooltip="אחוז החברות שסיימו תקופת ניסיון והפכו ללקוחות משלמים. חישוב: מספר הניסיונות שהומרו חלקי מספר הניסיונות שהסתיימו, כפול 100. ניסיונות שעדיין פעילים אינם נכללים."
        />
        <KpiCard
          label="הכנסה חודשית חוזרת"
          value={formatMoney(metrics.mrr, metrics.currency)}
          tooltip="סך ההכנסה החודשית החוזרת ממנויים פעילים. מנוי שנתי מחולק ב-12 כדי לשקף הכנסה חודשית."
        />
        <KpiCard
          label="נטישה"
          value={formatPercent(metrics.churnPct)}
          tone={metrics.churnPct > 5 ? "bad" : "neutral"}
          tooltip="אחוז הלקוחות המשלמים שביטלו את המנוי בתקופה שנבחרה. חישוב: ביטולים בתקופה חלקי בסיס הלקוחות המשלמים בתחילת התקופה, כפול 100."
        />
        <KpiCard
          label="חברות פעילות"
          value={formatNumber(metrics.activeWorkspaces)}
          tooltip="מספר החברות שביצעו לפחות פעולה משמעותית במערכת בתקופה שנבחרה. פעולה משמעותית = יצירה או עדכון של איש קשר, משימה, פרויקט, מסמך, שליחת הודעה או שימוש ב-AI. כניסה למערכת, צפייה בעמודים ולידים שנקלטו אוטומטית אינם נחשבים."
        />
      </KpiGrid>

      {/* The activity KPIs above and the usage card below both read from
          `analytics_events`; this says so whenever the range predates it. */}
      <TrackingCoverageNote
        trackingSince={usage.trackingSince}
        rangeFrom={range.from}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {/* §14 — growth. */}
        <AdminCard
          title="צמיחה"
          tooltip="מספר ההרשמות החדשות, הלקוחות המשלמים החדשים והביטולים לאורך התקופה שנבחרה."
          action={
            <div className="flex gap-1">
              {GROUPINGS.map((g) => (
                <AdminButton
                  key={g}
                  variant={grouping === g ? "primary" : "ghost"}
                  onClick={() => setGrouping(g)}
                >
                  {GROUPING_LABEL[g]}
                </AdminButton>
              ))}
            </div>
          }
        >
          <GrowthChart points={growth} />
        </AdminCard>

        {/* §13 — acquisition funnel. */}
        <AdminCard
          title="משפך רכישה"
          tooltip="מסלול המבקר מהאתר ועד ללקוח משלם. האחוז ליד כל שלב הוא שיעור המעבר מהשלב שמעליו, חוץ מ״הפכו למשלמים״ שמחושב מתוך מי שסיימו Onboarding. להסבר על כל שלב, עמדו על ה-i שלידו. חשבונות בדיקה אינם נספרים."
        >
          <FunnelChart stages={funnel} />
        </AdminCard>
      </div>

      {/* Drop-off by page — where between /signup and the first payment people leave. */}
      <AdminCard
        title="נשירה לפי עמוד"
        tooltip="כמה אנשים הגיעו לכל עמוד בדרך מעמוד ההרשמה ועד התשלום הראשון, וכמה עזבו בכל שלב. כל אדם נספר פעם אחת בכל שלב. השלב עם הנשירה הגדולה ביותר מסומן באדום. אימות הקוד ועמודי ה-Onboarding נמדדים מ-21.10.2026. חשבונות בדיקה אינם נספרים."
      >
        <JourneyChart steps={journey} />
      </AdminCard>

      {/* §15 — revenue overview. */}
      <AdminCard
        title="הכנסות"
        tooltip="תמונת ההכנסה החוזרת: MRR נוכחי, הכנסה חדשה שנוספה בתקופה, הכנסה שאבדה מביטולים, וממוצע לכל לקוח משלם."
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Metric label="MRR" value={formatMoney(revenue.mrr, revenue.currency)} />
          <Metric
            label="MRR חדש"
            value={formatMoney(revenue.newMrr, revenue.currency)}
          />
          <Metric
            label="MRR שאבד"
            value={formatMoney(revenue.churnedMrr, revenue.currency)}
          />
          <Metric
            label="ARPU"
            value={formatMoney(revenue.arpu, revenue.currency)}
          />
          <Metric
            label="לקוחות משלמים חדשים"
            value={formatNumber(revenue.newPayingWorkspaces)}
          />
          <Metric
            label="מנויים שבוטלו"
            value={formatNumber(revenue.cancelledSubscriptions)}
          />
        </div>

        <h3 className="mb-2 mt-6 text-[13px] font-semibold">ביטולים אחרונים</h3>
        <AdminTable
          empty="לא בוצעו ביטולים בתקופה שנבחרה."
          head={
            <>
              <Th>לקוח</Th>
              <Th>חבילה</Th>
              <Th align="end">סכום</Th>
              <Th>תאריך ביטול</Th>
              <Th>תחילת מנוי</Th>
            </>
          }
        >
          {revenue.recentCancellations.map((c) => (
            <Tr key={c.teamId}>
              <Td>
                <Link
                  href={`/admin/customers/${c.teamId}`}
                  className="text-[var(--color-primary-accessible)] hover:underline"
                >
                  {c.customer}
                </Link>
              </Td>
              <Td>{c.plan || "—"}</Td>
              <Td align="end">{formatMoney(c.amount, revenue.currency)}</Td>
              <Td>{formatDate(c.cancelledAt)}</Td>
              <Td>{formatDate(c.subscriptionStart)}</Td>
            </Tr>
          ))}
        </AdminTable>
      </AdminCard>

      {/* §16 — users / workspace usage. */}
      <AdminCard
        title="משתמשים ושימוש"
        tooltip="נתוני המשתמשים במערכת. משתמש פעיל = משתמש שביצע פעולה משמעותית בתקופה. DAU/WAU/MAU נמדדים ב-1, 7 ו-30 הימים האחרונים ואינם מושפעים מטווח התאריכים."
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          <Metric label="סך משתמשים" value={formatNumber(usage.totalUsers)} />
          <Metric label="משתמשים פעילים" value={formatNumber(usage.activeUsers)} />
          <Metric
            label="ממוצע משתמשים לחברה"
            value={usage.avgUsersPerWorkspace.toFixed(1)}
          />
          <Metric label="חברות פעילות" value={formatNumber(usage.activeWorkspaces)} />
          <Metric label="DAU" value={formatNumber(usage.dau)} />
          <Metric label="WAU" value={formatNumber(usage.wau)} />
          <Metric label="MAU" value={formatNumber(usage.mau)} />
        </div>
      </AdminCard>

      {/* §33 — customer health table. */}
      <AdminCard
        title="בריאות לקוחות"
        tooltip="לקוחות שדורשים תשומת לב או נמצאים בסיכון נטישה. הכללים: ניסיון שמסתיים תוך 5 ימים ללא פעילות 7 ימים, לקוח משלם ללא פעילות 14 יום, כל חברה ללא פעילות 30 יום, וחברה שנרשמה ומעולם לא ביצעה פעולה משמעותית."
        action={
          <Link
            href="/admin/customers?health=at_risk"
            className="text-[13px] text-[var(--color-primary-accessible)] hover:underline"
          >
            לכל הלקוחות
          </Link>
        }
      >
        <AdminTable
          empty="כל הלקוחות במצב בריא."
          head={
            <>
              <Th>לקוח</Th>
              <Th>סטטוס</Th>
              <Th>פעילות אחרונה</Th>
              <Th>סיום ניסיון</Th>
              <Th>סיבת סיכון</Th>
              <Th>בריאות</Th>
            </>
          }
        >
          {atRisk.map((c) => (
            <Tr key={c.teamId}>
              <Td>
                <Link
                  href={`/admin/customers/${c.teamId}`}
                  className="text-[var(--color-primary-accessible)] hover:underline"
                >
                  {c.companyName}
                </Link>
              </Td>
              <Td>{STATUS_LABEL[c.status]}</Td>
              <Td>{formatRelative(c.lastActivityAt)}</Td>
              <Td>{formatDate(c.trialEndsAt)}</Td>
              <Td>{RISK_REASON_LABEL[c.riskReason]}</Td>
              <Td>
                <Pill tone={HEALTH_TONE[c.health]}>{HEALTH_LABEL[c.health]}</Pill>
              </Td>
            </Tr>
          ))}
        </AdminTable>
      </AdminCard>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-[var(--color-bg-soft)] px-3 py-2.5">
      <p className="text-[11px] text-[var(--color-fg-muted)]">{label}</p>
      <p className="mt-0.5 text-[17px] font-semibold">{value}</p>
    </div>
  );
}
