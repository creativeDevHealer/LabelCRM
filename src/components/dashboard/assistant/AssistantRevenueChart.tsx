"use client";

import * as React from "react";

/**
 * Pure-SVG area chart matching the "הכנסות רבעון אחרון" card in the
 * design. Stub data — 3 points (Oct / Nov / Dec) growing 4000 → 8000.
 * Once the real model is wired the points / months come from the
 * AI's tool-call response and this component just renders them.
 */
const DATA: { label: string; value: number }[] = [
  { label: "אוק", value: 4000 },
  { label: "נוב", value: 5600 },
  { label: "דצמ", value: 7800 },
];

const MAX = 8000;
const Y_TICKS = [0, 2000, 4000, 6000, 8000];

export function AssistantRevenueChart() {
  // SVG coordinate space: 100 viewBox units wide, 60 tall. We render
  // an area path under the curve plus the curve itself; CSS handles
  // chrome and labels so we don't have to deal with text-on-SVG bidi.
  const w = 100;
  const h = 60;
  const padX = 4;
  const padY = 6;

  const xFor = (i: number) =>
    padX + ((w - padX * 2) * i) / (DATA.length - 1);
  const yFor = (v: number) => h - padY - ((h - padY * 2) * v) / MAX;

  // Build a smooth(-ish) Bezier curve through the points so the area
  // reads as a flowing trend rather than a polyline.
  const linePath = DATA.map((d, i) => {
    const x = xFor(i);
    const y = yFor(d.value);
    if (i === 0) return `M ${x} ${y}`;
    const prevX = xFor(i - 1);
    const prevY = yFor(DATA[i - 1].value);
    const cpx = (prevX + x) / 2;
    return `C ${cpx} ${prevY}, ${cpx} ${y}, ${x} ${y}`;
  }).join(" ");

  const areaPath = `${linePath} L ${xFor(DATA.length - 1)} ${h - padY} L ${xFor(0)} ${h - padY} Z`;

  return (
    <div className="w-full max-w-[640px] rounded-3xl bg-white p-6 ring-1 ring-[var(--color-border-soft)]">
      {/* Header — title + "+24%" pill. DOM order has the pill first so
          in RTL flex with `justify-between` it lands on the visual
          left and the title on the visual right. */}
      <div className="flex items-start justify-between gap-3">
        <span className="inline-flex items-center gap-1 rounded-full bg-[#DEF56A] px-2.5 py-1 text-[12px] font-bold text-[#3C5400]">
          +24%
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
        <div className="text-right">
          <h3 className="text-[16px] font-bold text-[var(--color-fg)]">
            הכנסות רבעון אחרון
          </h3>
          <p className="mt-0.5 text-[12.5px] text-[var(--color-fg-muted)]">
            מגמת צמיחה של 24% אשתקד
          </p>
        </div>
      </div>

      {/* Chart body — Y axis labels on the visual left (RTL end) by
          rendering them flush against the SVG. Grid lines run across
          the chart at the y-tick values. */}
      <div className="mt-5 flex items-stretch gap-2">
        <div className="flex flex-col justify-between py-2 text-[11px] text-[var(--color-fg-subtle)]">
          {[...Y_TICKS].reverse().map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
        <div className="relative flex-1">
          <svg
            viewBox={`0 0 ${w} ${h}`}
            preserveAspectRatio="none"
            className="h-44 w-full"
          >
            <defs>
              <linearGradient id="rev-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--color-primary)" stopOpacity="0.28" />
                <stop offset="100%" stopColor="var(--color-primary)" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            {/* Horizontal grid lines */}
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
                  strokeWidth="0.2"
                  strokeDasharray="0.6 0.6"
                />
              );
            })}
            <path d={areaPath} fill="url(#rev-fill)" />
            <path
              d={linePath}
              fill="none"
              stroke="var(--color-primary)"
              strokeWidth="0.6"
              strokeLinecap="round"
            />
          </svg>
        </div>
      </div>

      {/* X axis labels */}
      <div className="mt-2 grid grid-cols-3 text-center text-[12px] font-medium text-[var(--color-fg-muted)]">
        {DATA.map((d) => (
          <span key={d.label}>{d.label}</span>
        ))}
      </div>
    </div>
  );
}
