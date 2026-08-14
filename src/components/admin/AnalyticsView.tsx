"use client";

import * as React from "react";
import {
  AdminCard,
  AdminTable,
  Td,
  Th,
  Tr,
  TrackingCoverageNote,
  formatNumber,
  formatPercent,
} from "@/components/admin/AdminUi";
import { AdminDateFilter } from "@/components/admin/AdminDateFilter";
import type {
  AiUsageSummary,
  DateRange,
  FeatureUsageRow,
  UsageOverview,
} from "@/lib/superadmin/types";

/** Hebrew labels for the §19 AI action types. */
const AI_ACTION_LABEL: Record<string, string> = {
  assistant_chat: "שיחה עם העוזר",
  assistant_transcribe: "תמלול הקלטה",
  dashboard_insights: "תובנות דשבורד",
  other: "אחר",
};

export function AnalyticsView({
  range,
  usage,
  features,
  ai,
}: {
  range: DateRange;
  usage: UsageOverview;
  features: FeatureUsageRow[];
  ai: AiUsageSummary;
}) {
  const maxUsage = Math.max(1, ...features.map((f) => f.usageCount));

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold">ניתוח שימוש</h1>
          <p className="mt-0.5 text-[12px] text-[var(--color-fg-muted)]">
            מה הלקוחות באמת עושים בתוך Label בתקופה שנבחרה.
          </p>
        </div>
        <AdminDateFilter range={range} />
      </header>

      {/* This whole page is built from `analytics_events` — feature usage and
          AI usage included — so the coverage caveat leads rather than trails. */}
      <TrackingCoverageNote
        trackingSince={usage.trackingSince}
        rangeFrom={range.from}
      />

      {/* §18 — feature usage table. */}
      <AdminCard
        title="שימוש בפיצ׳רים"
        tooltip="לכל פיצ׳ר: כמה חברות השתמשו בו, כמה משתמשים, כמה פעולות בוצעו, ואיזה אחוז מהחברות הפעילות משתמשות בו. שימו לב: האחוז מחושב מתוך החברות שהיו פעילות בתקופה שנבחרה — לא מתוך כלל החברות הרשומות במערכת. הנתונים מבוססים על אירועי שימוש בפועל, לא על כניסה למסך."
      >
        <AdminTable
          empty="אין נתוני שימוש בתקופה שנבחרה."
          head={
            <>
              <Th>פיצ׳ר</Th>
              <Th align="end">חברות שהשתמשו</Th>
              <Th align="end">משתמשים</Th>
              <Th align="end">מספר פעולות</Th>
              <Th align="end">
                % מהחברות הפעילות
                {/* The denominator, spelled out. Without it a lone active
                    workspace makes every used feature read "100%", which looks
                    like "all our customers use this" rather than "one of one".
                    It is constant down the column, so the header is its place —
                    and it survives into any screenshot of the table. */}
                <span className="mt-0.5 block text-[10.5px] font-normal text-[var(--color-fg-muted)]">
                  מתוך {formatNumber(usage.activeWorkspaces)} חברות פעילות
                </span>
              </Th>
              <Th>יחסי</Th>
            </>
          }
        >
          {features.map((f) => (
            <Tr key={f.feature}>
              <Td>{f.label}</Td>
              <Td align="end">{formatNumber(f.workspaces)}</Td>
              <Td align="end">{formatNumber(f.users)}</Td>
              <Td align="end">{formatNumber(f.usageCount)}</Td>
              <Td align="end">{formatPercent(f.pctOfActiveWorkspaces)}</Td>
              <Td className="w-40">
                {/* A bar makes the long tail readable at a glance — the raw
                    counts alone bury the difference between 4 and 400. */}
                <div className="h-1.5 overflow-hidden rounded-full bg-[var(--color-bg-soft)]">
                  <div
                    className="h-full rounded-full bg-[var(--color-primary)]"
                    style={{
                      width: `${Math.max(2, (f.usageCount / maxUsage) * 100)}%`,
                    }}
                  />
                </div>
              </Td>
            </Tr>
          ))}
        </AdminTable>
      </AdminCard>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* §19 — AI usage. */}
        <AdminCard
          title="שימוש ב-Label AI"
          tooltip="כמה חברות ומשתמשים השתמשו ב-AI בתקופה, וכמה בקשות בוצעו בסך הכול. הממוצע מחושב כמספר הבקשות חלקי מספר המשתמשים שהשתמשו ב-AI."
        >
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Metric label="חברות" value={formatNumber(ai.workspaces)} />
            <Metric label="משתמשים" value={formatNumber(ai.users)} />
            <Metric label="בקשות" value={formatNumber(ai.requests)} />
            <Metric
              label="ממוצע למשתמש"
              value={ai.avgRequestsPerUser.toFixed(1)}
            />
          </div>

          {ai.topActions.length > 0 && (
            <>
              <h3 className="mb-2 mt-5 text-[13px] font-semibold">
                סוגי פעולות נפוצים
              </h3>
              <ul className="space-y-1.5">
                {ai.topActions.map((a) => (
                  <li
                    key={a.action}
                    className="flex items-center justify-between text-[13px]"
                  >
                    <span>{AI_ACTION_LABEL[a.action] ?? a.action}</span>
                    <span className="font-medium">{formatNumber(a.count)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </AdminCard>

        {/* §16 — the same user block as the dashboard, repeated here because
            this is the page an admin opens to ask usage questions. */}
        <AdminCard
          title="משתמשים"
          tooltip="משתמש פעיל = משתמש שביצע פעולה משמעותית בתקופה שנבחרה. DAU/WAU/MAU נמדדים תמיד ב-1, 7 ו-30 הימים האחרונים."
        >
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Metric label="סך משתמשים" value={formatNumber(usage.totalUsers)} />
            <Metric
              label="משתמשים פעילים"
              value={formatNumber(usage.activeUsers)}
            />
            <Metric
              label="ממוצע לחברה"
              value={usage.avgUsersPerWorkspace.toFixed(1)}
            />
            <Metric label="DAU" value={formatNumber(usage.dau)} />
            <Metric label="WAU" value={formatNumber(usage.wau)} />
            <Metric label="MAU" value={formatNumber(usage.mau)} />
          </div>
        </AdminCard>
      </div>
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
