"use client";

import * as React from "react";

export type RevenueChartPoint = { label: string; value: number };

/**
 * Area chart for Label.AI revenue summaries.
 * Renders live data from `revenue_summary` tool results.
 */
export function AssistantRevenueChart({
  data,
  growthPercent,
  total,
}: {
  data: RevenueChartPoint[];
  growthPercent?: number;
  total?: number;
}) {
  const points =
    data.length >= 2
      ? data
      : [
          { label: "—", value: 0 },
          { label: "—", value: 0 },
        ];

  const maxVal = Math.max(...points.map((p) => p.value), 1);
  const yMax = Math.ceil(maxVal / 1000) * 1000 || 1000;
  const Y_TICKS = [0, yMax * 0.25, yMax * 0.5, yMax * 0.75, yMax].map(Math.round);

  const w = 100;
  const h = 60;
  const padX = 4;
  const padY = 6;

  const xFor = (i: number) =>
    padX + ((w - padX * 2) * i) / (points.length - 1);
  const yFor = (v: number) => h - padY - ((h - padY * 2) * v) / yMax;

  const linePath = points
    .map((d, i) => {
      const x = xFor(i);
      const y = yFor(d.value);
      if (i === 0) return `M ${x} ${y}`;
      const prevX = xFor(i - 1);
      const prevY = yFor(points[i - 1].value);
      const cpx = (prevX + x) / 2;
      return `C ${cpx} ${prevY}, ${cpx} ${y}, ${x} ${y}`;
    })
    .join(" ");

  const areaPath = `${linePath} L ${xFor(points.length - 1)} ${h - padY} L ${xFor(0)} ${h - padY} Z`;

  const growth =
    growthPercent != null
      ? `${growthPercent >= 0 ? "+" : ""}${growthPercent}%`
      : null;

  return (
    <div className="w-full max-w-[640px] rounded-3xl bg-white p-4 ring-1 ring-[var(--color-border-soft)] sm:p-6">
      <div className="flex items-start justify-between gap-3">
        {growth != null && (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#DEF56A] px-2.5 py-1 text-[12px] font-bold text-[#3C5400]">
            {growth}
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m7 17 5-5 4 4 5-7" />
            </svg>
          </span>
        )}
        <div className="text-right">
          <h3 className="text-[16px] font-bold text-[var(--color-fg)]">
            הכנסות רבעון אחרון
          </h3>
          <p className="mt-0.5 text-[12.5px] text-[var(--color-fg-muted)]">
            {total != null
              ? `סה״כ ₪${total.toLocaleString("he-IL")} מעסקאות שנסגרו`
              : "מגמת עסקאות שנסגרו (Won)"}
          </p>
        </div>
      </div>

      <div className="mt-5 flex gap-3">
        <div className="flex shrink-0 flex-col justify-between py-1 text-[10px] text-[var(--color-fg-subtle)]">
          {Y_TICKS.slice()
            .reverse()
            .map((t) => (
              <span key={t} dir="ltr">
                {t >= 1000 ? `${t / 1000}k` : t}
              </span>
            ))}
        </div>
        <div className="min-w-0 flex-1">
          <svg
            viewBox={`0 0 ${w} ${h}`}
            className="h-[120px] w-full"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {Y_TICKS.map((t) => {
              const y = yFor(t);
              return (
                <line
                  key={t}
                  x1={padX}
                  x2={w - padX}
                  y1={y}
                  y2={y}
                  stroke="var(--color-border-soft)"
                  strokeWidth="0.3"
                />
              );
            })}
            <path d={areaPath} fill="url(#revGrad)" opacity="0.35" />
            <path
              d={linePath}
              fill="none"
              stroke="var(--color-primary-strong)"
              strokeWidth="1.2"
            />
            <defs>
              <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--color-primary)" stopOpacity="0.5" />
                <stop offset="100%" stopColor="var(--color-primary)" stopOpacity="0" />
              </linearGradient>
            </defs>
          </svg>
          <div className="mt-2 flex justify-between text-[11px] text-[var(--color-fg-muted)]">
            {points.map((p) => (
              <span key={p.label}>{p.label}</span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
